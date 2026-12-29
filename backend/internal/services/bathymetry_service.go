package services

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"fulmio/backend/internal/bathymetrydata"
	"fulmio/backend/internal/coastal"
)

const maxHTTPBodyBytes = 1 << 20 // 1 MiB

// BathymetryResult is returned by GET /api/bathymetry.
type BathymetryResult struct {
	Available bool `json:"available"`
	// Code says why there is no depth, "land" or "unknown". The app has the sentence, Message stays for older ones.
	Code       string  `json:"code,omitempty"`
	Message    string  `json:"message,omitempty"`
	DepthM     float64 `json:"depth_m,omitempty"`
	DepthAvgM  float64 `json:"depth_avg_m,omitempty"`
	Source     string  `json:"source,omitempty"`
	Confidence string  `json:"confidence,omitempty"`
	Label      string  `json:"label,omitempty"`
	WaterName  string  `json:"water_name,omitempty"`
}

type lakeEntry struct {
	Name      string      `json:"name"`
	DepthMaxM float64     `json:"depth_max_m"`
	DepthAvgM float64     `json:"depth_avg_m"`
	Polygon   [][]float64 `json:"polygon"`
}

type lakesFile struct {
	Lakes []lakeEntry `json:"lakes"`
}

type cacheEntry struct {
	result    BathymetryResult
	expiresAt time.Time
}

// BathymetryService resolves water depth at coordinates.
type BathymetryService struct {
	lakes      []lakeEntry
	httpClient *http.Client
	cache      map[string]cacheEntry
	mu         sync.RWMutex
}

const (
	etopoIdentifyURL = "https://gis.ngdc.noaa.gov/arcgis/rest/services/etopo1/MapServer/identify"
	cacheTTL         = 24 * time.Hour
)

// NewBathymetryService loads embedded lake polygons and prepares HTTP client.
func NewBathymetryService() *BathymetryService {
	s := &BathymetryService{
		httpClient: &http.Client{Timeout: 12 * time.Second},
		cache:      make(map[string]cacheEntry),
	}
	s.loadLakes()
	return s
}

func (s *BathymetryService) loadLakes() {
	raw := bathymetrydata.LakesEuropeJSON
	if len(raw) == 0 {
		candidates := []string{
			filepath.Join("data", "bathymetry", "lakes_europe.json"),
			filepath.Join("..", "data", "bathymetry", "lakes_europe.json"),
			filepath.Join("backend", "data", "bathymetry", "lakes_europe.json"),
		}
		if exec, err := os.Executable(); err == nil {
			candidates = append(candidates, filepath.Join(filepath.Dir(exec), "data", "bathymetry", "lakes_europe.json"))
		}
		for _, p := range candidates {
			if b, err := os.ReadFile(p); err == nil {
				raw = b
				break
			}
		}
	}
	if len(raw) == 0 {
		return
	}
	var lf lakesFile
	if err := json.Unmarshal(raw, &lf); err != nil {
		return
	}
	s.lakes = lf.Lakes
}

func cacheKey(lat, lon float64) string {
	return fmt.Sprintf("%.3f,%.3f", lat, lon)
}

func (s *BathymetryService) getCached(lat, lon float64) (BathymetryResult, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	e, ok := s.cache[cacheKey(lat, lon)]
	if !ok || time.Now().After(e.expiresAt) {
		return BathymetryResult{}, false
	}
	return e.result, true
}

// bathymetryCacheMax bounds the cache: the route is public, and every new
// coordinate (rounded to about 100 m) added an entry that was never removed.
const bathymetryCacheMax = 5000

func (s *BathymetryService) setCache(lat, lon float64, r BathymetryResult) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now()
	if len(s.cache) >= bathymetryCacheMax {
		for k, e := range s.cache {
			if now.After(e.expiresAt) {
				delete(s.cache, k)
			}
		}
		if len(s.cache) >= bathymetryCacheMax {
			s.cache = make(map[string]cacheEntry)
		}
	}
	s.cache[cacheKey(lat, lon)] = cacheEntry{result: r, expiresAt: now.Add(cacheTTL)}
}

// GetDepth returns bathymetry for lat/lon.
func (s *BathymetryService) GetDepth(ctx context.Context, lat, lon float64) BathymetryResult {
	if ctx.Err() != nil {
		return BathymetryResult{Available: false, Code: "unknown", Message: "Anfrage abgebrochen"}
	}

	if r, ok := s.getCached(lat, lon); ok {
		return r
	}

	if lake, ok := s.matchLake(lat, lon); ok {
		r := BathymetryResult{
			Available:  true,
			DepthM:     lake.DepthMaxM,
			DepthAvgM:  lake.DepthAvgM,
			Source:     "hydrolakes",
			Confidence: "low",
			Label:      fmt.Sprintf("Max. See-Tiefe (Datenbank): ca. %.0f m", lake.DepthMaxM),
			WaterName:  lake.Name,
		}
		s.setCache(lat, lon, r)
		return r
	}

	if elev, err := s.queryETOPO1(ctx, lat, lon); err == nil {
		if elev < -0.5 {
			depth := -elev
			r := BathymetryResult{
				Available:  true,
				DepthM:     depth,
				Source:     "etopo1",
				Confidence: "medium",
				Label:      fmt.Sprintf("Modellierte Wassertiefe: ca. %.0f m", depth),
			}
			s.setCache(lat, lon, r)
			return r
		}
		if elev > 5 {
			if coastal.IsRegion(lat, lon) {
				if depth, ok := s.probeFjordDepth(ctx, lat, lon); ok {
					r := BathymetryResult{
						Available:  true,
						DepthM:     depth,
						Source:     "etopo1",
						Confidence: "low",
						Label:      fmt.Sprintf("Fjord (Modell, ca. %.0f m – grobe Näherung)", depth),
					}
					s.setCache(lat, lon, r)
					return r
				}
			}
			r := BathymetryResult{Available: false, Code: "land", Message: "Kein Gewässer an dieser Position (Land)"}
			s.setCache(lat, lon, r)
			return r
		}
	}

	if d, name, ok := s.queryOverpassDepth(ctx, lat, lon); ok {
		r := BathymetryResult{
			Available:  true,
			DepthM:     d,
			Source:     "overpass",
			Confidence: "medium",
			Label:      fmt.Sprintf("OSM-Tiefe: ca. %.0f m", d),
			WaterName:  name,
		}
		s.setCache(lat, lon, r)
		return r
	}

	r := BathymetryResult{Available: false, Code: "unknown", Message: "Keine Tiefendaten für diese Position"}
	s.setCache(lat, lon, r)
	return r
}

