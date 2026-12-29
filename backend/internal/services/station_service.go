package services

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"strconv"
	"time"
)

// Bright Sky republishes DWD station data as JSON, so the server needs neither
// BUFR parsing nor the large per-station archives of the DWD open data server.
const (
	stationCurrentURL = "https://api.brightsky.dev/current_weather"
	stationHistoryURL = "https://api.brightsky.dev/weather"
	stationUserAgent  = "Fulmio/1.0 (weather station)"

	stationMaxDistanceM = 30000 // farther stations no longer describe the place
	stationCurrentTTL   = 10 * time.Minute
	stationErrorTTL     = 2 * time.Minute
	stationMaxAge       = 2 * time.Hour // older readings are not shown as current
	stationBodyLimit    = 4 << 20
)

// StationInfo names the measuring station.
type StationInfo struct {
	ID         int     `json:"-"`
	Name       string  `json:"name"`
	DistanceKm float64 `json:"distance_km"`
	HeightM    float64 `json:"height_m"`
	Lat        float64 `json:"lat"`
	Lon        float64 `json:"lon"`
}

// StationObservation is the latest measurement near a point. Readings the
// station does not report stay nil.
type StationObservation struct {
	Available     bool         `json:"available"`
	Message       string       `json:"message,omitempty"`
	Station       *StationInfo `json:"station,omitempty"`
	ObservedAt    *time.Time   `json:"observed_at,omitempty"`
	Temperature   *float64     `json:"temperature,omitempty"`
	DewPoint      *float64     `json:"dew_point,omitempty"`
	Humidity      *float64     `json:"humidity,omitempty"`
	WindSpeed     *float64     `json:"wind_speed,omitempty"`
	WindGust      *float64     `json:"wind_gust,omitempty"`
	WindDirection *float64     `json:"wind_direction,omitempty"`
	Pressure      *float64     `json:"pressure,omitempty"`
	Precip60      *float64     `json:"precipitation_60,omitempty"`
	Sunshine60    *float64     `json:"sunshine_60,omitempty"`
	Condition     string       `json:"condition,omitempty"`
}

// stationHour is one hourly record of a station's history.
type stationHour struct {
	Time          time.Time
	Temperature   *float64
	Precipitation *float64
}

// StationService loads measurements near a point.
type StationService struct {
	client     *http.Client
	now        func() time.Time
	currentURL string
	historyURL string
	current    *sunCache[StationObservation]
}

// NewStationService creates the service.
func NewStationService() *StationService {
	return &StationService{
		client:     &http.Client{Timeout: 20 * time.Second},
		now:        time.Now,
		currentURL: stationCurrentURL,
		historyURL: stationHistoryURL,
		current:    newSunCache[StationObservation](stationCurrentTTL, stationErrorTTL),
	}
}

// GetCurrent returns the latest measurement. Without a nearby station, or with
// a stale reading, it reports Available=false.
func (s *StationService) GetCurrent(lat, lon float64) StationObservation {
	key := pointCacheKey(lat, lon)
	obs, err := s.current.get(key, s.now, func() (StationObservation, error) { return s.fetchCurrent(lat, lon) })
	if err != nil {
		log.Printf("station current lat=%.3f lon=%.3f: %v", lat, lon, err)
		return StationObservation{Message: "Messwerte momentan nicht verfügbar"}
	}
	if obs.Available && obs.ObservedAt != nil && s.now().Sub(*obs.ObservedAt) > stationMaxAge {
		return StationObservation{Message: "Keine aktuelle Messung"}
	}
	return obs
}

type brightSkySource struct {
	ID          int     `json:"id"`
	StationName string  `json:"station_name"`
	Height      float64 `json:"height"`
	Distance    float64 `json:"distance"`
	Lat         float64 `json:"lat"`
	Lon         float64 `json:"lon"`
}

type brightSkyCurrent struct {
	Weather struct {
		Timestamp     time.Time `json:"timestamp"`
		Condition     string    `json:"condition"`
		Temperature   *float64  `json:"temperature"`
		DewPoint      *float64  `json:"dew_point"`
		Humidity      *float64  `json:"relative_humidity"`
		WindSpeed     *float64  `json:"wind_speed_10"`
		WindGust      *float64  `json:"wind_gust_speed_10"`
		WindDirection *float64  `json:"wind_direction_10"`
		Pressure      *float64  `json:"pressure_msl"`
		Precip60      *float64  `json:"precipitation_60"`
		Sunshine60    *float64  `json:"sunshine_60"`
	} `json:"weather"`
	Sources []brightSkySource `json:"sources"`
}

