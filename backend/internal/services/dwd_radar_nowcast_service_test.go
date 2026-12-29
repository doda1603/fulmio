package services

import (
	"bytes"
	"errors"
	"fmt"
	"image/color"
	"image/png"
	"math"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/shyrmapp/radolan"
)

func TestRoundCoord(t *testing.T) {
	if got := roundCoord(48.13512); got != 48.14 {
		t.Fatalf("roundCoord = %v, want 48.14", got)
	}
	if got := pointCacheKey(48.135, 11.582); got != "48.14,11.58" {
		t.Fatalf("pointCacheKey = %q", got)
	}
}

// setRV stores mm per 5 minutes at (x, y) of a test grid.
func setRV(g *rvGrid, x, y int, mm float64) {
	g.data[y*g.dx+x] = rvGridValue(mm)
}

func TestRVGrid_encoding(t *testing.T) {
	g := newRVGrid(3, 2)
	if !radolan.IsNaN(g.At(1, 1)) {
		t.Fatal("new grid must be without data")
	}
	setRV(g, 0, 0, 0.123)
	setRV(g, 1, 0, -0.5)
	setRV(g, 2, 0, 1000)
	if got := g.At(0, 0); got != 0.123 {
		t.Fatalf("0.123 mm stored as %v", got)
	}
	if got := g.At(1, 0); got != 0 {
		t.Fatalf("negative stored as %v, want 0", got)
	}
	if got := g.At(2, 0); got != 65.534 {
		t.Fatalf("1000 mm stored as %v, want clamp to 65.534", got)
	}
	for _, p := range [][2]int{{-1, 0}, {3, 0}, {0, 2}} {
		if !radolan.IsNaN(g.At(p[0], p[1])) {
			t.Fatalf("At(%d,%d) outside grid must be NaN", p[0], p[1])
		}
	}
}

func TestSamplePrecipMm_maxOfNeighbourhood(t *testing.T) {
	g := newRVGrid(5, 5)
	setRV(g, 2, 2, 0.1)
	setRV(g, 3, 2, 0.4)

	mm, ok := samplePrecipMm(g, 2, 2, 1)
	if !ok {
		t.Fatal("expected sample")
	}
	if math.Abs(mm-0.4) > 1e-6 {
		t.Fatalf("max sample = %v, want 0.4", mm)
	}
}

func TestSamplePrecipMm_allNaN(t *testing.T) {
	_, ok := samplePrecipMm(newRVGrid(3, 3), 1, 1, 1)
	if ok {
		t.Fatal("expected no sample on all-NaN")
	}
}

func TestFindImminentRain_currentlyDryThenRain(t *testing.T) {
	now := time.Date(2026, 8, 21, 14, 0, 0, 0, time.UTC)
	steps := []NowcastStep{
		{Time: now.Add(-5 * time.Minute), Precipitation: 0},
		{Time: now, Precipitation: 0},
		{Time: now.Add(20 * time.Minute), Precipitation: 0.3},
	}
	got, ok := FindImminentRain(steps, now)
	if !ok {
		t.Fatal("expected imminent rain")
	}
	if got.Minutes != 20 {
		t.Fatalf("minutes = %d, want 20", got.Minutes)
	}
}

func TestFindImminentRain_alreadyRaining(t *testing.T) {
	now := time.Date(2026, 8, 21, 14, 0, 0, 0, time.UTC)
	steps := []NowcastStep{
		{Time: now.Add(-5 * time.Minute), Precipitation: 0.4},
		{Time: now, Precipitation: 0.2},
		{Time: now.Add(20 * time.Minute), Precipitation: 0.3},
	}
	if _, ok := FindImminentRain(steps, now); ok {
		t.Fatal("should not alert while already raining")
	}
}

func TestFindImminentRain_tooSoonOrTooLate(t *testing.T) {
	now := time.Date(2026, 8, 21, 14, 0, 0, 0, time.UTC)
	steps := []NowcastStep{
		{Time: now.Add(5 * time.Minute), Precipitation: 0.4},
		{Time: now.Add(50 * time.Minute), Precipitation: 0.4},
	}
	if _, ok := FindImminentRain(steps, now); ok {
		t.Fatal("rain at 5 and 50 min should be ignored")
	}
}