// probeFjordDepth samples ETOPO1 around land pins inside fjords (narrow bays often read as land).
func (s *BathymetryService) probeFjordDepth(ctx context.Context, lat, lon float64) (float64, bool) {
	steps := []float64{0.02, 0.06, 0.12, 0.22}
	best := 0.0
	for _, d := range steps {
		for _, o := range [][2]float64{{d, 0}, {-d, 0}, {0, d}, {0, -d}, {d, d}, {d, -d}, {-d, d}, {-d, -d}} {
			elev, err := s.queryETOPO1(ctx, lat+o[0], lon+o[1])
			if err != nil || elev >= -0.5 {
				continue
			}
			depth := -elev
			if depth > best {
				best = depth
			}
		}
	}
	return best, best > 0
}

func (s *BathymetryService) matchLake(lat, lon float64) (lakeEntry, bool) {
	for _, lake := range s.lakes {
		if pointInPolygon(lon, lat, lake.Polygon) {
			return lake, true
		}
	}
	return lakeEntry{}, false
}

func pointInPolygon(x, y float64, poly [][]float64) bool {
	if len(poly) < 3 {
		return false
	}
	inside := false
	j := len(poly) - 1
	for i := 0; i < len(poly); i++ {
		xi, yi := poly[i][0], poly[i][1]
		xj, yj := poly[j][0], poly[j][1]
		if ((yi > y) != (yj > y)) && (x < (xj-xi)*(y-yi)/(yj-yi+1e-12)+xi) {
			inside = !inside
		}
		j = i
	}
	return inside
}

func (s *BathymetryService) queryETOPO1(ctx context.Context, lat, lon float64) (float64, error) {
	pad := 0.15
	mapExtent := fmt.Sprintf("%f,%f,%f,%f", lon-pad, lat-pad, lon+pad, lat+pad)
	q := url.Values{
		"geometry":     {fmt.Sprintf("%f,%f", lon, lat)},
		"geometryType": {"esriGeometryPoint"},
		"mapExtent":    {mapExtent},
		"imageDisplay": {"101,101,96"},
		"sr":           {"4326"},
		"f":            {"json"},
		"layers":       {"all:1"},
		"tolerance":    {"5"},
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, etopoIdentifyURL+"?"+q.Encode(), nil)
	if err != nil {
		return 0, err
	}

	resp, err := s.httpClient.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return 0, fmt.Errorf("etopo1: unexpected status %s", resp.Status)
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, maxHTTPBodyBytes))
	if err != nil {
		return 0, err
	}

	var parsed struct {
		Results []struct {
			LayerName  string            `json:"layerName"`
			Attributes map[string]string `json:"attributes"`
		} `json:"results"`
	}
	if err := json.Unmarshal(body, &parsed); err != nil {
		return 0, err
	}
	for _, res := range parsed.Results {
		if res.LayerName != "dem" {
			continue
		}
		for k, v := range res.Attributes {
			if strings.Contains(k, "Pixel Value") {
				return strconv.ParseFloat(v, 64)
			}
		}
	}
	return 0, errors.New("no elevation in ETOPO1 response")
}

func (s *BathymetryService) queryOverpassDepth(ctx context.Context, lat, lon float64) (float64, string, bool) {
	query := fmt.Sprintf(
		`[out:json][timeout:12];(way["depth"](around:1500,%f,%f);relation["depth"](around:1500,%f,%f););out tags 5;`,
		lat, lon, lat, lon,
	)

	req, err := http.NewRequestWithContext(
		ctx,
		http.MethodPost,
		"https://overpass-api.de/api/interpreter",
		strings.NewReader("data="+url.QueryEscape(query)),
	)
	if err != nil {
		return 0, "", false
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")

	resp, err := s.httpClient.Do(req)
	if err != nil {
		return 0, "", false
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return 0, "", false
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, maxHTTPBodyBytes))
	if err != nil {
		return 0, "", false
	}

	var result struct {
		Elements []struct {
			Tags map[string]string `json:"tags"`
		} `json:"elements"`
	}
	if err := json.Unmarshal(body, &result); err != nil {
		return 0, "", false
	}

	bestDepth := 0.0
	name := ""
	for _, el := range result.Elements {
		dStr, ok := el.Tags["depth"]
		if !ok {
			continue
		}
		dStr = strings.TrimSuffix(strings.TrimSpace(dStr), "m")
		d, err := strconv.ParseFloat(dStr, 64)
		if err != nil || d <= 0 {
			continue
		}
		if d > bestDepth {
			bestDepth = d
			name = el.Tags["name"]
		}
	}
	if bestDepth > 0 {
		return bestDepth, name, true
	}
	return 0, "", false
}
