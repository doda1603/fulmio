package services

import (
	"encoding/base64"
	"fmt"
	"image"
	"image/color"
	"log"
	"math"
	"runtime/debug"
	"time"

	"github.com/shyrmapp/radolan"
)

const (
	nowcastMapKm = 160
	// Pixels per 1-km radar cell; values are interpolated bilinearly so cell
	// edges come out smooth instead of 1-km blocks.
	nowcastMapScale = 3

	nowcastMapCacheMax   = 64
	nowcastMapCacheTTL   = 10 * time.Minute
	nowcastMapMaxRenders = 2

	// Share of cells without radar data around the place up to which a map
	// still says how much precipitation there is.
	nowcastMapMaxMissing = 0.05
)

type nowcastMapEntry struct {
	result   NowcastMapResult
	storedAt time.Time
}

// nowcastMapCall is one running render; requests for the same key wait on done.
type nowcastMapCall struct {
	done   chan struct{}
	result NowcastMapResult
}

// NowcastMapFrame is one cropped radar PNG.
type NowcastMapFrame struct {
	Time      time.Time `json:"time"`
	PNGBase64 string    `json:"pngBase64"`
}

// NowcastMapResult is the cropped 2h radar animation for a location.
type NowcastMapResult struct {
	Available   bool               `json:"available"`
	Message     string             `json:"message,omitempty"`
	Center      *NowcastMapCenter  `json:"center,omitempty"`
	Km          int                `json:"km,omitempty"`
	Coordinates []NowcastMapCorner `json:"coordinates,omitempty"` // NW, NE, SE, SW as [lon, lat]
	Frames      []NowcastMapFrame  `json:"frames,omitempty"`
	Precip      *NowcastMapPrecip  `json:"precip,omitempty"`
}

// NowcastMapPrecip sums up what all frames show together, so the app can say
// why the animation looks empty. Missing where the radar does not cover enough
// of the map to tell.
type NowcastMapPrecip struct {
	// NearestKm is the distance to the closest wet cell, missing without any.
	NearestKm *int `json:"nearestKm,omitempty"`
	// PeakKm2 is the wet area of the wettest frame (a radar cell is 1 km²).
	PeakKm2 int `json:"peakKm2"`
}

// NowcastMapCorner is a WGS84 [longitude, latitude] pair (MapLibre image source order).
type NowcastMapCorner [2]float64

// NowcastMapCenter is the crop origin (device location).
type NowcastMapCenter struct {
	Lat float64 `json:"lat"`
	Lon float64 `json:"lon"`
}

// GetNowcastMap returns cropped PNGs around lat/lon from in-memory RV frames.
func (s *DWDRadarNowcastService) GetNowcastMap(lat, lon float64) NowcastMapResult {
	if !NowcastCovers(lat, lon) {
		return NowcastMapResult{Available: false, Message: nowcastOutsideMessage}
	}
	if err := s.ensureFresh(); err != nil {
		s.mu.RLock()
		empty := len(s.frames) == 0
		s.mu.RUnlock()
		if empty {
			return NowcastMapResult{Available: false, Message: "Radardaten momentan nicht verfügbar"}
		}
	}

	key := pointCacheKey(lat, lon)
	s.mu.RLock()
	issued := s.issuedAt
	s.mu.RUnlock()
	cacheGen := issued.UTC().Format(time.RFC3339)

	s.mapMu.Lock()
	if s.mapKey != cacheGen {
		s.mapCache = make(map[string]nowcastMapEntry)
		s.mapKey = cacheGen
	}
	if cached, ok := s.mapCache[key]; ok && time.Since(cached.storedAt) < nowcastMapCacheTTL {
		s.mapMu.Unlock()
		return cached.result
	}
	flightKey := cacheGen + "|" + key
	if call, ok := s.mapFlights[flightKey]; ok {
		s.mapMu.Unlock()
		<-call.done
		return call.result
	}
	call := &nowcastMapCall{done: make(chan struct{})}
	s.mapFlights[flightKey] = call
	s.mapMu.Unlock()

	s.renderMapCall(call, flightKey, key, cacheGen, lat, lon)
	return call.result
}