func TestNewDummyRV_projectsBerlin(t *testing.T) {
	comp := radolan.NewDummy("RV", 5, 1100, 1200)
	if !comp.HasProjection {
		t.Fatal("expected projection")
	}
	x, y := comp.Project(52.52, 13.41)
	if math.IsNaN(x) || math.IsNaN(y) {
		t.Fatal("Berlin should project")
	}
	ix, iy := int(math.Round(x)), int(math.Round(y))
	if ix < 0 || iy < 0 || ix >= comp.Dx || iy >= comp.Dy {
		t.Fatalf("Berlin out of grid: %d,%d", ix, iy)
	}
}

func TestNewDummyRV_farAwayOutOfGrid(t *testing.T) {
	comp := radolan.NewDummy("RV", 5, 1100, 1200)
	x, y := comp.Project(-33.87, 151.21) // Sydney
	ix, iy := int(math.Round(x)), int(math.Round(y))
	if ix >= 0 && iy >= 0 && ix < comp.Dx && iy < comp.Dy && !math.IsNaN(x) && !math.IsNaN(y) {
		t.Fatalf("Sydney unexpectedly inside DE1200: %d,%d", ix, iy)
	}
}

func TestRadarPrecipColor(t *testing.T) {
	if radarPrecipColor(0.005).A != 0 {
		t.Fatal("dry cells must be transparent")
	}
	// DWD shows 0.1 mm/h; RV has 0.01 mm / 5 min steps.
	if got := radarPrecipColor(0.01); got != (color.RGBA{0x33, 0xff, 0xff, 0xff}) {
		t.Fatalf("0.12 mm/h = %v, want DWD light cyan", got)
	}
	if got := radarPrecipColor(1.0); got != (color.RGBA{0xff, 0x89, 0x01, 0xff}) {
		t.Fatalf("12 mm/h = %v, want DWD orange", got)
	}
	if got := radarPrecipColor(40); got != (color.RGBA{0x00, 0x00, 0xfe, 0xff}) {
		t.Fatalf("480 mm/h = %v, want top class", got)
	}
}

func TestRenderCropPNG_smoothCell(t *testing.T) {
	grid := newRVGrid(9, 9)
	setRV(grid, 4, 4, 1.2)

	pngBytes, err := renderCropPNG(newCropImage(2, 3), grid, 4, 4, 2, 3)
	if err != nil {
		t.Fatal(err)
	}
	img, err := png.Decode(bytes.NewReader(pngBytes))
	if err != nil {
		t.Fatal(err)
	}
	if img.Bounds().Dx() != 12 || img.Bounds().Dy() != 12 {
		t.Fatalf("size = %dx%d, want 12x12", img.Bounds().Dx(), img.Bounds().Dy())
	}
	// Pixel (7,7) is the centre of the wet cell (crop cell 2,2).
	want := radarPrecipColor(1.2)
	r, g, b, a := img.At(7, 7).RGBA()
	if uint8(r>>8) != want.R || uint8(g>>8) != want.G || uint8(b>>8) != want.B || uint8(a>>8) != want.A {
		t.Fatalf("center color = %v, want %v", img.At(7, 7), want)
	}
	// Interpolation fades towards the edge: weaker class next to the cell, dry far away.
	if _, _, _, a := img.At(5, 7).RGBA(); a == 0 {
		t.Fatal("neighbour pixel should still be wet")
	}
	if img.At(5, 7) == img.At(7, 7) {
		t.Fatal("neighbour pixel should be a lighter class")
	}
	if _, _, _, a := img.At(0, 0).RGBA(); a != 0 {
		t.Fatal("corner must be transparent")
	}
}

func TestPrecipInCrop(t *testing.T) {
	// 20x20 km around (10, 10), dry at first
	grid := func(wet map[[2]int]float64) nowcastFrame {
		g := newRVGrid(20, 20)
		for i := range g.data {
			g.data[i] = 0
		}
		for c, mm := range wet {
			g.data[c[1]*g.dx+c[0]] = rvGridValue(mm)
		}
		return nowcastFrame{grid: g}
	}
	km := func(p *NowcastMapPrecip) int {
		if p == nil || p.NearestKm == nil {
			return -1
		}
		return *p.NearestKm
	}

	if p := precipInCrop([]nowcastFrame{grid(nil), {}}, 10, 10, 10); p == nil || p.PeakKm2 != 0 || p.NearestKm != nil {
		t.Fatalf("dry map: got %+v", p)
	}

	// Below 0.1 mm/h nothing is drawn, so it does not count either
	below := float64(radarWetMin) / 2
	p := precipInCrop([]nowcastFrame{
		grid(map[[2]int]float64{{10, 10}: below, {10, 2}: 0.1}),
		grid(map[[2]int]float64{{13, 14}: 0.1, {14, 14}: 1}),
	}, 10, 10, 10)
	if p == nil || p.PeakKm2 != 2 || km(p) != 5 {
		t.Fatalf("got %+v, nearest %d, want 2 km² and 5 km", p, km(p))
	}

	// Beyond the radar nobody knows whether it rains
	if p := precipInCrop([]nowcastFrame{grid(nil)}, 2, 10, 10); p != nil {
		t.Fatalf("40 %% without data: got %+v, want nil", p)
	}
	if p := precipInCrop(nil, 10, 10, 10); p != nil {
		t.Fatalf("no frames: got %+v, want nil", p)
	}
}

