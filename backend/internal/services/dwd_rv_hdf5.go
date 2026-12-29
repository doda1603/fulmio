package services

import (
	"archive/tar"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"runtime"
	"sort"
	"strings"
	"time"

	"github.com/scigolib/hdf5"
	"github.com/shyrmapp/radolan"
)

// The DWD publishes the RV nowcast as an uncompressed tar of ODIM HDF5 files
// (composite_rv_YYYYMMDD_HHMM_FFF-hd5, FFF = forecast minutes 000..120).
// Each file holds ACRR in mm per 5 minutes on the DE1200 grid, row 0 = north.

const rvMaxFileBytes = 8 << 20

// rvGrid stores one RV frame as precipitation in 0.001 mm (the RV resolution)
// per 5 minutes: 2.6 MB per frame instead of 5.3 MB as float32, because the
// service keeps 25 frames and briefly a second set while refreshing.
type rvGrid struct {
	dx, dy int
	data   []uint16 // row-major, row 0 = north
}

const (
	rvGridUnitsPerMm = 1000
	rvGridNoData     = math.MaxUint16
	rvGridMaxValue   = rvGridNoData - 1 // 65.5 mm / 5 min; larger values are clamped
)

// newRVGrid returns a grid without data (every cell NaN).
func newRVGrid(dx, dy int) *rvGrid {
	g := &rvGrid{dx: dx, dy: dy, data: make([]uint16, dx*dy)}
	for i := range g.data {
		g.data[i] = rvGridNoData
	}
	return g
}

// At returns mm per 5 minutes at (x, y); NaN without data or outside the grid.
func (g *rvGrid) At(x, y int) float32 {
	if x < 0 || y < 0 || x >= g.dx || y >= g.dy {
		return radolan.NaN
	}
	v := g.data[y*g.dx+x]
	if v == rvGridNoData {
		return radolan.NaN
	}
	return float32(v) / rvGridUnitsPerMm
}

// rvGridValue encodes mm per 5 minutes; NaN becomes no data, negatives 0.
func rvGridValue(mm float64) uint16 {
	if math.IsNaN(mm) {
		return rvGridNoData
	}
	return uint16(min(math.Round(max(mm, 0)*rvGridUnitsPerMm), rvGridMaxValue))
}

// parseRVArchive reads all HDF5 frames from an RV tar stream, sorted by forecast time.
func parseRVArchive(r io.Reader) ([]nowcastFrame, error) {
	tr := tar.NewReader(r)
	var frames []nowcastFrame
	for {
		hdr, err := tr.Next()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, fmt.Errorf("read RV tar: %w", err)
		}
		if hdr.Typeflag != tar.TypeReg || !strings.HasSuffix(hdr.Name, "-hd5") {
			continue
		}
		frame, err := parseRVHD5Reader(tr)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", hdr.Name, err)
		}
		frames = append(frames, frame)
		// scigolib/hdf5 has no typed read: a frame costs about 30 MB of
		// buffers (inflated chunk, int32 copy, float64 copy) to keep 2.6 MB.
		// Left to the GC, the buffers of several frames pile up on top of the
		// old and new frames (253 MB peak in the benchmark). A collection per
		// frame keeps it to one frame's worth; it costs about 1 ms, the heap
		// is almost all pointer-free grids.
		runtime.GC()
	}
	if len(frames) == 0 {
		return nil, errors.New("RV archive contained no HDF5 frames")
	}
	sort.Slice(frames, func(i, j int) bool { return frames[i].forecastTime.Before(frames[j].forecastTime) })
	return frames, nil
}

// parseRVHD5Reader spools one HDF5 file to disk, because scigolib/hdf5 reads from a path.
func parseRVHD5Reader(r io.Reader) (nowcastFrame, error) {
	tmp, err := os.CreateTemp("", "rv-*.hd5")
	if err != nil {
		return nowcastFrame{}, err
	}
	tmpName := tmp.Name()
	defer os.Remove(tmpName)
	if _, err := io.Copy(tmp, io.LimitReader(r, rvMaxFileBytes)); err != nil {
		tmp.Close()
		return nowcastFrame{}, err
	}
	if err := tmp.Close(); err != nil {
		return nowcastFrame{}, err
	}
	return parseRVHD5(tmpName)
}