// renderMapCall renders one map under the global render limit and publishes
// it to waiters. A panic becomes an uncached error result.
func (s *DWDRadarNowcastService) renderMapCall(call *nowcastMapCall, flightKey, key, cacheGen string, lat, lon float64) {
	s.mapRender <- struct{}{}
	defer func() {
		<-s.mapRender
		failed := false
		if r := recover(); r != nil {
			log.Printf("dwd radar nowcast map panic: %v\n%s", r, debug.Stack())
			call.result = NowcastMapResult{Available: false, Message: "Radarkarte nicht verfügbar"}
			failed = true
		}
		s.mapMu.Lock()
		delete(s.mapFlights, flightKey)
		if !failed && s.mapKey == cacheGen {
			s.storeMapLocked(key, call.result)
		}
		s.mapMu.Unlock()
		close(call.done)
	}()
	call.result = s.renderMap(lat, lon)
}

// storeMapLocked caches a map result, dropping expired and then oldest entries
// beyond nowcastMapCacheMax. Caller holds mapMu.
func (s *DWDRadarNowcastService) storeMapLocked(key string, result NowcastMapResult) {
	now := time.Now()
	for k, e := range s.mapCache {
		if now.Sub(e.storedAt) >= nowcastMapCacheTTL {
			delete(s.mapCache, k)
		}
	}
	for len(s.mapCache) >= nowcastMapCacheMax {
		oldestKey := ""
		var oldest time.Time
		for k, e := range s.mapCache {
			if oldestKey == "" || e.storedAt.Before(oldest) {
				oldestKey, oldest = k, e.storedAt
			}
		}
		delete(s.mapCache, oldestKey)
	}
	s.mapCache[key] = nowcastMapEntry{result: result, storedAt: now}
}

func (s *DWDRadarNowcastService) extractMap(lat, lon float64) NowcastMapResult {
	s.mu.RLock()
	frames := s.frames
	s.mu.RUnlock()

	if len(frames) == 0 {
		return NowcastMapResult{Available: false, Message: "Radardaten momentan nicht verfügbar"}
	}

	ix, iy, ok := rvGridIndex(lat, lon)
	if !ok {
		return NowcastMapResult{Available: false, Message: nowcastOutsideMessage}
	}

	half := nowcastMapKm / 2
	corners, ok := cropCornersWGS84(rvCoverageGrid, float64(ix), float64(iy), float64(half), lat, lon)
	if !ok {
		return NowcastMapResult{Available: false, Message: "Radarprojektion nicht verfügbar"}
	}

	out := make([]NowcastMapFrame, 0, len(frames))
	img := newCropImage(half, nowcastMapScale)
	for _, f := range frames {
		if f.grid == nil {
			continue
		}
		pngBytes, err := renderCropPNG(img, f.grid, ix, iy, half, nowcastMapScale)
		if err != nil {
			continue
		}
		out = append(out, NowcastMapFrame{
			Time:      f.forecastTime.UTC(),
			PNGBase64: base64.StdEncoding.EncodeToString(pngBytes),
		})
	}
	if len(out) == 0 {
		return NowcastMapResult{Available: false, Message: "Radarkarte nicht verfügbar"}
	}

	return NowcastMapResult{
		Available:   true,
		Center:      &NowcastMapCenter{Lat: lat, Lon: lon},
		Km:          nowcastMapKm,
		Coordinates: corners,
		Frames:      out,
		Precip:      precipInCrop(frames, ix, iy, half),
	}
}