func TestUnproject_roundtripBerlin(t *testing.T) {
	comp := radolan.NewDummy("RV", 5, 1100, 1200)
	lat, lon := 52.52, 13.41
	x, y := comp.Project(lat, lon)
	gotLat, gotLon, ok := unproject(comp, x, y, 51, 10)
	if !ok {
		t.Fatal("unproject failed")
	}
	if math.Abs(gotLat-lat) > 1e-4 || math.Abs(gotLon-lon) > 1e-4 {
		t.Fatalf("roundtrip = %v,%v want %v,%v", gotLat, gotLon, lat, lon)
	}
}

func TestCropCornersWGS84_fourCorners(t *testing.T) {
	comp := radolan.NewDummy("RV", 5, 1100, 1200)
	x, y := comp.Project(51.48, 7.22)
	corners, ok := cropCornersWGS84(comp, math.Round(x), math.Round(y), 80, 51.48, 7.22)
	if !ok || len(corners) != 4 {
		t.Fatalf("corners ok=%v n=%d", ok, len(corners))
	}
	// NW should be north and west of SE
	nw, se := corners[0], corners[2]
	if nw[1] <= se[1] {
		t.Fatalf("NW lat %v should be north of SE %v", nw[1], se[1])
	}
	if nw[0] >= se[0] {
		t.Fatalf("NW lon %v should be west of SE %v", nw[0], se[0])
	}
}

func dummyNowcastFrames() []nowcastFrame {
	grid := newRVGrid(rvCoverageGrid.Dx, rvCoverageGrid.Dy)
	return []nowcastFrame{{forecastTime: time.Date(2026, 10, 4, 12, 0, 0, 0, time.UTC), grid: grid}}
}

func newTestNowcastService(fetch func() ([]nowcastFrame, error)) *DWDRadarNowcastService {
	s := NewDWDRadarNowcastService()
	s.fetchFrames = fetch
	return s
}

func TestNowcastRefresh_parallelStaleSingleDownload(t *testing.T) {
	var downloads atomic.Int32
	started := make(chan struct{})
	release := make(chan struct{})
	s := newTestNowcastService(func() ([]nowcastFrame, error) {
		if downloads.Add(1) == 1 {
			close(started)
		}
		<-release
		return dummyNowcastFrames(), nil
	})
	s.storeFrames(dummyNowcastFrames())
	s.fetchedAt = time.Now().Add(-10 * time.Minute)

	var wg sync.WaitGroup
	var served atomic.Int32
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			s.GetNowcast(52.52, 13.40)
			served.Add(1)
		}()
	}

	<-started
	deadline := time.Now().Add(5 * time.Second)
	for served.Load() < 19 && time.Now().Before(deadline) {
		time.Sleep(5 * time.Millisecond)
	}
	if got := served.Load(); got != 19 {
		t.Fatalf("requests served from stale data during refresh = %d, want 19", got)
	}
	close(release)
	wg.Wait()

	if got := downloads.Load(); got != 1 {
		t.Fatalf("downloads = %d, want 1", got)
	}
}

func TestNowcastRefresh_parallelWithoutDataSharesDownload(t *testing.T) {
	var downloads atomic.Int32
	s := newTestNowcastService(func() ([]nowcastFrame, error) {
		downloads.Add(1)
		time.Sleep(50 * time.Millisecond)
		return dummyNowcastFrames(), nil
	})

	var wg sync.WaitGroup
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			res := s.GetNowcast(52.52, 13.40)
			if res.Message == "Radardaten momentan nicht verfügbar" {
				t.Errorf("request did not wait for the running download")
			}
		}()
	}
	wg.Wait()

	if got := downloads.Load(); got != 1 {
		t.Fatalf("downloads = %d, want 1", got)
	}
}

