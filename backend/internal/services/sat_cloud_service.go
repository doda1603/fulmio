package services

import (
	"bytes"
	"encoding/base64"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"io"
	"log"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"runtime/debug"
	"sync"
	"time"
)

const (
	satCloudWMS       = "https://view.eumetsat.int/geoserver/ows"
	satCloudIRLayer   = "mtg_fd:ir105_hrfi" // MTG FCI IR 10.5 µm, every 10 minutes, day and night
	satCloudIRCaps    = "https://view.eumetsat.int/geoserver/mtg_fd/ir105_hrfi/ows?service=WMS&version=1.3.0&request=GetCapabilities"
	satCloudMaskLayer = "msg_fes:clm" // MSG cloud mask: white = cloudy
	satCloudUserAgent = "Fulmio/1.0 (weather radar)"

	satCloudRefreshEvery = 10 * time.Minute
	satCloudRetryAfter   = 2 * time.Minute
	satCloudMaxAge       = 90 * time.Minute // anything older is no longer shown
	satCloudMotionGap    = 30 * time.Minute // Time gap of the comparison image for cloud movement
	// The map shows radar frames up to +2 h after "now"; the satellite image is older.
	satCloudLead = 150 * time.Minute

	// Web-Mercator extent (EPSG:3857) covering the DE1200 radar grid plus margin.
	satMinX  = 60000.0
	satMaxY  = 7700000.0
	satPixel = 1500.0 // m (Mercator) per pixel, ≈ 0.95 km at 51° N
	satW     = 1420
	satH     = 1380

	satCropHalfKm = 115.0 // covers the 160-km radar crop and the map's pan bounds
	satCacheMax   = 256
	satAlphaSteps = 32

	// Cloud motion: block matching around the location, coarse then full resolution.
	satMotionFactor   = 4   // coarse block size in pixels
	satMotionHalf     = 40  // coarse window half size (≈ 150 km)
	satMotionSearch   = 16  // coarse search range (≈ 120 km/h at a 30-min gap)
	satMotionRefine   = 4   // full-resolution search around the coarse match
	satMotionMinStd   = 6.0 // alpha std dev below this: too little structure to track
	satMotionMinScore = 0.5 // correlation of the best match
	satMaxExtendPx    = 450 // cap for the upwind crop extension

	// The satellite drift is kept only while it fits the model wind this well.
	satMotionMaxAngle = 60.0 // degrees between the two directions
	satMotionMaxRatio = 3.0  // factor between the two speeds
)

var satTimeDefaultRe = regexp.MustCompile(`<Dimension name="time" default="([^"]+)"`)

// SatCloudMapResult is a cloud overlay PNG around a location.
type SatCloudMapResult struct {
	Available   bool               `json:"available"`
	Message     string             `json:"message,omitempty"`
	Source      string             `json:"source,omitempty"`
	Time        *time.Time         `json:"time,omitempty"`
	Coordinates []NowcastMapCorner `json:"coordinates,omitempty"` // NW, NE, SE, SW as [lon, lat]
	PNGBase64   string             `json:"pngBase64,omitempty"`
	// Motion is the cloud drift near the location; the client shifts the image
	// by Motion × (frame time − Time). Nil when it could not be estimated.
	Motion *SatCloudMotion `json:"motion,omitempty"`
}

// SatCloudMotion is a drift in degrees per hour.
type SatCloudMotion struct {
	LonPerHour float64 `json:"lonPerHour"`
	LatPerHour float64 `json:"latPerHour"`
}

// CloudSteering is the model wind that carries the clouds (from the client's
// forecast, about 3 km up): the direction it blows towards and its speed.
type CloudSteering struct {
	HeadingDeg float64
	SpeedKmh   float64
}

// satCloudGrid is the cloud opacity (0–255) on the Mercator grid.
type satCloudGrid struct {
	time  time.Time
	alpha []uint8 // satW*satH, row 0 = north
	// prev is the opacity satCloudMotionGap earlier (nil if unavailable).
	prev []uint8
}

