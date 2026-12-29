package services

import (
	"encoding/json"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"strings"
	"sync"
	"time"

	"fulmio/backend/internal/i18n"
)

const dwdPollenURL = "https://opendata.dwd.de/climate_environment/health/alerts/s31fg.json"

// DWDPollenService fetches and caches the DWD Pollenflug-Gefahrenindex.
type DWDPollenService struct {
	mu          sync.RWMutex
	data        *DWDPollenResponse
	lastFetched time.Time
	cacheTTL    time.Duration
}

// NewDWDPollenService creates a new service with a 2-hour cache TTL.
func NewDWDPollenService() *DWDPollenService {
	return &DWDPollenService{
		cacheTTL: 2 * time.Hour,
	}
}

// --- JSON structures matching DWD API response ---

type DWDPollenResponse struct {
	LastUpdate string            `json:"last_update"`
	NextUpdate string            `json:"next_update"`
	Sender     string            `json:"sender"`
	Name       string            `json:"name"`
	Content    []DWDPollenRegion `json:"content"`
	Legend     map[string]string `json:"legend"`
}

type DWDPollenRegion struct {
	RegionID       int                        `json:"region_id"`
	RegionName     string                     `json:"region_name"`
	PartregionID   int                        `json:"partregion_id"`
	PartregionName string                     `json:"partregion_name"`
	Pollen         map[string]DWDPollenValues `json:"Pollen"`
}

type DWDPollenValues struct {
	Today      string `json:"today"`
	Tomorrow   string `json:"tomorrow"`
	DayAfterTo string `json:"dayafter_to"`
}

// --- Public response types ---

type DWDPollenResult struct {
	RegionID       int                          `json:"region_id"`
	RegionName     string                       `json:"region_name"`
	PartregionID   int                          `json:"partregion_id"`
	PartregionName string                       `json:"partregion_name"`
	LastUpdate     string                       `json:"last_update"`
	NextUpdate     string                       `json:"next_update"`
	Pollen         map[string]DWDPollenForecast `json:"pollen"`
}

type DWDPollenForecast struct {
	Today      string `json:"today"`
	Tomorrow   string `json:"tomorrow"`
	DayAfterTo string `json:"dayafter_to"`
	NameDE     string `json:"name_de"`
}

// DWD region centroids for nearest-match lookup (lat, lon).
type regionCentroid struct {
	RegionID     int
	PartregionID int
	Lat          float64
	Lon          float64
}

var regionCentroids = []regionCentroid{
	{10, 11, 54.65, 8.35},    // Islands and marshes
	{10, 12, 53.85, 10.10},   // Geest, Schleswig-Holstein and Hamburg
	{20, -1, 53.80, 12.40},   // Mecklenburg-Vorpommern
	{30, 31, 53.10, 8.20},    // Western Lower Saxony/Bremen
	{30, 32, 52.60, 10.10},   // Eastern Lower Saxony
	{40, 41, 51.45, 6.90},    // Rhine-Westphalian lowlands
	{40, 42, 52.00, 8.50},    // East Westphalia
	{40, 43, 51.10, 7.60},    // Low mountain ranges of NRW
	{50, -1, 52.45, 13.40},   // Brandenburg and Berlin
	{60, 61, 52.10, 11.70},   // Saxony-Anhalt lowlands
	{60, 62, 51.75, 10.80},   // Harz
	{70, 71, 51.20, 11.30},   // Thuringian lowlands
	{70, 72, 50.65, 10.80},   // Thuringian low mountain ranges
	{80, 81, 51.30, 13.00},   // Saxon lowlands
	{80, 82, 50.70, 13.00},   // Saxon low mountain ranges
	{90, 91, 51.00, 9.50},    // North Hesse and Hessian low mountain ranges
	{90, 92, 50.10, 8.65},    // Rhein-Main
	{100, 101, 49.80, 7.50},  // Rhine, Palatinate, Nahe and Moselle
	{100, 102, 50.20, 7.00},  // Low mountain region of Rhineland-Palatinate
	{100, 103, 49.35, 7.00},  // Saarland
	{110, 111, 48.50, 7.90},  // Upper Rhine and lower Neckar valley
	{110, 112, 48.60, 9.50},  // Hohenlohe/middle Neckar/Upper Swabia
	{110, 113, 48.00, 8.40},  // Low mountain ranges of Baden-Württemberg
	{120, 121, 47.90, 11.80}, // Allgäu/Upper Bavaria/Bavarian Forest
	{120, 122, 48.70, 11.50}, // Danube lowlands
	{120, 123, 49.20, 11.50}, // Bavaria north of the Danube
	{120, 124, 49.80, 10.00}, // Main Franconia
}

// German pollen type names
var pollenNameDE = map[string]string{
	"Hasel":    i18n.Mark("Hasel"),
	"Erle":     i18n.Mark("Erle"),
	"Birke":    i18n.Mark("Birke"),
	"Esche":    i18n.Mark("Esche"),
	"Graeser":  i18n.Mark("Gräser"),
	"Roggen":   i18n.Mark("Roggen"),
	"Beifuss":  i18n.Mark("Beifuß"),
	"Ambrosia": i18n.Mark("Ambrosia"),
}