func TestNowcastRefresh_retryWaitAfterError(t *testing.T) {
	var downloads atomic.Int32
	s := newTestNowcastService(func() ([]nowcastFrame, error) {
		downloads.Add(1)
		return nil, errors.New("DWD down")
	})

	for i := 0; i < 5; i++ {
		res := s.GetNowcast(52.52, 13.40)
		if res.Available || res.Message != "Radardaten momentan nicht verfügbar" {
			t.Fatalf("unexpected result %+v", res)
		}
		s.GetNowcastMap(52.52, 13.40)
	}
	if got := downloads.Load(); got != 1 {
		t.Fatalf("downloads within retry wait = %d, want 1", got)
	}

	s.mu.Lock()
	s.lastAttempt = time.Now().Add(-dwdRVRetryAfter - time.Second)
	s.mu.Unlock()
	s.GetNowcast(52.52, 13.40)
	if got := downloads.Load(); got != 2 {
		t.Fatalf("downloads after retry wait = %d, want 2", got)
	}
}

func TestNowcast_outsideCoverageNoDownload(t *testing.T) {
	var downloads atomic.Int32
	s := newTestNowcastService(func() ([]nowcastFrame, error) {
		downloads.Add(1)
		return dummyNowcastFrames(), nil
	})

	for _, p := range [][2]float64{{40.42, -3.70}, {-33.87, 151.21}, {64.15, -21.94}} {
		if res := s.GetNowcast(p[0], p[1]); res.Available || res.Message != nowcastOutsideMessage {
			t.Fatalf("GetNowcast%v = %+v", p, res)
		}
		if res := s.GetNowcastMap(p[0], p[1]); res.Available || res.Message != nowcastOutsideMessage {
			t.Fatalf("GetNowcastMap%v = %+v", p, res)
		}
	}
	if got := downloads.Load(); got != 0 {
		t.Fatalf("downloads = %d, want 0", got)
	}
	if !NowcastCovers(52.52, 13.40) || !NowcastCovers(47.42, 10.98) {
		t.Fatal("Berlin/Zugspitze should be covered")
	}
	if NowcastCovers(math.NaN(), 10) {
		t.Fatal("NaN must not be covered")
	}
}

func TestNowcastMapCache_bounded(t *testing.T) {
	s := newTestNowcastService(func() ([]nowcastFrame, error) {
		return nil, errors.New("unexpected download")
	})
	s.storeFrames(dummyNowcastFrames())

	for i := 0; i < nowcastMapCacheMax+40; i++ {
		res := s.GetNowcastMap(50+float64(i)*0.01, 10)
		if !res.Available {
			t.Fatalf("map %d unavailable: %s", i, res.Message)
		}
		s.mapMu.Lock()
		n := len(s.mapCache)
		s.mapMu.Unlock()
		if n > nowcastMapCacheMax {
			t.Fatalf("map cache has %d entries, max %d", n, nowcastMapCacheMax)
		}
	}
	if _, ok := s.mapCache[pointCacheKey(50, 10)]; ok {
		t.Fatal("oldest entry should have been evicted")
	}

	s.mapMu.Lock()
	for k, e := range s.mapCache {
		e.storedAt = time.Now().Add(-nowcastMapCacheTTL)
		s.mapCache[k] = e
	}
	s.storeMapLocked("fresh", NowcastMapResult{})
	n := len(s.mapCache)
	s.mapMu.Unlock()
	if n != 1 {
		t.Fatalf("expired entries kept: %d entries", n)
	}
}

func TestNowcastPointCache_bounded(t *testing.T) {
	s := newTestNowcastService(func() ([]nowcastFrame, error) {
		return nil, errors.New("unexpected download")
	})
	s.storeFrames(dummyNowcastFrames())
	clock := time.Date(2026, 10, 4, 12, 0, 0, 0, time.UTC)
	s.now = func() time.Time { return clock }

	const points = 6000
	for i := 0; i < points; i++ {
		clock = clock.Add(time.Millisecond)
		lat, lon := 48+float64(i/100)*0.01, 9+float64(i%100)*0.01
		s.GetNowcast(lat, lon)
		s.pointMu.Lock()
		n := len(s.pointCache)
		s.pointMu.Unlock()
		if n > dwdRVPointCacheMax {
			t.Fatalf("point cache has %d entries after %d points, max %d", n, i+1, dwdRVPointCacheMax)
		}
	}
	if _, ok := s.pointCache[pointCacheKey(48, 9)]; ok {
		t.Fatal("oldest entry should have been evicted")
	}
	if _, ok := s.pointCache[pointCacheKey(48+float64((points-1)/100)*0.01, 9+float64((points-1)%100)*0.01)]; !ok {
		t.Fatal("newest entry missing")
	}

	// Full cache with only expired entries: cleanup drops all of them.
	clock = clock.Add(dwdRVPointCacheTTL)
	s.pointMu.Lock()
	for len(s.pointCache) < dwdRVPointCacheMax {
		s.pointCache[fmt.Sprintf("old-%d", len(s.pointCache))] = nowcastPointEntry{storedAt: clock.Add(-dwdRVPointCacheTTL)}
	}
	s.storePointLocked("fresh", NowcastResult{})
	n := len(s.pointCache)
	s.pointMu.Unlock()
	if n != 1 {
		t.Fatalf("expired entries kept: %d entries", n)
	}
}