// SatCloudService loads one Germany-wide satellite cloud image and crops it
// per location. Refreshes run in the background; callers get the last image.
type SatCloudService struct {
	client *http.Client
	// fetchGrid downloads the newest imagery (replaceable in tests).
	fetchGrid func() (*satCloudGrid, error)
	now       func() time.Time

	mu          sync.Mutex
	grid        *satCloudGrid
	fetchedAt   time.Time
	lastAttempt time.Time
	refreshing  chan struct{}
	cache       map[string]SatCloudMapResult
}

// NewSatCloudService creates the service (no fetch until the first request).
func NewSatCloudService() *SatCloudService {
	s := &SatCloudService{
		client: &http.Client{Timeout: 30 * time.Second},
		now:    time.Now,
		cache:  make(map[string]SatCloudMapResult),
	}
	s.fetchGrid = s.download
	return s
}

// GetCloudMap returns the cloud overlay around lat/lon. steer (optional) is the
// model wind used when the satellite drift is missing or does not fit it.
func (s *SatCloudService) GetCloudMap(lat, lon float64, steer *CloudSteering) SatCloudMapResult {
	if !NowcastCovers(lat, lon) {
		return SatCloudMapResult{Available: false, Message: nowcastOutsideMessage}
	}
	grid := s.ensureGrid()
	if grid == nil {
		return SatCloudMapResult{Available: false, Message: "Satellitenbild momentan nicht verfügbar"}
	}
	if s.now().Sub(grid.time) > satCloudMaxAge {
		return SatCloudMapResult{Available: false, Message: "Satellitenbild veraltet"}
	}

	key := pointCacheKey(lat, lon)
	if steer != nil {
		key += fmt.Sprintf("|%.0f,%.0f", steer.HeadingDeg, steer.SpeedKmh)
	}
	s.mu.Lock()
	if s.grid == grid {
		if cached, ok := s.cache[key]; ok {
			s.mu.Unlock()
			return cached
		}
	}
	s.mu.Unlock()

	result := cropCloudGrid(grid, lat, lon, s.now().Sub(grid.time)+satCloudLead, steer)

	s.mu.Lock()
	if s.grid == grid {
		if len(s.cache) >= satCacheMax {
			s.cache = make(map[string]SatCloudMapResult)
		}
		s.cache[key] = result
	}
	s.mu.Unlock()
	return result
}

// ensureGrid returns the current grid. A stale grid is returned at once while
// a background refresh runs; only without any grid the caller waits.
func (s *SatCloudService) ensureGrid() *satCloudGrid {
	s.mu.Lock()
	grid := s.grid
	stale := grid == nil || s.now().Sub(s.fetchedAt) > satCloudRefreshEvery
	if !stale {
		s.mu.Unlock()
		return grid
	}
	wait := s.refreshing
	if wait == nil && (grid == nil || s.now().Sub(s.lastAttempt) >= satCloudRetryAfter) {
		wait = make(chan struct{})
		s.refreshing = wait
		s.lastAttempt = s.now()
		go s.refresh(wait)
	}
	s.mu.Unlock()

	if grid != nil || wait == nil {
		return grid
	}
	<-wait
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.grid
}

func (s *SatCloudService) refresh(done chan struct{}) {
	var grid *satCloudGrid
	defer func() {
		if r := recover(); r != nil {
			log.Printf("sat cloud refresh panic: %v\n%s", r, debug.Stack())
			grid = nil
		}
		s.mu.Lock()
		if grid != nil {
			s.grid = grid
			s.fetchedAt = s.now()
			s.cache = make(map[string]SatCloudMapResult)
		}
		s.refreshing = nil
		s.mu.Unlock()
		close(done)
	}()

	g, err := s.fetchGrid()
	if err != nil {
		log.Printf("sat cloud refresh: %v", err)
		return
	}
	grid = g
}

