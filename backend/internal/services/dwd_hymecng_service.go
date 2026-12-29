package services

import (
	"context"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"os"
	"regexp"
	"runtime/debug"
	"sync"
	"time"

	"github.com/scigolib/hdf5"
	"github.com/shyrmapp/radolan"

	"fulmio/backend/internal/safe"
)

const (
	dwdHymecDirectoryURL = "https://opendata.dwd.de/weather/radar/composite/hymecng/"
	dwdHymecRefreshEvery = 5 * time.Minute
	dwdHymecStaleAfter   = 6 * time.Minute
	dwdHymecRetryAfter   = 30 * time.Second // min. gap between on-demand refresh attempts
	hymecGridX           = 1100             // DE1200_WGS84 grid, 1 km cells
	hymecGridY           = 1200
	hymecSampleRadius    = 1 // 3×3 neighbourhood, same as RV nowcast
)

var hymecFilenameRe = regexp.MustCompile(`composite_HymecNG_(\d{8}_\d{4})_000-hd5`)

// HymecNG near-ground class encoding used by current DWD composites
// (hardcoded; the HDF5 legend dataset is not parsed at runtime).
// 254 = undetect (pixel seen, no precip → "none"),
// 255 = nodata (outside coverage → unavailable).
const (
	hymecNoPrecipitation = 0
	hymecNotClassified   = 1
	hymecDrizzle         = 2
	hymecRain            = 3
	hymecFreezingDrizzle = 4
	hymecFreezingRain    = 5
	hymecSnowRain        = 6
	hymecSnow            = 7
	hymecGraupel         = 8
	hymecHail            = 9
	hymecLargeHail       = 10
	hymecUndetect        = 254
	hymecNoData          = 255
)

// DWDHymecNGService polls the DWD HymecNG precipitation-type composite (HDF5)
// and serves the radar-derived precipitation type at a point.
type DWDHymecNGService struct {
	client *http.Client
	proj   *radolan.Composite // DE1200 projection helper only

	mu          sync.RWMutex
	grid        []uint8 // row-major [y][x], row 0 = northern edge
	issuedAt    time.Time
	fetchedAt   time.Time
	lastAttempt time.Time
	loadedStamp string
}

// NewDWDHymecNGService creates the service (no fetch until Start/GetPrecipType).
func NewDWDHymecNGService() *DWDHymecNGService {
	return &DWDHymecNGService{
		client: &http.Client{Timeout: 60 * time.Second},
		proj:   radolan.NewDummy("RV", 5, hymecGridX, hymecGridY),
	}
}

// Start refreshes immediately and then every 5 minutes.
func (s *DWDHymecNGService) Start(ctx context.Context) {
	go func() {
		if err := safe.Do("dwd hymecng refresh", s.refresh); err != nil {
			log.Printf("dwd hymecng initial refresh: %v", err)
		}
		ticker := time.NewTicker(dwdHymecRefreshEvery)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if err := safe.Do("dwd hymecng refresh", s.refresh); err != nil {
					log.Printf("dwd hymecng refresh: %v", err)
				}
			}
		}
	}()
}

// GetPrecipType returns the radar-derived precipitation type at lat/lon.
// Samples a 3×3 neighbourhood and keeps the most severe classified pixel
// (skipping 255 nodata). ok=false outside the grid or when every neighbour
// is nodata. Type strings: none, unknown, drizzle, rain, freezing_drizzle,
// freezing_rain, sleet, snow, graupel, hail.
func (s *DWDHymecNGService) GetPrecipType(lat, lon float64) (string, bool) {
	if err := s.ensureFresh(); err != nil {
		s.mu.RLock()
		empty := len(s.grid) == 0
		s.mu.RUnlock()
		if empty {
			return "", false
		}
	}

	s.mu.RLock()
	grid := s.grid
	s.mu.RUnlock()
	return s.lookup(grid, lat, lon)
}