// parseRVHD5 converts one RV HDF5 file into a frame on the DE1200 grid
// (projection: rvCoverageGrid).
func parseRVHD5(path string) (nowcastFrame, error) {
	f, err := hdf5.Open(path)
	if err != nil {
		return nowcastFrame{}, fmt.Errorf("open RV HDF5: %w", err)
	}
	defer f.Close()

	var dataDset *hdf5.Dataset
	var dataWhat, datasetWhat, rootWhat *hdf5.Group
	f.Walk(func(p string, obj hdf5.Object) {
		switch p {
		case "/dataset1/data1/data":
			dataDset, _ = obj.(*hdf5.Dataset)
		case "/dataset1/data1/what/":
			dataWhat, _ = obj.(*hdf5.Group)
		case "/dataset1/what/":
			datasetWhat, _ = obj.(*hdf5.Group)
		case "/what/":
			rootWhat, _ = obj.(*hdf5.Group)
		}
	})
	if dataDset == nil || dataWhat == nil || datasetWhat == nil {
		return nowcastFrame{}, errors.New("RV HDF5 lacks /dataset1 data or metadata")
	}

	gain, ok1 := rvAttrFloat(dataWhat, "gain")
	offset, ok2 := rvAttrFloat(dataWhat, "offset")
	nodata, ok3 := rvAttrFloat(dataWhat, "nodata")
	undetect, ok4 := rvAttrFloat(dataWhat, "undetect")
	if !ok1 || !ok2 || !ok3 || !ok4 {
		return nowcastFrame{}, errors.New("RV HDF5 lacks gain/offset/nodata/undetect")
	}
	if q := hymecAttrString(dataWhat, "quantity"); q != "ACRR" {
		return nowcastFrame{}, fmt.Errorf("RV HDF5 quantity = %q, want ACRR", q)
	}

	forecast := rvAttrTime(datasetWhat, "enddate", "endtime")
	if forecast.IsZero() {
		return nowcastFrame{}, errors.New("RV HDF5 lacks end time")
	}
	capture := time.Time{}
	if rootWhat != nil {
		capture = rvAttrTime(rootWhat, "date", "time")
	}

	raw, err := dataDset.Read()
	if err != nil {
		return nowcastFrame{}, fmt.Errorf("read RV dataset: %w", err)
	}
	grid := newRVGrid(rvCoverageGrid.Dx, rvCoverageGrid.Dy)
	if len(raw) != len(grid.data) {
		return nowcastFrame{}, fmt.Errorf("RV grid size = %d, want %d", len(raw), len(grid.data))
	}

	for i, v := range raw {
		switch v {
		case nodata:
			grid.data[i] = rvGridNoData
		case undetect:
			grid.data[i] = 0
		default:
			grid.data[i] = rvGridValue(v*gain + offset)
		}
	}
	return nowcastFrame{forecastTime: forecast.UTC(), captureTime: capture.UTC(), grid: grid}, nil
}

func rvAttrFloat(g *hdf5.Group, name string) (float64, bool) {
	attrs, err := g.Attributes()
	if err != nil {
		return 0, false
	}
	for _, a := range attrs {
		if a.Name != name {
			continue
		}
		v, err := a.ReadValue()
		if err != nil {
			return 0, false
		}
		switch t := v.(type) {
		case float64:
			return t, true
		case float32:
			return float64(t), true
		case []float64:
			if len(t) > 0 {
				return t[0], true
			}
		case []float32:
			if len(t) > 0 {
				return float64(t[0]), true
			}
		}
		return 0, false
	}
	return 0, false
}

func rvAttrTime(g *hdf5.Group, dateAttr, timeAttr string) time.Time {
	t, _ := time.Parse("20060102 150405", hymecAttrString(g, dateAttr)+" "+hymecAttrString(g, timeAttr))
	return t
}