func (s *SatCloudService) download() (*satCloudGrid, error) {
	ts, err := s.latestIRTime()
	if err != nil {
		return nil, err
	}
	ir, err := s.getMap(satCloudIRLayer, ts)
	if err != nil {
		return nil, fmt.Errorf("IR image: %w", err)
	}
	// Without the mask the IR image alone still shows the higher clouds.
	mask, err := s.getMap(satCloudMaskLayer, ts)
	if err != nil {
		log.Printf("sat cloud mask: %v", err)
		mask = nil
	}
	grid := &satCloudGrid{time: ts, alpha: cloudAlpha(ir, mask)}
	// The earlier image only feeds the motion estimate; without it the clouds stand still.
	if prev, err := s.alphaAt(ts.Add(-satCloudMotionGap), mask != nil); err != nil {
		log.Printf("sat cloud previous image: %v", err)
	} else {
		grid.prev = prev
	}
	return grid, nil
}

// alphaAt computes the opacity grid for an earlier time, with the mask only if
// the current image has one (both must be comparable for the motion estimate).
func (s *SatCloudService) alphaAt(ts time.Time, withMask bool) ([]uint8, error) {
	ir, err := s.getMap(satCloudIRLayer, ts)
	if err != nil {
		return nil, err
	}
	var mask image.Image
	if withMask {
		if mask, err = s.getMap(satCloudMaskLayer, ts); err != nil {
			return nil, err
		}
	}
	return cloudAlpha(ir, mask), nil
}

// latestIRTime reads the newest image time from the layer's capabilities.
func (s *SatCloudService) latestIRTime() (time.Time, error) {
	body, err := s.get(satCloudIRCaps, 1<<20)
	if err != nil {
		return time.Time{}, fmt.Errorf("capabilities: %w", err)
	}
	m := satTimeDefaultRe.FindSubmatch(body)
	if m == nil {
		return time.Time{}, errors.New("capabilities: no time dimension")
	}
	return time.Parse(time.RFC3339, string(m[1]))
}

func (s *SatCloudService) getMap(layer string, ts time.Time) (image.Image, error) {
	q := url.Values{}
	q.Set("service", "WMS")
	q.Set("version", "1.3.0")
	q.Set("request", "GetMap")
	q.Set("layers", layer)
	q.Set("styles", "")
	q.Set("crs", "EPSG:3857")
	q.Set("bbox", fmt.Sprintf("%.0f,%.0f,%.0f,%.0f", satMinX, satMaxY-satH*satPixel, satMinX+satW*satPixel, satMaxY))
	q.Set("width", fmt.Sprint(satW))
	q.Set("height", fmt.Sprint(satH))
	q.Set("format", "image/png")
	q.Set("transparent", "true")
	q.Set("time", ts.UTC().Format(time.RFC3339))
	body, err := s.get(satCloudWMS+"?"+q.Encode(), 16<<20)
	if err != nil {
		return nil, err
	}
	img, err := png.Decode(bytes.NewReader(body))
	if err != nil {
		return nil, fmt.Errorf("decode %s: %w", layer, err)
	}
	if b := img.Bounds(); b.Dx() != satW || b.Dy() != satH {
		return nil, fmt.Errorf("%s: size %dx%d", layer, b.Dx(), b.Dy())
	}
	return img, nil
}