func TestNowcastPointCache_ttl(t *testing.T) {
	s := newTestNowcastService(func() ([]nowcastFrame, error) {
		return nil, errors.New("unexpected download")
	})
	s.storeFrames(dummyNowcastFrames())
	clock := time.Date(2026, 10, 4, 12, 0, 0, 0, time.UTC)
	s.now = func() time.Time { return clock }

	fresh := s.GetNowcast(52.52, 13.40)
	key := pointCacheKey(52.52, 13.40)
	s.pointMu.Lock()
	s.pointCache[key] = nowcastPointEntry{result: NowcastResult{Message: "aus dem Cache"}, storedAt: clock}
	s.pointMu.Unlock()

	clock = clock.Add(dwdRVPointCacheTTL - time.Second)
	if res := s.GetNowcast(52.52, 13.40); res.Message != "aus dem Cache" {
		t.Fatalf("hit within TTL should return the cached value, got %+v", res)
	}

	clock = clock.Add(time.Second)
	res := s.GetNowcast(52.52, 13.40)
	if res.Message != fresh.Message || res.Available != fresh.Available {
		t.Fatalf("expired entry should be recomputed, got %+v, want %+v", res, fresh)
	}
	s.pointMu.Lock()
	e := s.pointCache[key]
	s.pointMu.Unlock()
	if !e.storedAt.Equal(clock) || e.result.Message != fresh.Message {
		t.Fatalf("recomputed result not stored: %+v", e)
	}
}

func TestNowcastRefresh_panicBecomesError(t *testing.T) {
	var downloads atomic.Int32
	s := newTestNowcastService(func() ([]nowcastFrame, error) {
		downloads.Add(1)
		panic("corrupt archive")
	})

	err := s.refresh()
	if err == nil || err.Error() != "rv nowcast refresh panic: corrupt archive" {
		t.Fatalf("refresh err = %v", err)
	}
	s.mu.RLock()
	inFlight := s.inFlight
	s.mu.RUnlock()
	if inFlight != nil {
		t.Fatal("inFlight not cleared after panic")
	}

	if res := s.GetNowcast(52.52, 13.40); res.Available || res.Message != "Radardaten momentan nicht verfügbar" {
		t.Fatalf("unexpected result %+v", res)
	}
	if got := downloads.Load(); got != 1 {
		t.Fatalf("downloads within retry wait = %d, want 1", got)
	}

	s.mu.Lock()
	s.lastAttempt = time.Now().Add(-dwdRVRetryAfter - time.Second)
	s.mu.Unlock()
	s.GetNowcast(52.52, 13.40)
	if got := downloads.Load(); got != 2 {
		t.Fatalf("downloads after retry wait = %d, want 2", got)
	}
}

func TestNowcastMap_renderPanicNotCached(t *testing.T) {
	s := newTestNowcastService(func() ([]nowcastFrame, error) {
		return nil, errors.New("unexpected download")
	})
	s.storeFrames(dummyNowcastFrames())
	var renders atomic.Int32
	s.renderMap = func(lat, lon float64) NowcastMapResult {
		renders.Add(1)
		panic("render failed")
	}

	for i := 0; i < 2; i++ {
		res := s.GetNowcastMap(52.52, 13.40)
		if res.Available || res.Message != "Radarkarte nicht verfügbar" {
			t.Fatalf("result %+v", res)
		}
	}
	if got := renders.Load(); got != 2 {
		t.Fatalf("renders = %d, want 2 (error result must not be cached)", got)
	}
	s.mapMu.Lock()
	cached, flights := len(s.mapCache), len(s.mapFlights)
	s.mapMu.Unlock()
	if cached != 0 || flights != 0 {
		t.Fatalf("cache=%d flights=%d, want 0/0", cached, flights)
	}
	if len(s.mapRender) != 0 {
		t.Fatalf("render slots still held: %d", len(s.mapRender))
	}
}
