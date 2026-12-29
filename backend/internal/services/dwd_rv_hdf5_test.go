package services

import (
	"archive/tar"
	"bytes"
	"os"
	"testing"
	"time"

	"github.com/shyrmapp/radolan"
)

// testdata/rv_sample.hd5 is a real DWD RV nowcast frame (+5 min)
// (© Deutscher Wetterdienst, opendata.dwd.de, 2026-10-26 18:45 UTC).

func TestParseRVHD5(t *testing.T) {
	frame, err := parseRVHD5("testdata/rv_sample.hd5")
	if err != nil {
		t.Fatal(err)
	}
	grid := frame.grid
	if grid.dx != 1100 || grid.dy != 1200 {
		t.Fatalf("grid = %dx%d", grid.dx, grid.dy)
	}
	if got := frame.captureTime.Format(time.RFC3339); got != "2026-10-26T18:45:00Z" {
		t.Fatalf("capture = %s", got)
	}
	if got := frame.forecastTime.Format(time.RFC3339); got != "2026-10-26T18:50:00Z" {
		t.Fatalf("forecast = %s", got)
	}

	var nan, wet int
	for y := 0; y < grid.dy; y++ {
		for x := 0; x < grid.dx; x++ {
			v := grid.At(x, y)
			switch {
			case radolan.IsNaN(v):
				nan++
			case v < 0:
				t.Fatalf("negative value %v at %d,%d", v, x, y)
			case v > 0:
				wet++
			}
		}
	}
	// The grid corners lie outside radar coverage, Germany inside it.
	if !radolan.IsNaN(grid.At(0, 0)) {
		t.Fatalf("corner = %v, want NaN", grid.At(0, 0))
	}
	x, y, _ := rvGridIndex(51.0, 10.0)
	if v := grid.At(x, y); radolan.IsNaN(v) {
		t.Fatal("central Germany has no data")
	}
	if nan == 0 || wet == 0 {
		t.Fatalf("nan=%d wet=%d, want both > 0", nan, wet)
	}
}

func TestParseRVArchiveSortsFrames(t *testing.T) {
	sample, err := os.ReadFile("testdata/rv_sample.hd5")
	if err != nil {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	tw := tar.NewWriter(&buf)
	for _, name := range []string{"composite_rv_20261026_1845_005-hd5", "README.txt"} {
		if err := tw.WriteHeader(&tar.Header{Name: name, Mode: 0o644, Size: int64(len(sample))}); err != nil {
			t.Fatal(err)
		}
		if _, err := tw.Write(sample); err != nil {
			t.Fatal(err)
		}
	}
	if err := tw.Close(); err != nil {
		t.Fatal(err)
	}

	frames, err := parseRVArchive(&buf)
	if err != nil {
		t.Fatal(err)
	}
	if len(frames) != 1 || frames[0].grid == nil {
		t.Fatalf("frames = %d, want 1 (non-HDF5 entries skipped)", len(frames))
	}
}

func TestParseRVArchiveEmpty(t *testing.T) {
	var buf bytes.Buffer
	if err := tar.NewWriter(&buf).Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := parseRVArchive(&buf); err == nil {
		t.Fatal("want error for archive without frames")
	}
}

func TestRVFilenameRe(t *testing.T) {
	html := `<a href="composite_rv_20261026_1840.tar">x</a> <a href="composite_rv_LATEST.tar">y</a>`
	m := rvFilenameRe.FindAllStringSubmatch(html, -1)
	if len(m) != 1 || m[0][1] != "20261026_1840" {
		t.Fatalf("matches = %v", m)
	}
}