func (s *SatCloudService) get(u string, limit int64) ([]byte, error) {
	req, err := http.NewRequest(http.MethodGet, u, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", satCloudUserAgent)
	resp, err := s.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	return io.ReadAll(io.LimitReader(resp.Body, limit))
}

// cloudAlpha turns the IR image (cold = bright) and the optional cloud mask
// into an opacity grid. The mask catches low clouds and fog that are barely
// colder than the ground; the IR brightness makes thick, high clouds denser.
func cloudAlpha(ir, mask image.Image) []uint8 {
	irGrey := make([]float32, satW*satH)
	for y := 0; y < satH; y++ {
		for x := 0; x < satW; x++ {
			r, _, _, a := ir.At(x, y).RGBA()
			if a == 0 {
				continue
			}
			irGrey[y*satW+x] = float32(r>>8) / 255
		}
	}

	var soft []float32
	if mask != nil {
		cloudy := make([]float32, satW*satH)
		for y := 0; y < satH; y++ {
			for x := 0; x < satW; x++ {
				r, g, b, a := mask.At(x, y).RGBA()
				if a>>8 > 128 && r>>8 > 200 && g>>8 > 200 && b>>8 > 200 {
					cloudy[y*satW+x] = 1
				}
			}
		}
		// The mask has 3–6-km pixels: blur it twice (≈ Gauss) so edges do not look blocky.
		soft = boxBlur(boxBlur(cloudy, satW, satH, 3), satW, satH, 3)
	}

	// Grey levels (0–1): clear ground mostly 0.13–0.29, cloud tops 0.2–0.6.
	out := make([]uint8, satW*satH)
	for i, g := range irGrey {
		dense := smoothstep(0.2, 0.55, g)
		high := smoothstep(0.35, 0.55, g) // cold enough to be cloud even without the mask
		var a float32
		if soft != nil {
			a = soft[i]*(0.4+0.6*dense) + (1-soft[i])*high
		} else {
			a = high
		}
		out[i] = uint8(math.Round(float64(clamp01(a) * 0.88 * 255)))
	}
	return out
}

func boxBlur(src []float32, w, h, r int) []float32 {
	tmp := make([]float32, len(src))
	out := make([]float32, len(src))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			var sum float32
			n := 0
			for k := x - r; k <= x+r; k++ {
				if k >= 0 && k < w {
					sum += src[y*w+k]
					n++
				}
			}
			tmp[y*w+x] = sum / float32(n)
		}
	}
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			var sum float32
			n := 0
			for k := y - r; k <= y+r; k++ {
				if k >= 0 && k < h {
					sum += tmp[k*w+x]
					n++
				}
			}
			out[y*w+x] = sum / float32(n)
		}
	}
	return out
}

func smoothstep(lo, hi, v float32) float32 {
	t := clamp01((v - lo) / (hi - lo))
	return t * t * (3 - 2*t)
}

func clamp01(v float32) float32 {
	if v < 0 {
		return 0
	}
	if v > 1 {
		return 1
	}
	return v
}

// satCloudPalette is white in satAlphaSteps opacities (index 0 transparent).
// Colour stays white throughout so MapLibre's smoothing adds no dark fringes.
var satCloudPalette = func() color.Palette {
	p := make(color.Palette, satAlphaSteps)
	for i := range p {
		p[i] = color.NRGBA{0xff, 0xff, 0xff, uint8(i * 255 / (satAlphaSteps - 1))}
	}
	return p
}()

// cropCloudGrid cuts the image around lat/lon. With a known drift the crop
// reaches further upwind, so the image still covers the map after it has been
// shifted for lead (time from the satellite image to the last radar frame).
func cropCloudGrid(grid *satCloudGrid, lat, lon float64, lead time.Duration, steer *CloudSteering) SatCloudMapResult {
	mx, my := lonLatToMercator(lon, lat)
	halfM := satCropHalfKm * 1000 / math.Cos(lat*math.Pi/180)
	x0 := int(math.Floor((mx - halfM - satMinX) / satPixel))
	x1 := int(math.Ceil((mx + halfM - satMinX) / satPixel))
	y0 := int(math.Floor((satMaxY - (my + halfM)) / satPixel))
	y1 := int(math.Ceil((satMaxY - (my - halfM)) / satPixel))

	vx, vy, ok := cloudMotionPx(grid, int((mx-satMinX)/satPixel), int((satMaxY-my)/satPixel))
	// The tracking stalls on low stratus (hardly warmer than the ground) and can
	// lock onto the wrong structure; then the model wind moves the clouds.
	if steer != nil && steer.SpeedKmh > 0 {
		sx, sy := steeringPx(*steer, lat)
		if !ok || !motionAgrees(vx, vy, sx, sy) {
			vx, vy, ok = sx, sy, true
		}
	}

	var motion *SatCloudMotion
	if ok {
		ext := func(v float64) int {
			return min(int(math.Ceil(math.Abs(v)*lead.Minutes())), satMaxExtendPx)
		}
		if vx > 0 {
			x0 -= ext(vx)
		} else {
			x1 += ext(vx)
		}
		if vy > 0 { // moving south: extend north
			y0 -= ext(vy)
		} else {
			y1 += ext(vy)
		}
		// px/min → degrees/hour (Mercator is conformal: scale 1/cos(lat) in both axes).
		degPerPx := satPixel / mercatorR * 180 / math.Pi
		motion = &SatCloudMotion{
			LonPerHour: round5(vx * 60 * degPerPx),
			LatPerHour: round5(-vy * 60 * degPerPx * math.Cos(lat*math.Pi/180)),
		}
	}
	x0, y0 = max(x0, 0), max(y0, 0)
	x1, y1 = min(x1, satW), min(y1, satH)
	if x1-x0 < 2 || y1-y0 < 2 {
		return SatCloudMapResult{Available: false, Message: nowcastOutsideMessage}
	}

	img := image.NewPaletted(image.Rect(0, 0, x1-x0, y1-y0), satCloudPalette)
	for y := y0; y < y1; y++ {
		for x := x0; x < x1; x++ {
			a := int(grid.alpha[y*satW+x])
			img.SetColorIndex(x-x0, y-y0, uint8((a*(satAlphaSteps-1)+127)/255))
		}
	}
	pngBytes, err := encodePNG(img)
	if err != nil {
		return SatCloudMapResult{Available: false, Message: "Satellitenbild nicht verfügbar"}
	}

	west, north := mercatorToLonLat(satMinX+float64(x0)*satPixel, satMaxY-float64(y0)*satPixel)
	east, south := mercatorToLonLat(satMinX+float64(x1)*satPixel, satMaxY-float64(y1)*satPixel)
	ts := grid.time.UTC()
	return SatCloudMapResult{
		Available: true,
		Source:    "EUMETSAT MTG",
		Time:      &ts,
		Coordinates: []NowcastMapCorner{
			{round5(west), round5(north)},
			{round5(east), round5(north)},
			{round5(east), round5(south)},
			{round5(west), round5(south)},
		},
		PNGBase64: base64.StdEncoding.EncodeToString(pngBytes),
		Motion:    motion,
	}
}