// precipInCrop finds the nearest and the most precipitation of all frames in
// the square drawn around (cx, cy). It counts the cells renderCropPNG colours.
func precipInCrop(frames []nowcastFrame, cx, cy, halfKm int) *NowcastMapPrecip {
	nearest := math.Inf(1)
	peak, cells, missing := 0, 0, 0
	for _, f := range frames {
		if f.grid == nil {
			continue
		}
		wet := 0
		for dy := -halfKm; dy < halfKm; dy++ {
			for dx := -halfKm; dx < halfKm; dx++ {
				v := f.grid.At(cx+dx, cy+dy)
				if radolan.IsNaN(v) {
					missing++
				} else if v >= radarWetMin {
					wet++
					nearest = min(nearest, math.Hypot(float64(dx), float64(dy)))
				}
				cells++
			}
		}
		peak = max(peak, wet)
	}
	if cells == 0 || float64(missing) > nowcastMapMaxMissing*float64(cells) {
		return nil
	}
	precip := &NowcastMapPrecip{PeakKm2: peak}
	if peak > 0 {
		km := int(math.Round(nearest))
		precip.NearestKm = &km
	}
	return precip
}

func cropCornersWGS84(comp *radolan.Composite, cx, cy, half, guessLat, guessLon float64) ([]NowcastMapCorner, bool) {
	// PNG row 0 is north (smaller RADOLAN y). MapLibre image corners: NW, NE, SE, SW.
	points := [4][2]float64{
		{cx - half, cy - half}, // NW
		{cx + half, cy - half}, // NE
		{cx + half, cy + half}, // SE
		{cx - half, cy + half}, // SW
	}
	out := make([]NowcastMapCorner, 4)
	for i, p := range points {
		lat, lon, ok := unproject(comp, p[0], p[1], guessLat, guessLon)
		if !ok {
			return nil, false
		}
		out[i] = NowcastMapCorner{round5(lon), round5(lat)}
	}
	return out, true
}

func round5(v float64) float64 {
	return math.Round(v*1e5) / 1e5
}

// unproject inverts Composite.Project with Newton steps (RADOLAN has no Unproject).
func unproject(c *radolan.Composite, px, py, lat0, lon0 float64) (lat, lon float64, ok bool) {
	if c == nil || !c.HasProjection {
		return 0, 0, false
	}
	lat, lon = lat0, lon0
	const eps = 1e-4
	for i := 0; i < 20; i++ {
		x, y := c.Project(lat, lon)
		if math.IsNaN(x) || math.IsNaN(y) {
			return 0, 0, false
		}
		dx := px - x
		dy := py - y
		if dx*dx+dy*dy < 1e-8 {
			return lat, lon, true
		}
		xLat, yLat := c.Project(lat+eps, lon)
		xLon, yLon := c.Project(lat, lon+eps)
		j11 := (xLat - x) / eps
		j12 := (xLon - x) / eps
		j21 := (yLat - y) / eps
		j22 := (yLon - y) / eps
		det := j11*j22 - j12*j21
		if math.Abs(det) < 1e-18 {
			return 0, 0, false
		}
		lat += (j22*dx - j12*dy) / det
		lon += (-j21*dx + j11*dy) / det
	}
	x, y := c.Project(lat, lon)
	if math.IsNaN(x) || math.IsNaN(y) {
		return 0, 0, false
	}
	return lat, lon, (px-x)*(px-x)+(py-y)*(py-y) < 1e-4
}

// newCropImage returns the canvas renderCropPNG draws into. One canvas serves
// all frames of a map: renderCropPNG sets every pixel, so nothing carries over.
func newCropImage(halfKm, scale int) *image.Paletted {
	dst := halfKm * 2 * max(scale, 1)
	return image.NewPaletted(image.Rect(0, 0, dst, dst), radarPalette)
}