func (s *StationService) fetchCurrent(lat, lon float64) (StationObservation, error) {
	q := stationQuery(lat, lon)
	var raw brightSkyCurrent
	status, err := s.getJSON(s.currentURL+"?"+q.Encode(), &raw)
	if status == http.StatusNotFound {
		return StationObservation{Message: "Keine Station in der Nähe"}, nil
	}
	if err != nil {
		return StationObservation{}, err
	}
	if len(raw.Sources) == 0 || raw.Weather.Temperature == nil {
		return StationObservation{Message: "Keine Station in der Nähe"}, nil
	}
	w, src := raw.Weather, raw.Sources[0]
	at := w.Timestamp
	return StationObservation{
		Available: true,
		Station: &StationInfo{
			ID:         src.ID,
			Name:       src.StationName,
			DistanceKm: round1(src.Distance / 1000),
			HeightM:    src.Height,
			Lat:        src.Lat,
			Lon:        src.Lon,
		},
		ObservedAt:    &at,
		Temperature:   w.Temperature,
		DewPoint:      w.DewPoint,
		Humidity:      w.Humidity,
		WindSpeed:     w.WindSpeed,
		WindGust:      w.WindGust,
		WindDirection: w.WindDirection,
		Pressure:      w.Pressure,
		Precip60:      w.Precip60,
		Sunshine60:    w.Sunshine60,
		Condition:     w.Condition,
	}, nil
}

// fetchHistory returns hourly measurements of the nearest station plus its
// description. A point without a station returns no error and no data.
func (s *StationService) fetchHistory(lat, lon float64, from, to time.Time) ([]stationHour, *brightSkySource, error) {
	q := stationQuery(lat, lon)
	q.Set("date", from.UTC().Format(time.RFC3339))
	q.Set("last_date", to.UTC().Format(time.RFC3339))
	q.Set("tz", "UTC")

	var raw struct {
		Weather []struct {
			Timestamp     time.Time `json:"timestamp"`
			SourceID      int       `json:"source_id"`
			Temperature   *float64  `json:"temperature"`
			Precipitation *float64  `json:"precipitation"`
		} `json:"weather"`
		Sources []brightSkySource `json:"sources"`
	}
	status, err := s.getJSON(s.historyURL+"?"+q.Encode(), &raw)
	if status == http.StatusNotFound {
		return nil, nil, nil
	}
	if err != nil {
		return nil, nil, err
	}
	if len(raw.Sources) == 0 {
		return nil, nil, nil
	}
	// Gaps may be filled from a neighbour; only the nearest station counts,
	// its values and the model point have to describe the same place.
	nearest := raw.Sources[0]
	hours := make([]stationHour, 0, len(raw.Weather))
	for _, r := range raw.Weather {
		if r.SourceID == nearest.ID {
			hours = append(hours, stationHour{Time: r.Timestamp, Temperature: r.Temperature, Precipitation: r.Precipitation})
		}
	}
	return hours, &nearest, nil
}

func stationQuery(lat, lon float64) url.Values {
	q := url.Values{}
	q.Set("lat", strconv.FormatFloat(lat, 'f', 3, 64))
	q.Set("lon", strconv.FormatFloat(lon, 'f', 3, 64))
	q.Set("max_dist", strconv.Itoa(stationMaxDistanceM))
	q.Set("units", "dwd")
	return q
}

// getJSON returns the HTTP status too: Bright Sky answers 404 for "no station".
func (s *StationService) getJSON(u string, out any) (int, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return 0, err
	}
	req.Header.Set("User-Agent", stationUserAgent)
	resp, err := s.client.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, stationBodyLimit))
	if err != nil {
		return resp.StatusCode, err
	}
	if resp.StatusCode != http.StatusOK {
		return resp.StatusCode, fmt.Errorf("HTTP %d: %s", resp.StatusCode, truncate(string(body), 200))
	}
	return resp.StatusCode, json.Unmarshal(body, out)
}

// truncate shortens the answer of a foreign server for the log.
func truncate(s string, max int) string {
	if len(s) <= max {
		return s
	}
	return s[:max] + "..."
}