func (s *DWDHymecNGService) lookup(grid []uint8, lat, lon float64) (string, bool) {
	if len(grid) != hymecGridX*hymecGridY || s.proj == nil || !s.proj.HasProjection {
		return "", false
	}
	x, y := s.proj.Project(lat, lon)
	if math.IsNaN(x) || math.IsNaN(y) {
		return "", false
	}
	ix, iy := int(math.Round(x)), int(math.Round(y))
	if ix < 0 || iy < 0 || ix >= hymecGridX || iy >= hymecGridY {
		return "", false
	}

	best := uint8(hymecNoData)
	bestSev := -1
	found := false
	for dy := -hymecSampleRadius; dy <= hymecSampleRadius; dy++ {
		for dx := -hymecSampleRadius; dx <= hymecSampleRadius; dx++ {
			nx, ny := ix+dx, iy+dy
			if nx < 0 || ny < 0 || nx >= hymecGridX || ny >= hymecGridY {
				continue
			}
			v := grid[ny*hymecGridX+nx]
			sev := hymecSeverity(v)
			if sev < 0 {
				continue
			}
			found = true
			if sev > bestSev {
				bestSev = sev
				best = v
			}
		}
	}
	if !found {
		return "", false
	}
	return hymecClassName(best)
}

// hymecSeverity ranks Hymec classes for 3×3 sampling. Nodata is -1 (skipped).
// Hazard order: large hail > hail > graupel > freezing rain > freezing drizzle
// > snow > sleet > rain > drizzle > unknown > none/undetect.
func hymecSeverity(v uint8) int {
	switch v {
	case hymecLargeHail:
		return 10
	case hymecHail:
		return 9
	case hymecGraupel:
		return 8
	case hymecFreezingRain:
		return 7
	case hymecFreezingDrizzle:
		return 6
	case hymecSnow:
		return 5
	case hymecSnowRain:
		return 4
	case hymecRain:
		return 3
	case hymecDrizzle:
		return 2
	case hymecNotClassified:
		return 1
	case hymecNoPrecipitation, hymecUndetect:
		return 0
	default:
		return -1
	}
}

func hymecClassName(v uint8) (string, bool) {
	switch v {
	case hymecNoPrecipitation:
		return "none", true
	case hymecNotClassified:
		return "unknown", true
	case hymecDrizzle:
		return "drizzle", true
	case hymecRain:
		return "rain", true
	case hymecFreezingDrizzle:
		return "freezing_drizzle", true
	case hymecFreezingRain:
		return "freezing_rain", true
	case hymecSnowRain:
		return "sleet", true
	case hymecSnow:
		return "snow", true
	case hymecGraupel:
		return "graupel", true
	case hymecHail, hymecLargeHail:
		return "hail", true
	case hymecUndetect:
		return "none", true
	default: // 255 nodata, unknown values
		return "", false
	}
}

func (s *DWDHymecNGService) ensureFresh() error {
	s.mu.Lock()
	stale := len(s.grid) == 0 || time.Since(s.fetchedAt) > dwdHymecStaleAfter
	if !stale || time.Since(s.lastAttempt) < dwdHymecRetryAfter {
		s.mu.Unlock()
		return nil
	}
	s.lastAttempt = time.Now()
	s.mu.Unlock()
	return s.refresh()
}

func (s *DWDHymecNGService) refresh() error {
	url, stamp, err := s.resolveNewestFileURL()
	if err != nil {
		return err
	}

	s.mu.RLock()
	unchanged := stamp == s.loadedStamp && len(s.grid) > 0
	s.mu.RUnlock()
	if unchanged {
		s.mu.Lock()
		s.fetchedAt = time.Now()
		s.mu.Unlock()
		return nil
	}

	resp, err := s.client.Get(url)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("DWD HymecNG download %s: HTTP %d", url, resp.StatusCode)
	}

	// scigolib/hdf5 reads from a file path, so spool the ~30 kB download.
	tmp, err := os.CreateTemp("", "hymecng-*.hd5")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	defer os.Remove(tmpName)
	if _, err := io.Copy(tmp, io.LimitReader(resp.Body, 4<<20)); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}

	issued, grid, err := parseHymecHD5(tmpName)
	if err != nil {
		return err
	}

	s.mu.Lock()
	s.grid = grid
	s.issuedAt = issued
	s.fetchedAt = time.Now()
	s.loadedStamp = stamp
	s.mu.Unlock()

	log.Printf("dwd hymecng loaded grid issued=%s", issued.UTC().Format(time.RFC3339))
	return nil
}

