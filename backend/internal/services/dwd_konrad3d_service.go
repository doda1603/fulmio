package services

import (
	"context"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"fulmio/backend/internal/safe"
)

const (
	dwdKonradDirectoryURL  = "https://opendata.dwd.de/weather/radar/konrad3d/"
	dwdKonradRefreshEvery  = 5 * time.Minute
	dwdKonradStaleAfter    = 6 * time.Minute
	dwdKonradRetryAfter    = 30 * time.Second // min. gap between on-demand refresh attempts
	konradMaxCellDistance  = 100.0            // km — cells farther away are dropped
	konradOverheadDistance = 3.0              // km — closer than this counts as "overhead"
	konradMaxCellsReturned = 5
	konradSentinel         = -1e9 // DWD "missing value" marker
	konradMinTrackKm       = 1.0  // shorter tracks give no reliable heading
)

var konradFilenameRe = regexp.MustCompile(`KONRAD3D_(\d{8}T\d{6})\.xml`)

// KonradForecast is one extrapolated centroid position of a cell.
type KonradForecast struct {
	Time time.Time
	Lat  float64
	Lon  float64
}

// KonradCell is one convective cell detected by DWD KONRAD3D.
type KonradCell struct {
	ID             string           `json:"id"`
	Lat            float64          `json:"lat"`
	Lon            float64          `json:"lon"`
	Polygon        [][]float64      `json:"-"` // [lon, lat] pairs
	SpeedKmh       float64          `json:"speedKmh"`
	Detections     int              `json:"detections"`
	Forecasts      []KonradForecast `json:"-"`
	Hail           bool             `json:"hail"`
	Gust           bool             `json:"gust"`
	HeavyRain      bool             `json:"heavyRain"`
	HeavyRainMm    float64          `json:"heavyRainMm"`
	SeverityPoints float64          `json:"severityPoints"`
	MaxGustKmh     float64          `json:"maxGustKmh"`
	LightningRate  float64          `json:"lightningRate"` // strokes per 5 min
	Mesocyclone    bool             `json:"mesocyclone"`
	// HeadingDeg is the direction of travel (0 = north, clockwise), nil without a usable track.
	HeadingDeg *float64 `json:"headingDeg,omitempty"`
}

// KonradCellAssessment describes a cell relative to a query point.
type KonradCellAssessment struct {
	KonradCell
	DistanceKm        float64   `json:"distanceKm"`
	Overhead          bool      `json:"overhead"`
	Approaching       bool      `json:"approaching"`
	EtaMinutes        int       `json:"etaMinutes,omitempty"`
	ClosestApproachKm float64   `json:"closestApproachKm"`
	ClosestAt         time.Time `json:"-"`
}

// KonradCellsResult is the point-JSON returned to devices.
type KonradCellsResult struct {
	Available bool                   `json:"available"`
	Message   string                 `json:"message,omitempty"`
	Source    string                 `json:"source,omitempty"`
	IssuedAt  *time.Time             `json:"issuedAt,omitempty"`
	Cells     []KonradCellAssessment `json:"cells,omitempty"`
}

// DWDKonrad3DService polls the DWD KONRAD3D cell XML and serves point queries.
type DWDKonrad3DService struct {
	client *http.Client

	mu          sync.RWMutex
	cells       []KonradCell
	hasData     bool // true after at least one successful parse (even with 0 cells)
	issuedAt    time.Time
	fetchedAt   time.Time
	lastAttempt time.Time
	loadedStamp string
}

// NewDWDKonrad3DService creates the service (no fetch until Start/GetCellsForPoint).
func NewDWDKonrad3DService() *DWDKonrad3DService {
	return &DWDKonrad3DService{
		client: &http.Client{Timeout: 60 * time.Second},
	}
}

// Start refreshes immediately and then every 5 minutes.
func (s *DWDKonrad3DService) Start(ctx context.Context) {
	go func() {
		if err := safe.Do("dwd konrad3d refresh", s.refresh); err != nil {
			log.Printf("dwd konrad3d initial refresh: %v", err)
		}
		ticker := time.NewTicker(dwdKonradRefreshEvery)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if err := safe.Do("dwd konrad3d refresh", s.refresh); err != nil {
					log.Printf("dwd konrad3d refresh: %v", err)
				}
			}
		}
	}()
}

