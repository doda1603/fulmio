package services

import (
	"bytes"
	"encoding/base64"
	"errors"
	"image"
	"image/color"
	"image/png"
	"math"
	"sync/atomic"
	"testing"
	"time"
)

func testCloudGrid(ts time.Time) *satCloudGrid {
	alpha := make([]uint8, satW*satH)
	// Opaque cloud over the grid cell containing Kassel (51.32 N, 9.5 E).
	mx, my := lonLatToMercator(9.5, 51.32)
	cx := int((mx - satMinX) / satPixel)
	cy := int((satMaxY - my) / satPixel)
	for y := cy - 5; y <= cy+5; y++ {
		for x := cx - 5; x <= cx+5; x++ {
			alpha[y*satW+x] = 255
		}
	}
	return &satCloudGrid{time: ts, alpha: alpha}
}

func TestMercatorRoundtrip(t *testing.T) {
	x, y := lonLatToMercator(13.41, 52.52)
	lon, lat := mercatorToLonLat(x, y)
	if math.Abs(lon-13.41) > 1e-9 || math.Abs(lat-52.52) > 1e-9 {
		t.Fatalf("roundtrip = %v,%v", lon, lat)
	}
}

func TestCropCloudGrid_centerCloudyCornersInside(t *testing.T) {
	ts := time.Date(2026, 10, 16, 8, 40, 0, 0, time.UTC)
	r := cropCloudGrid(testCloudGrid(ts), 51.32, 9.5, satCloudLead, nil)
	if !r.Available || len(r.Coordinates) != 4 {
		t.Fatalf("result = %+v", r)
	}
	nw, se := r.Coordinates[0], r.Coordinates[2]
	if !(nw[0] < 9.5 && se[0] > 9.5 && nw[1] > 51.32 && se[1] < 51.32) {
		t.Fatalf("location not inside crop: nw=%v se=%v", nw, se)
	}
	raw, _ := base64.StdEncoding.DecodeString(r.PNGBase64)
	img, err := png.Decode(bytes.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	b := img.Bounds()
	// Location in image coordinates (linear in Mercator).
	mx, my := lonLatToMercator(9.5, 51.32)
	wx, ny := lonLatToMercator(nw[0], nw[1])
	ex, sy := lonLatToMercator(se[0], se[1])
	px := int((mx - wx) / (ex - wx) * float64(b.Dx()))
	py := int((ny - my) / (ny - sy) * float64(b.Dy()))
	if c := color.NRGBAModel.Convert(img.At(px, py)).(color.NRGBA); c.A != 255 || c.R != 255 {
		t.Fatalf("center = %v, want opaque white", c)
	}
	if _, _, _, a := img.At(0, 0).RGBA(); a != 0 {
		t.Fatal("clear corner must be transparent")
	}
}

func TestCloudAlpha_maskAndIR(t *testing.T) {
	ir := image.NewGray(image.Rect(0, 0, satW, satH))
	mask := image.NewRGBA(image.Rect(0, 0, satW, satH))
	green := color.RGBA{0, 190, 0, 255}
	for y := 0; y < satH; y++ {
		for x := 0; x < satW; x++ {
			ir.SetGray(x, y, color.Gray{40}) // warm ground
			mask.SetRGBA(x, y, green)
		}
	}
	// Low cloud: masked but barely colder than ground.
	for y := 100; y < 120; y++ {
		for x := 100; x < 120; x++ {
			mask.SetRGBA(x, y, color.RGBA{255, 255, 255, 255})
			ir.SetGray(x, y, color.Gray{60})
		}
	}
	// Cold cirrus the mask missed.
	for y := 300; y < 320; y++ {
		for x := 300; x < 320; x++ {
			ir.SetGray(x, y, color.Gray{160})
		}
	}
	a := cloudAlpha(ir, mask)
	at := func(x, y int) uint8 { return a[y*satW+x] }
	if at(10, 10) != 0 {
		t.Fatalf("clear ground alpha = %d", at(10, 10))
	}
	if low := at(110, 110); low < 60 || low > 180 {
		t.Fatalf("low cloud alpha = %d, want medium", low)
	}
	if high := at(310, 310); high < 200 {
		t.Fatalf("cirrus alpha = %d, want dense", high)
	}
	if noMask := cloudAlpha(ir, nil); noMask[110*satW+110] != 0 || noMask[310*satW+310] < 200 {
		t.Fatalf("IR-only alpha low=%d high=%d", noMask[110*satW+110], noMask[310*satW+310])
	}
}

func TestSatCloudService_staleGridServedWhileRefreshing(t *testing.T) {
	now := time.Date(2026, 10, 16, 9, 0, 0, 0, time.UTC)
	s := NewSatCloudService()
	s.now = func() time.Time { return now }
	var calls atomic.Int32
	release := make(chan struct{})
	s.fetchGrid = func() (*satCloudGrid, error) {
		if calls.Add(1) == 1 {
			return testCloudGrid(now.Add(-20 * time.Minute)), nil
		}
		<-release
		return testCloudGrid(now.Add(-5 * time.Minute)), nil
	}

	if r := s.GetCloudMap(51.32, 9.5, nil); !r.Available {
		t.Fatalf("first call: %+v", r)
	}
	now = now.Add(11 * time.Minute)
	r := s.GetCloudMap(51.32, 9.5, nil)
	if !r.Available || !r.Time.Equal(time.Date(2026, 10, 16, 8, 40, 0, 0, time.UTC)) {
		t.Fatalf("stale call should return old grid at once: %+v", r.Time)
	}
	close(release)
	deadline := time.Now().Add(2 * time.Second)
	for {
		s.mu.Lock()
		done := s.refreshing == nil
		s.mu.Unlock()
		if done {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("refresh did not finish")
		}
		time.Sleep(5 * time.Millisecond)
	}
	if r := s.GetCloudMap(51.32, 9.5, nil); !r.Time.Equal(time.Date(2026, 10, 16, 9, 6, 0, 0, time.UTC)) {
		t.Fatalf("after refresh time = %v", r.Time)
	}
	if calls.Load() != 2 {
		t.Fatalf("fetch calls = %d, want 2", calls.Load())
	}
}

func TestSatCloudService_failureAndOutside(t *testing.T) {
	s := NewSatCloudService()
	s.fetchGrid = func() (*satCloudGrid, error) { return nil, errors.New("offline") }
	if r := s.GetCloudMap(51.32, 9.5, nil); r.Available {
		t.Fatal("no grid must be unavailable")
	}
	if r := s.GetCloudMap(-33.87, 151.21, nil); r.Available || r.Message != nowcastOutsideMessage {
		t.Fatalf("outside = %+v", r)
	}
}

func TestSatCloudService_oldImageHidden(t *testing.T) {
	now := time.Date(2026, 10, 16, 9, 0, 0, 0, time.UTC)
	s := NewSatCloudService()
	s.now = func() time.Time { return now }
	s.fetchGrid = func() (*satCloudGrid, error) { return testCloudGrid(now.Add(-2 * time.Hour)), nil }
	if r := s.GetCloudMap(51.32, 9.5, nil); r.Available {
		t.Fatal("two-hour-old image must not be shown")
	}
}

// texturedAlpha is a blobby cloud field shifted by (sx, sy) pixels.
func texturedAlpha(sx, sy int) []uint8 {
	alpha := make([]uint8, satW*satH)
	for y := 0; y < satH; y++ {
		for x := 0; x < satW; x++ {
			u, v := float64(x-sx), float64(y-sy)
			s := math.Sin(u/23)*math.Cos(v/31) + 0.6*math.Sin((u+v)/17) + 0.4*math.Cos((u-2*v)/41)
			alpha[y*satW+x] = uint8(clamp01(float32(s*0.5)) * 255)
		}
	}
	return alpha
}

func TestCloudMotion_followsShift(t *testing.T) {
	ts := time.Date(2026, 10, 16, 8, 40, 0, 0, time.UTC)
	// 30 px east and 12 px north within the 30-minute gap.
	grid := &satCloudGrid{time: ts, alpha: texturedAlpha(30, -12), prev: texturedAlpha(0, 0)}
	mx, my := lonLatToMercator(9.5, 51.32)
	vx, vy, ok := cloudMotionPx(grid, int((mx-satMinX)/satPixel), int((satMaxY-my)/satPixel))
	if !ok || math.Abs(vx-1) > 0.05 || math.Abs(vy+0.4) > 0.05 {
		t.Fatalf("motion = %v,%v ok=%v, want 1,-0.4 px/min", vx, vy, ok)
	}

	r := cropCloudGrid(grid, 51.32, 9.5, satCloudLead, nil)
	if r.Motion == nil || r.Motion.LonPerHour <= 0 || r.Motion.LatPerHour <= 0 {
		t.Fatalf("motion = %+v, want east-north drift", r.Motion)
	}
	still := cropCloudGrid(&satCloudGrid{time: ts, alpha: grid.alpha}, 51.32, 9.5, satCloudLead, nil)
	// Moving east-north: the crop reaches further west and south.
	if !(r.Coordinates[0][0] < still.Coordinates[0][0] && r.Coordinates[2][1] < still.Coordinates[2][1]) {
		t.Fatalf("crop not extended upwind: %v vs %v", r.Coordinates, still.Coordinates)
	}
	if r.Coordinates[1][0] != still.Coordinates[1][0] || r.Coordinates[0][1] != still.Coordinates[0][1] {
		t.Fatalf("downwind edges must stay: %v vs %v", r.Coordinates, still.Coordinates)
	}
}

func TestCloudMotion_noStructureNoMotion(t *testing.T) {
	ts := time.Date(2026, 10, 16, 8, 40, 0, 0, time.UTC)
	clear := make([]uint8, satW*satH)
	if r := cropCloudGrid(&satCloudGrid{time: ts, alpha: clear, prev: clear}, 51.32, 9.5, satCloudLead, nil); r.Motion != nil {
		t.Fatalf("clear sky motion = %+v", r.Motion)
	}
}

func TestCloudMotion_modelWindWhenTrackingStalls(t *testing.T) {
	ts := time.Date(2026, 10, 16, 8, 40, 0, 0, time.UTC)
	// Low stratus: the image barely changes, the tracking finds no drift.
	still := texturedAlpha(0, 0)
	grid := &satCloudGrid{time: ts, alpha: still, prev: still}
	steer := &CloudSteering{HeadingDeg: 90, SpeedKmh: 40}

	r := cropCloudGrid(grid, 51.32, 9.5, satCloudLead, steer)
	wantLon := 40 / (111.32 * math.Cos(51.32*math.Pi/180))
	if r.Motion == nil || math.Abs(r.Motion.LonPerHour-wantLon) > 0.002 || math.Abs(r.Motion.LatPerHour) > 0.002 {
		t.Fatalf("motion = %+v, want %.4f°/h east from the model wind", r.Motion, wantLon)
	}
	plain := cropCloudGrid(&satCloudGrid{time: ts, alpha: still}, 51.32, 9.5, satCloudLead, nil)
	if !(r.Coordinates[0][0] < plain.Coordinates[0][0]) || r.Coordinates[1][0] != plain.Coordinates[1][0] {
		t.Fatalf("crop not extended west: %v vs %v", r.Coordinates, plain.Coordinates)
	}

	// Clear sky (nothing to track) also takes the model wind.
	clear := make([]uint8, satW*satH)
	if r := cropCloudGrid(&satCloudGrid{time: ts, alpha: clear, prev: clear}, 51.32, 9.5, satCloudLead, steer); r.Motion == nil {
		t.Fatal("clear sky with model wind: no motion")
	}
}

func TestCloudMotion_satelliteKeptWhenItFitsModelWind(t *testing.T) {
	ts := time.Date(2026, 10, 16, 8, 40, 0, 0, time.UTC)
	// Satellite: 1 px/min east, 0.4 north ≈ 60 km/h towards east-northeast.
	grid := &satCloudGrid{time: ts, alpha: texturedAlpha(30, -12), prev: texturedAlpha(0, 0)}
	sat := cropCloudGrid(grid, 51.32, 9.5, satCloudLead, nil)

	fits := cropCloudGrid(grid, 51.32, 9.5, satCloudLead, &CloudSteering{HeadingDeg: 80, SpeedKmh: 35})
	if *fits.Motion != *sat.Motion {
		t.Fatalf("fitting wind replaced the satellite drift: %+v vs %+v", fits.Motion, sat.Motion)
	}
	opposite := cropCloudGrid(grid, 51.32, 9.5, satCloudLead, &CloudSteering{HeadingDeg: 250, SpeedKmh: 35})
	if opposite.Motion.LonPerHour >= 0 || opposite.Motion.LatPerHour >= 0 {
		t.Fatalf("contradicting satellite drift kept: %+v", opposite.Motion)
	}
	slow := cropCloudGrid(grid, 51.32, 9.5, satCloudLead, &CloudSteering{HeadingDeg: 70, SpeedKmh: 15})
	if *slow.Motion == *sat.Motion {
		t.Fatal("satellite drift 4× the model wind kept")
	}
}

func TestMotionAgrees(t *testing.T) {
	cases := []struct {
		vx, vy, sx, sy float64
		want           bool
	}{
		{1, 0, 1, 0, true},
		{2.9, 0, 1, 0, true},
		{3.1, 0, 1, 0, false},
		{0.3, 0, 1, 0, false},
		{1, 1.6, 1, 0, true},  // 58°
		{1, 1.8, 1, 0, false}, // 61°
		{-1, 0, 1, 0, false},
		{0, 0, 1, 0, false},
	}
	for _, tc := range cases {
		if got := motionAgrees(tc.vx, tc.vy, tc.sx, tc.sy); got != tc.want {
			t.Errorf("motionAgrees(%v,%v, %v,%v) = %v, want %v", tc.vx, tc.vy, tc.sx, tc.sy, got, tc.want)
		}
	}
}