func (s *DWDHymecNGService) resolveNewestFileURL() (string, string, error) {
	resp, err := s.client.Get(dwdHymecDirectoryURL)
	if err != nil {
		return "", "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", "", fmt.Errorf("DWD HymecNG directory: HTTP %d", resp.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return "", "", err
	}
	matches := hymecFilenameRe.FindAllStringSubmatch(string(raw), -1)
	if len(matches) == 0 {
		return "", "", fmt.Errorf("no HymecNG files in DWD directory")
	}
	newest := matches[0]
	for _, m := range matches[1:] {
		if m[1] > newest[1] {
			newest = m
		}
	}
	return dwdHymecDirectoryURL + newest[0], newest[1], nil
}

// parseHymecHD5 reads the classification grid and issue time from a HymecNG file.
// scigolib/hdf5 can panic on a damaged file (the RV parser guards against the
// same), so a panic becomes an error instead of ending the process.
func parseHymecHD5(path string) (issued time.Time, grid []uint8, err error) {
	defer func() {
		if r := recover(); r != nil {
			log.Printf("dwd hymecng parse panic: %v\n%s", r, debug.Stack())
			issued, grid, err = time.Time{}, nil, fmt.Errorf("parse HymecNG HDF5: panic: %v", r)
		}
	}()
	f, err := hdf5.Open(path)
	if err != nil {
		return time.Time{}, nil, fmt.Errorf("open HymecNG HDF5: %w", err)
	}
	defer f.Close()

	var dataDset *hdf5.Dataset
	var startDate, startTime string
	f.Walk(func(p string, obj hdf5.Object) {
		switch p {
		case "/dataset1/data1/data":
			if d, ok := obj.(*hdf5.Dataset); ok {
				dataDset = d
			}
		case "/dataset1/what/":
			if g, ok := obj.(*hdf5.Group); ok {
				startDate = hymecAttrString(g, "startdate")
				startTime = hymecAttrString(g, "starttime")
			}
		}
	})
	if dataDset == nil {
		return time.Time{}, nil, fmt.Errorf("HymecNG dataset /dataset1/data1/data not found")
	}

	raw, err := dataDset.Read()
	if err != nil {
		return time.Time{}, nil, fmt.Errorf("read HymecNG dataset: %w", err)
	}
	if len(raw) != hymecGridX*hymecGridY {
		return time.Time{}, nil, fmt.Errorf("HymecNG grid size = %d, want %d", len(raw), hymecGridX*hymecGridY)
	}
	grid = make([]uint8, len(raw))
	for i, v := range raw {
		grid[i] = uint8(v)
	}

	issued, _ = time.Parse("20060102 150405", fmt.Sprintf("%s %s", startDate, startTime))
	if issued.IsZero() {
		issued = time.Now()
	}
	return issued, grid, nil
}

func hymecAttrString(g *hdf5.Group, name string) string {
	attrs, err := g.Attributes()
	if err != nil {
		return ""
	}
	for _, a := range attrs {
		if a.Name != name {
			continue
		}
		v, err := a.ReadValue()
		if err != nil {
			return ""
		}
		switch t := v.(type) {
		case string:
			return t
		case []string:
			if len(t) > 0 {
				return t[0]
			}
		case []uint8:
			return string(t)
		default:
			return fmt.Sprintf("%v", v)
		}
	}
	return ""
}