// GetCellsForPoint returns convective cells near lat/lon, sorted by relevance.
// An empty cells list is a valid state: it means no convection over Germany.
func (s *DWDKonrad3DService) GetCellsForPoint(lat, lon float64) KonradCellsResult {
	if err := s.ensureFresh(); err != nil {
		s.mu.RLock()
		empty := !s.hasData
		s.mu.RUnlock()
		if empty {
			return KonradCellsResult{Available: false, Message: "Zelldaten momentan nicht verfügbar"}
		}
	}

	s.mu.RLock()
	cells := s.cells
	issued := s.issuedAt
	hasData := s.hasData
	s.mu.RUnlock()

	if !hasData {
		return KonradCellsResult{Available: false, Message: "Zelldaten momentan nicht verfügbar"}
	}

	assessed := assessKonradCells(cells, lat, lon, time.Now())
	issuedCopy := issued.UTC()
	return KonradCellsResult{
		Available: true,
		Source:    "DWD KONRAD3D",
		IssuedAt:  &issuedCopy,
		Cells:     assessed,
	}
}

func (s *DWDKonrad3DService) ensureFresh() error {
	s.mu.Lock()
	stale := !s.hasData || time.Since(s.fetchedAt) > dwdKonradStaleAfter
	if !stale || time.Since(s.lastAttempt) < dwdKonradRetryAfter {
		s.mu.Unlock()
		return nil
	}
	s.lastAttempt = time.Now()
	s.mu.Unlock()
	return s.refresh()
}