// steeringPx converts the model wind to grid pixels per minute (x east, y south).
// The Mercator grid stretches ground distances by 1/cos(lat) in both axes.
func steeringPx(s CloudSteering, lat float64) (vx, vy float64) {
	pxPerMin := s.SpeedKmh * 1000 / 60 / satPixel / math.Cos(lat*math.Pi/180)
	h := s.HeadingDeg * math.Pi / 180
	return pxPerMin * math.Sin(h), -pxPerMin * math.Cos(h)
}

// motionAgrees reports whether the satellite drift (vx, vy) fits the model
// wind (sx, sy) in direction and speed.
func motionAgrees(vx, vy, sx, sy float64) bool {
	sat, model := math.Hypot(vx, vy), math.Hypot(sx, sy)
	if sat == 0 || model == 0 {
		return false
	}
	if ratio := sat / model; ratio < 1/satMotionMaxRatio || ratio > satMotionMaxRatio {
		return false
	}
	return (vx*sx+vy*sy)/(sat*model) >= math.Cos(satMotionMaxAngle*math.Pi/180)
}

// cloudMotionPx estimates the cloud drift around grid pixel (cx, cy) in pixels
// per minute (x east, y south) by matching the earlier image against the current one.
func cloudMotionPx(grid *satCloudGrid, cx, cy int) (vx, vy float64, ok bool) {
	if grid.prev == nil {
		return 0, 0, false
	}
	const f = satMotionFactor
	cw, ch := satW/f, satH/f
	cur := downsample(grid.alpha, f)
	prev := downsample(grid.prev, f)
	ccx, ccy := cx/f, cy/f

	if std := windowStd(cur, cw, ch, ccx, ccy, satMotionHalf); std < satMotionMinStd {
		return 0, 0, false // clear sky or uniform overcast: nothing to follow
	}
	bx, by, score := bestShift(cur, prev, cw, ch, ccx, ccy, satMotionHalf, 0, 0, satMotionSearch)
	if score < satMotionMinScore {
		return 0, 0, false
	}

	// Refine at full resolution around the coarse match, then sub-pixel by a parabola fit.
	full := func(v []uint8) []float32 {
		out := make([]float32, len(v))
		for i, a := range v {
			out[i] = float32(a)
		}
		return out
	}
	curF, prevF := full(grid.alpha), full(grid.prev)
	half := satMotionHalf * f
	fx, fy, _ := bestShift(curF, prevF, satW, satH, cx, cy, half, bx*f, by*f, satMotionRefine)
	at := func(dx, dy int) float64 { return float64(ncc(curF, prevF, satW, satH, cx, cy, half, dx, dy)) }
	sub := func(lo, mid, hi float64) float64 {
		d := lo - 2*mid + hi
		if d >= 0 {
			return 0
		}
		return math.Max(-0.5, math.Min(0.5, 0.5*(lo-hi)/d))
	}
	c := at(fx, fy)
	sx := float64(fx) + sub(at(fx-1, fy), c, at(fx+1, fy))
	sy := float64(fy) + sub(at(fx, fy-1), c, at(fx, fy+1))
	gap := satCloudMotionGap.Minutes()
	return sx / gap, sy / gap, true
}

