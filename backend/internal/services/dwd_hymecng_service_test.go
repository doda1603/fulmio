package services

import (
	"math"
	"testing"
	"time"
)

// testdata/hymecng_sample.hd5 is a real DWD HymecNG composite
// (© Deutscher Wetterdienst, opendata.dwd.de, 2026-08-24 10:00 UTC).

func TestParseHymecHD5(t *testing.T) {
	issued, grid, err := parseHymecHD5("testdata/hymecng_sample.hd5")
	if err != nil {
		t.Fatal(err)
	}
	if len(grid) != hymecGridX*hymecGridY {
		t.Fatalf("grid = %d, want %d", len(grid), hymecGridX*hymecGridY)
	}
	if got := issued.UTC().Format(time.RFC3339); got != "2026-08-24T10:00:00Z" {
		t.Fatalf("issued = %s", got)
	}
	// The sample day had only classes 0–3 plus 254/255 coverage markers.
	for _, v := range grid {
		if v > hymecLargeHail && v != 254 && v != 255 {
			t.Fatalf("unexpected class value %d", v)
		}
	}
}

func TestHymecClassName(t *testing.T) {
	cases := map[uint8]string{
		hymecNoPrecipitation: "none",
		hymecNotClassified:   "unknown",
		hymecDrizzle:         "drizzle",
		hymecRain:            "rain",
		hymecFreezingDrizzle: "freezing_drizzle",
		hymecFreezingRain:    "freezing_rain",
		hymecSnowRain:        "sleet",
		hymecSnow:            "snow",
		hymecGraupel:         "graupel",
		hymecHail:            "hail",
		hymecLargeHail:       "hail",
	}
	for v, want := range cases {
		got, ok := hymecClassName(v)
		if !ok || got != want {
			t.Fatalf("className(%d) = %q,%v want %q", v, got, ok, want)
		}
	}
	for _, v := range []uint8{11, hymecNoData} {
		if _, ok := hymecClassName(v); ok {
			t.Fatalf("className(%d) should not be available", v)
		}
	}
	if got, ok := hymecClassName(hymecUndetect); !ok || got != "none" {
		t.Fatalf("undetect should map to none, got %q,%v", got, ok)
	}
}

func TestHymecLookup(t *testing.T) {
	_, grid, err := parseHymecHD5("testdata/hymecng_sample.hd5")
	if err != nil {
		t.Fatal(err)
	}
	svc := NewDWDHymecNGService()

	// Berlin must project into the grid; an available value must carry a name.
	name, ok := svc.lookup(grid, 52.52, 13.41)
	if ok && name == "" {
		t.Fatal("available lookup must carry a class name")
	}
	t.Logf("Berlin type: %q ok=%v", name, ok)

	// Sydney is far outside DE1200.
	if _, ok := svc.lookup(grid, -33.87, 151.21); ok {
		t.Fatal("Sydney should be outside the grid")
	}

	// Manual grid: 3×3 neighbourhood — hail next to rain must win.
	x, y := svc.proj.Project(52.52, 13.41)
	ix, iy := int(math.Round(x)), int(math.Round(y))
	for dy := -1; dy <= 1; dy++ {
		for dx := -1; dx <= 1; dx++ {
			grid[(iy+dy)*hymecGridX+(ix+dx)] = hymecRain
		}
	}
	if got, ok := svc.lookup(grid, 52.52, 13.41); !ok || got != "rain" {
		t.Fatalf("lookup = %q,%v want rain", got, ok)
	}
	grid[(iy-1)*hymecGridX+(ix+1)] = hymecHail
	if got, ok := svc.lookup(grid, 52.52, 13.41); !ok || got != "hail" {
		t.Fatalf("hail neighbour should win, got %q,%v", got, ok)
	}

	for dy := -1; dy <= 1; dy++ {
		for dx := -1; dx <= 1; dx++ {
			grid[(iy+dy)*hymecGridX+(ix+dx)] = hymecNoData
		}
	}
	if _, ok := svc.lookup(grid, 52.52, 13.41); ok {
		t.Fatal("all-nodata neighbourhood should be unavailable")
	}
}