func (s *DWDKonrad3DService) refresh() error {
	url, stamp, err := s.resolveNewestFileURL()
	if err != nil {
		return err
	}

	s.mu.RLock()
	unchanged := stamp == s.loadedStamp && s.hasData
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
		return fmt.Errorf("DWD KONRAD3D download %s: HTTP %d", url, resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err != nil {
		return err
	}

	issued, cells, err := parseKonradXML(body)
	if err != nil {
		return err
	}

	s.mu.Lock()
	s.cells = cells
	s.hasData = true
	s.issuedAt = issued
	s.fetchedAt = time.Now()
	s.loadedStamp = stamp
	s.mu.Unlock()

	log.Printf("dwd konrad3d loaded %d cells issued=%s", len(cells), issued.UTC().Format(time.RFC3339))
	return nil
}

func (s *DWDKonrad3DService) resolveNewestFileURL() (string, string, error) {
	resp, err := s.client.Get(dwdKonradDirectoryURL)
	if err != nil {
		return "", "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", "", fmt.Errorf("DWD KONRAD3D directory: HTTP %d", resp.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return "", "", err
	}
	matches := konradFilenameRe.FindAllStringSubmatch(string(raw), -1)
	if len(matches) == 0 {
		return "", "", errors.New("no KONRAD3D files in DWD directory")
	}
	newest := matches[0]
	for _, m := range matches[1:] {
		if m[1] > newest[1] {
			newest = m
		}
	}
	return dwdKonradDirectoryURL + newest[0], newest[1], nil
}

// --- XML parsing ---

type konradXMLDoc struct {
	XMLName xml.Name `xml:"konrad3d"`
	Cells   struct {
		ReferenceTime string          `xml:"reference_time,attr"`
		Features      []konradFeature `xml:"feature"`
	} `xml:"cells"`
}

type konradLatLon struct {
	Lat float64 `xml:"latitude"`
	Lon float64 `xml:"longitude"`
}

type konradFeature struct {
	Identifier string `xml:"identifier,attr"`
	Geometry   struct {
		Centroid struct {
			Coord konradLatLon `xml:"geodetic_coordinate"`
		} `xml:"centroid_3d"`
		Polygons struct {
			Geo struct {
				Polygons []struct {
					Lats string `xml:"latitudes"`
					Lons string `xml:"longitudes"`
				} `xml:"polygon"`
			} `xml:"geodetic_coordinates"`
		} `xml:"polygons_projected"`
	} `xml:"geometry"`
	Intensity struct {
		Severity    float64 `xml:"severity"`
		HailFlag    int     `xml:"hail_flag"`
		HeavyRain   int     `xml:"heavy_rain_flag"`
		GustFlag    int     `xml:"gust_flag"`
		MaxGustKmh  float64 `xml:"maximum_estimated_wind_gust"`
		HeavyRainMm float64 `xml:"heavy_rain_potential"`
	} `xml:"intensity"`
	Lightning struct {
		Rate float64 `xml:"lightning_rate"`
	} `xml:"lightning"`
	Mesocyclone struct {
		SeverityIndex float64 `xml:"mesocyclone_severity_index"`
		Assigned      int     `xml:"number_assigned_mesocyclones"`
	} `xml:"mesocyclone"`
	Tracking struct {
		SpeedKmh   float64 `xml:"cell_speed"`
		Detections int     `xml:"number_detections"`
	} `xml:"tracking"`
	// Live DWD files nest centroids under <forecast><centroid_forecasts>.
	Forecast struct {
		Centroids konradXMLForecasts `xml:"centroid_forecasts"`
	} `xml:"forecast"`
	// Flattened layout (docs / older fixtures): <feature><centroid_forecasts>.
	CentroidsFlat konradXMLForecasts `xml:"centroid_forecasts"`
}

type konradXMLForecast struct {
	Time  string       `xml:"forecast_time,attr"`
	Coord konradLatLon `xml:"geodetic_coordinate"`
}

type konradXMLForecasts struct {
	List []konradXMLForecast `xml:"centroid_forecast"`
}

func parseKonradXML(body []byte) (time.Time, []KonradCell, error) {
	var doc konradXMLDoc
	if err := xml.Unmarshal(body, &doc); err != nil {
		return time.Time{}, nil, fmt.Errorf("parse KONRAD3D XML: %w", err)
	}

	issued, _ := time.Parse(time.RFC3339, doc.Cells.ReferenceTime)
	if issued.IsZero() {
		issued = time.Now()
	}

	cells := make([]KonradCell, 0, len(doc.Cells.Features))
	for _, f := range doc.Cells.Features {
		c := KonradCell{
			ID:             f.Identifier,
			Lat:            f.Geometry.Centroid.Coord.Lat,
			Lon:            f.Geometry.Centroid.Coord.Lon,
			SpeedKmh:       konradClean(f.Tracking.SpeedKmh),
			Detections:     f.Tracking.Detections,
			Hail:           f.Intensity.HailFlag > 0,
			Gust:           f.Intensity.GustFlag > 0,
			HeavyRain:      f.Intensity.HeavyRain > 0,
			HeavyRainMm:    konradClean(f.Intensity.HeavyRainMm),
			SeverityPoints: konradClean(f.Intensity.Severity),
			MaxGustKmh:     konradClean(f.Intensity.MaxGustKmh),
			LightningRate:  konradClean(f.Lightning.Rate),
			Mesocyclone:    f.Mesocyclone.SeverityIndex > 0 || f.Mesocyclone.Assigned > 0,
		}
		if c.ID == "" {
			c.ID = fmt.Sprintf("%s-%.3f-%.3f", issued.Format("150405"), c.Lat, c.Lon)
		}
		if polys := f.Geometry.Polygons.Geo.Polygons; len(polys) > 0 {
			c.Polygon = zipLonLat(polys[0].Lons, polys[0].Lats)
		}
		for _, fc := range f.forecastList() {
			t, err := time.Parse(time.RFC3339, fc.Time)
			if err != nil {
				continue
			}
			c.Forecasts = append(c.Forecasts, KonradForecast{
				Time: t,
				Lat:  fc.Coord.Lat,
				Lon:  fc.Coord.Lon,
			})
		}
		if c.Lat == 0 && c.Lon == 0 {
			continue
		}
		c.HeadingDeg = konradHeading(c)
		cells = append(cells, c)
	}
	return issued, cells, nil
}

func (f konradFeature) forecastList() []konradXMLForecast {
	if len(f.Forecast.Centroids.List) > 0 {
		return f.Forecast.Centroids.List
	}
	return f.CentroidsFlat.List
}

// konradClean maps DWD missing-value sentinels to 0.
func konradClean(v float64) float64 {
	if v <= konradSentinel || math.IsNaN(v) || math.IsInf(v, 0) {
		return 0
	}
	return v
}

// zipLonLat pairs space-separated longitude/latitude lists into [lon, lat] points.
func zipLonLat(lons, lats string) [][]float64 {
	lonParts := strings.Fields(lons)
	latParts := strings.Fields(lats)
	if len(lonParts) == 0 || len(lonParts) != len(latParts) {
		return nil
	}
	out := make([][]float64, 0, len(lonParts))
	for i := range lonParts {
		lon, err1 := strconv.ParseFloat(lonParts[i], 64)
		lat, err2 := strconv.ParseFloat(latParts[i], 64)
		if err1 != nil || err2 != nil {
			return nil
		}
		out = append(out, []float64{lon, lat})
	}
	return out
}

// --- Point assessment ---

func assessKonradCells(cells []KonradCell, lat, lon float64, now time.Time) []KonradCellAssessment {
	nowUTC := now.UTC()
	out := make([]KonradCellAssessment, 0, len(cells))
	for _, c := range cells {
		dist := haversineKm(lat, lon, c.Lat, c.Lon)
		if dist > konradMaxCellDistance {
			continue
		}
		a := KonradCellAssessment{
			KonradCell: c,
			DistanceKm: math.Round(dist*10) / 10,
		}
		a.Overhead = dist <= konradOverheadDistance ||
			(len(c.Polygon) >= 3 && warningPointInPolygon(lon, lat, c.Polygon))

		closestKm, closestAt := closestApproach(c, lat, lon)
		a.ClosestApproachKm = math.Round(closestKm*10) / 10
		a.ClosestAt = closestAt
		if closestAt.After(nowUTC) && closestKm < dist-1 {
			a.Approaching = true
			a.EtaMinutes = int(math.Round(closestAt.Sub(nowUTC).Minutes()))
		}
		out = append(out, a)
	}

	sortAssessments(out)
	if len(out) > konradMaxCellsReturned {
		out = out[:konradMaxCellsReturned]
	}
	return out
}

func sortAssessments(cells []KonradCellAssessment) {
	key := func(a KonradCellAssessment) float64 {
		if a.Overhead {
			return -1
		}
		if a.Approaching {
			return float64(a.EtaMinutes)
		}
		return 1e6 + a.DistanceKm
	}
	for i := 1; i < len(cells); i++ {
		for j := i; j > 0 && key(cells[j]) < key(cells[j-1]); j-- {
			cells[j], cells[j-1] = cells[j-1], cells[j]
		}
	}
}

// closestApproach walks the cell path (current centroid + forecast positions) and
// returns the minimum distance to the query point and when it occurs.
func closestApproach(c KonradCell, lat, lon float64) (float64, time.Time) {
	refTime := time.Time{}
	if len(c.Forecasts) > 0 {
		// Path starts at the centroid one step before the first forecast.
		refTime = c.Forecasts[0].Time.Add(-5 * time.Minute)
	}
	best := haversineKm(lat, lon, c.Lat, c.Lon)
	bestAt := refTime

	prevX, prevY := toLocalKm(lat, lon, c.Lat, c.Lon)
	prevT := refTime
	for _, f := range c.Forecasts {
		fx, fy := toLocalKm(lat, lon, f.Lat, f.Lon)
		d, frac := pointSegmentKm(0, 0, prevX, prevY, fx, fy)
		if d < best {
			best = d
			span := f.Time.Sub(prevT)
			bestAt = prevT.Add(time.Duration(frac * float64(span)))
		}
		prevX, prevY = fx, fy
		prevT = f.Time
	}
	return best, bestAt
}

// konradHeading returns the direction of travel from the current centroid to the
// last forecast position in degrees (0 = north, clockwise), nil if the cell barely moves.
func konradHeading(c KonradCell) *float64 {
	if len(c.Forecasts) == 0 {
		return nil
	}
	last := c.Forecasts[len(c.Forecasts)-1]
	x, y := toLocalKm(c.Lat, c.Lon, last.Lat, last.Lon)
	if math.Hypot(x, y) < konradMinTrackKm {
		return nil
	}
	deg := math.Atan2(x, y) * 180 / math.Pi
	if deg < 0 {
		deg += 360
	}
	deg = math.Round(deg)
	return &deg
}

// toLocalKm converts lat/lon to a local equirectangular plane around (refLat, refLon).
func toLocalKm(refLat, refLon, lat, lon float64) (float64, float64) {
	const kmPerDegLat = 110.574
	kmPerDegLon := 111.320 * math.Cos(refLat*math.Pi/180)
	return (lon - refLon) * kmPerDegLon, (lat - refLat) * kmPerDegLat
}

// pointSegmentKm returns the distance from point p to segment a→b and the
// fraction along a→b where the closest point lies.
func pointSegmentKm(px, py, ax, ay, bx, by float64) (float64, float64) {
	dx, dy := bx-ax, by-ay
	l2 := dx*dx + dy*dy
	if l2 == 0 {
		return math.Hypot(px-ax, py-ay), 0
	}
	t := ((px-ax)*dx + (py-ay)*dy) / l2
	if t < 0 {
		t = 0
	} else if t > 1 {
		t = 1
	}
	cx, cy := ax+t*dx, ay+t*dy
	return math.Hypot(px-cx, py-cy), t
}

func haversineKm(lat1, lon1, lat2, lon2 float64) float64 {
	const r = 6371.0
	p1 := lat1 * math.Pi / 180
	p2 := lat2 * math.Pi / 180
	dp := (lat2 - lat1) * math.Pi / 180
	dl := (lon2 - lon1) * math.Pi / 180
	a := math.Sin(dp/2)*math.Sin(dp/2) +
		math.Cos(p1)*math.Cos(p2)*math.Sin(dl/2)*math.Sin(dl/2)
	return 2 * r * math.Atan2(math.Sqrt(a), math.Sqrt(1-a))
}