// downsample averages f×f blocks.
func downsample(src []uint8, f int) []float32 {
	w, h := satW/f, satH/f
	out := make([]float32, w*h)
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			var sum int
			for yy := y * f; yy < (y+1)*f; yy++ {
				for xx := x * f; xx < (x+1)*f; xx++ {
					sum += int(src[yy*satW+xx])
				}
			}
			out[y*w+x] = float32(sum) / float32(f*f)
		}
	}
	return out
}

func windowStd(v []float32, w, h, cx, cy, half int) float64 {
	var sum, sq float64
	n := 0
	for y := max(cy-half, 0); y <= min(cy+half, h-1); y++ {
		for x := max(cx-half, 0); x <= min(cx+half, w-1); x++ {
			a := float64(v[y*w+x])
			sum += a
			sq += a * a
			n++
		}
	}
	if n == 0 {
		return 0
	}
	mean := sum / float64(n)
	return math.Sqrt(math.Max(0, sq/float64(n)-mean*mean))
}

// bestShift searches the shift (dx, dy) around (ox, oy) that maximises ncc.
func bestShift(cur, prev []float32, w, h, cx, cy, half, ox, oy, search int) (bx, by int, best float32) {
	best = -2
	for dy := oy - search; dy <= oy+search; dy++ {
		for dx := ox - search; dx <= ox+search; dx++ {
			if s := ncc(cur, prev, w, h, cx, cy, half, dx, dy); s > best {
				bx, by, best = dx, dy, s
			}
		}
	}
	return bx, by, best
}

// ncc is the normalised cross-correlation between the current window around
// (cx, cy) and the earlier image shifted back by (dx, dy): a cloud that moved
// by (dx, dy) lines up with itself.
func ncc(cur, prev []float32, w, h, cx, cy, half, dx, dy int) float32 {
	var sa, sb, saa, sbb, sab float64
	n := 0
	for y := max(cy-half, 0, dy); y <= min(cy+half, h-1, h-1+dy); y++ {
		for x := max(cx-half, 0, dx); x <= min(cx+half, w-1, w-1+dx); x++ {
			a := float64(cur[y*w+x])
			b := float64(prev[(y-dy)*w+x-dx])
			sa += a
			sb += b
			saa += a * a
			sbb += b * b
			sab += a * b
			n++
		}
	}
	if n < 16 {
		return -1
	}
	fn := float64(n)
	cov := sab - sa*sb/fn
	va := saa - sa*sa/fn
	vb := sbb - sb*sb/fn
	if va <= 0 || vb <= 0 {
		return 0
	}
	return float32(cov / math.Sqrt(va*vb))
}

const mercatorR = 6378137.0

func lonLatToMercator(lon, lat float64) (x, y float64) {
	x = lon * math.Pi / 180 * mercatorR
	y = math.Log(math.Tan(math.Pi/4+lat*math.Pi/360)) * mercatorR
	return x, y
}

func mercatorToLonLat(x, y float64) (lon, lat float64) {
	lon = x / mercatorR * 180 / math.Pi
	lat = (2*math.Atan(math.Exp(y/mercatorR)) - math.Pi/2) * 180 / math.Pi
	return lon, lat
}