// GetPollenForCoords returns DWD pollen data for the nearest region to the given coordinates.
// Returns nil if coords are clearly outside Germany or if data is unavailable.
func (s *DWDPollenService) GetPollenForCoords(lat, lon float64) (*DWDPollenResult, error) {
	if !isInGermanyApprox(lat, lon) {
		return nil, nil
	}

	data, err := s.getCachedData()
	if err != nil {
		return nil, err
	}
	if data == nil {
		return nil, fmt.Errorf("no DWD pollen data available")
	}

	// Find nearest region
	bestIdx := -1
	bestDist := math.MaxFloat64
	for i, c := range regionCentroids {
		d := haversine(lat, lon, c.Lat, c.Lon)
		if d < bestDist {
			bestDist = d
			bestIdx = i
		}
	}
	if bestIdx < 0 {
		return nil, fmt.Errorf("no matching DWD region found")
	}

	target := regionCentroids[bestIdx]

	// Find matching region in DWD data
	for _, region := range data.Content {
		if region.RegionID == target.RegionID && region.PartregionID == target.PartregionID {
			result := &DWDPollenResult{
				RegionID:       region.RegionID,
				RegionName:     region.RegionName,
				PartregionID:   region.PartregionID,
				PartregionName: region.PartregionName,
				LastUpdate:     data.LastUpdate,
				NextUpdate:     data.NextUpdate,
				Pollen:         make(map[string]DWDPollenForecast),
			}
			offset := pollenDayOffset(data.LastUpdate, time.Now())
			for key, val := range region.Pollen {
				forecast := shiftPollenForecast(val, offset)
				forecast.NameDE = pollenNameDE[key]
				result.Pollen[key] = forecast
			}
			return result, nil
		}
	}

	return nil, fmt.Errorf("DWD region %d/%d not found in data", target.RegionID, target.PartregionID)
}

// pollenDayOffset returns how many days the feed is behind the calendar. DWD
// publishes once a day around 11:00, so before that its "today" is yesterday.
func pollenDayOffset(lastUpdate string, now time.Time) int {
	loc, err := time.LoadLocation("Europe/Berlin")
	if err != nil {
		return 0
	}
	updated, err := time.ParseInLocation("2006-01-02 15:04 Uhr", strings.TrimSpace(lastUpdate), loc)
	if err != nil {
		return 0
	}
	local := now.In(loc)
	today := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, loc)
	feedDay := time.Date(updated.Year(), updated.Month(), updated.Day(), 0, 0, 0, 0, loc)
	offset := int(today.Sub(feedDay).Hours()/24 + 0.5)
	if offset < 0 {
		return 0
	}
	return offset
}

// shiftPollenForecast moves the feed's days so Today means the calendar day.
// Days the feed no longer covers stay empty.
func shiftPollenForecast(v DWDPollenValues, offset int) DWDPollenForecast {
	days := []string{v.Today, v.Tomorrow, v.DayAfterTo}
	at := func(i int) string {
		if i+offset < len(days) {
			return days[i+offset]
		}
		return ""
	}
	return DWDPollenForecast{Today: at(0), Tomorrow: at(1), DayAfterTo: at(2)}
}

// getCachedData returns the cached DWD data, fetching it if stale or missing.
func (s *DWDPollenService) getCachedData() (*DWDPollenResponse, error) {
	s.mu.RLock()
	if s.data != nil && time.Since(s.lastFetched) < s.cacheTTL {
		defer s.mu.RUnlock()
		return s.data, nil
	}
	s.mu.RUnlock()

	return s.fetchAndCache()
}

func (s *DWDPollenService) fetchAndCache() (*DWDPollenResponse, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	// Double-check after acquiring write lock
	if s.data != nil && time.Since(s.lastFetched) < s.cacheTTL {
		return s.data, nil
	}

	log.Println("[DWD Pollen] Fetching data from DWD...")
	client := &http.Client{Timeout: 15 * time.Second}
	resp, err := client.Get(dwdPollenURL)
	if err != nil {
		// Return stale data if available
		if s.data != nil {
			log.Printf("[DWD Pollen] Fetch failed, using stale cache: %v", err)
			return s.data, nil
		}
		return nil, fmt.Errorf("failed to fetch DWD pollen data: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		if s.data != nil {
			log.Printf("[DWD Pollen] HTTP %d, using stale cache", resp.StatusCode)
			return s.data, nil
		}
		return nil, fmt.Errorf("DWD returned HTTP %d", resp.StatusCode)
	}

	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, fmt.Errorf("failed to read DWD response: %w", err)
	}

	var data DWDPollenResponse
	if err := json.Unmarshal(body, &data); err != nil {
		return nil, fmt.Errorf("failed to parse DWD JSON: %w", err)
	}

	s.data = &data
	s.lastFetched = time.Now()
	log.Printf("[DWD Pollen] Cached %d regions, last_update=%s", len(data.Content), data.LastUpdate)

	return s.data, nil
}

// isInGermanyApprox does a rough bounding-box check for Germany.
func isInGermanyApprox(lat, lon float64) bool {
	return lat >= 47.2 && lat <= 55.1 && lon >= 5.8 && lon <= 15.1
}

// haversine returns the distance in km between two coordinates.
func haversine(lat1, lon1, lat2, lon2 float64) float64 {
	const R = 6371.0
	dLat := (lat2 - lat1) * math.Pi / 180
	dLon := (lon2 - lon1) * math.Pi / 180
	a := math.Sin(dLat/2)*math.Sin(dLat/2) +
		math.Cos(lat1*math.Pi/180)*math.Cos(lat2*math.Pi/180)*
			math.Sin(dLon/2)*math.Sin(dLon/2)
	return R * 2 * math.Atan2(math.Sqrt(a), math.Sqrt(1-a))
}