func renderCropPNG(img *image.Paletted, grid *rvGrid, cx, cy, halfKm, scale int) ([]byte, error) {
	if scale < 1 {
		scale = 1
	}
	src := halfKm * 2
	dst := src * scale
	if img.Rect != image.Rect(0, 0, dst, dst) {
		return nil, fmt.Errorf("crop canvas %v, want %dx%d", img.Rect, dst, dst)
	}

	// cell returns the radar value at crop-local cell (col, row); missing
	// data counts as dry so it blends into the edges.
	cell := func(col, row int) float32 {
		v := grid.At(cx-halfKm+col, cy-halfKm+row)
		if radolan.IsNaN(v) || v < 0 {
			return 0
		}
		return v
	}

	inv := 1 / float64(scale)
	for py := 0; py < dst; py++ {
		fy := (float64(py)+0.5)*inv - 0.5
		y0 := int(math.Floor(fy))
		ty := float32(fy - float64(y0))
		for px := 0; px < dst; px++ {
			fx := (float64(px)+0.5)*inv - 0.5
			x0 := int(math.Floor(fx))
			tx := float32(fx - float64(x0))
			top := cell(x0, y0)*(1-tx) + cell(x0+1, y0)*tx
			bottom := cell(x0, y0+1)*(1-tx) + cell(x0+1, y0+1)*tx
			img.SetColorIndex(px, py, radarPrecipIndex(top*(1-ty)+bottom*ty))
		}
	}

	return encodePNG(img)
}

// radarClasses is the DWD colour scale of the "Niederschlagsradar" WMS layer
// (maps.dwd.de): each colour applies below its upper bound in mm / 5 min,
// starting at 0.1 mm/h. Values from the last bound on keep the last colour.
var radarClasses = []struct {
	upper float32
	color color.RGBA
}{
	{0.017, color.RGBA{0x33, 0xff, 0xff, 0xff}}, // 0.1–0.2 mm/h
	{0.033, color.RGBA{0x1a, 0xcc, 0x9a, 0xff}}, // 0.2–0.4
	{0.083, color.RGBA{0x01, 0x99, 0x34, 0xff}}, // 0.4–1
	{0.167, color.RGBA{0x4d, 0xb3, 0x1b, 0xff}}, // 1–2
	{0.25, color.RGBA{0x99, 0xcc, 0x01, 0xff}},  // 2–3
	{0.417, color.RGBA{0xcc, 0xe6, 0x01, 0xff}}, // 3–5
	{0.625, color.RGBA{0xff, 0xff, 0x01, 0xff}}, // 5–7.5
	{0.833, color.RGBA{0xff, 0xc4, 0x01, 0xff}}, // 7.5–10
	{1.25, color.RGBA{0xff, 0x89, 0x01, 0xff}},  // 10–15
	{2.5, color.RGBA{0xff, 0x45, 0x01, 0xff}},   // 15–30
	{3.75, color.RGBA{0xfe, 0x00, 0x00, 0xff}},  // 30–45
	{6.25, color.RGBA{0xe5, 0x00, 0x4c, 0xff}},  // 45–75
	{8.333, color.RGBA{0xcc, 0x00, 0x98, 0xff}}, // 75–100
	{12.5, color.RGBA{0x66, 0x00, 0xcb, 0xff}},  // 100–150
	{0, color.RGBA{0x00, 0x00, 0xfe, 0xff}},     // ≥ 150
}

// radarWetMin is the DWD lower bound (0.1 mm/h) in mm / 5 min.
const radarWetMin = float32(0.008)

// radarPalette holds transparent at index 0 and the DWD classes after it.
// Colours are fully opaque: MapLibre samples (0,0,0,0) against
// semi-transparent rain and paints dark fringes around cells.
var radarPalette = func() color.Palette {
	p := color.Palette{color.RGBA{0, 0, 0, 0}}
	for _, c := range radarClasses {
		p = append(p, c.color)
	}
	return p
}()

func radarPrecipIndex(mm float32) uint8 {
	if radolan.IsNaN(mm) || mm < radarWetMin {
		return 0
	}
	for i, c := range radarClasses[:len(radarClasses)-1] {
		if mm < c.upper {
			return uint8(i + 1)
		}
	}
	return uint8(len(radarClasses))
}

func radarPrecipColor(mm float32) color.RGBA {
	return radarPalette[radarPrecipIndex(mm)].(color.RGBA)
}
