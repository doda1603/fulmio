package services

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"fulmio/backend/internal/safe"
)

// weatherCacheEntry holds cached weather data with timestamp
type weatherCacheEntry struct {
	data      []byte
	fetchedAt time.Time
}

// WeatherService handles weather data fetching with caching
type WeatherService struct {
	httpClient *http.Client
	cache      map[string]*weatherCacheEntry
	cacheMu    sync.RWMutex
	cacheTTL   time.Duration
}

type WeatherLocation struct {
	Latitude             float64 `json:"latitude"`
	Longitude            float64 `json:"longitude"`
	Elevation            float64 `json:"elevation"`
	Timezone             string  `json:"timezone"`
	TimezoneAbbreviation string  `json:"timezoneAbbreviation"`
	Name                 *string `json:"name,omitempty"`
	Country              *string `json:"country,omitempty"`
	Region               *string `json:"region,omitempty"`
	RegionType           *string `json:"regionType,omitempty"`
}

type WeatherData struct {
	Location WeatherLocation `json:"location"`
	Current  struct {
		Time            time.Time `json:"time"`
		Temperature     float64   `json:"temperature"`
		Humidity        float64   `json:"humidity"`
		IsDay           bool      `json:"isDay"`
		Precipitation   float64   `json:"precipitation"`
		Rain            float64   `json:"rain"`
		Showers         float64   `json:"showers"`
		Snowfall        float64   `json:"snowfall"`
		CloudCover      float64   `json:"cloudCover"`
		WindSpeed       float64   `json:"windSpeed"`
		WindDirection   float64   `json:"windDirection"`
		WindGusts       float64   `json:"windGusts"`
		SurfacePressure float64   `json:"surfacePressure"`
		WeatherCode     float64   `json:"weatherCode"`
	} `json:"current"`
	Minutely15 *struct {
		Time                     []time.Time `json:"time"`
		Temperature              []float64   `json:"temperature"`
		Humidity                 []float64   `json:"humidity"`
		PrecipitationProbability []float64   `json:"precipitationProbability"`
		Precipitation            []float64   `json:"precipitation"`
		Rain                     []float64   `json:"rain"`
		Snowfall                 []float64   `json:"snowfall"`
		SnowfallHeight           []float64   `json:"snowfallHeight"`
		FreezingLevelHeight      []float64   `json:"freezingLevelHeight"`
		SunshineDuration         []float64   `json:"sunshineDuration"`
		WeatherCode              []float64   `json:"weatherCode"`
		WindSpeed                []float64   `json:"windSpeed"`
		WindDirection            []float64   `json:"windDirection"`
		WindGusts                []float64   `json:"windGusts"`
		LightningPotential       []float64   `json:"lightningPotential"`
		IsDay                    []float64   `json:"isDay"`
	} `json:"minutely15,omitempty"`
	Hourly struct {
		Time              []time.Time `json:"time"`
		Temperature       []float64   `json:"temperature"`
		Humidity          []float64   `json:"humidity"`
		DewPoint          []float64   `json:"dewPoint"`
		PrecipitationProb []float64   `json:"precipitationProbability"`
		Precipitation     []float64   `json:"precipitation"`
		Rain              []float64   `json:"rain"`
		Showers           []float64   `json:"showers"`
		Snowfall          []float64   `json:"snowfall"`
		CloudCover        []float64   `json:"cloudCover"`
		WindSpeed         []float64   `json:"windSpeed"`
		WindDirection     []float64   `json:"windDirection"`
		WindGusts         []float64   `json:"windGusts"`
		IsDay             []float64   `json:"isDay"`
		ThunderstormProb  []float64   `json:"thunderstormProbability"`
		WeatherCode       []float64   `json:"weatherCode"`
		SurfacePressure   []float64   `json:"surfacePressure"`
		Cape              []float64   `json:"cape"`
		LiftedIndex       []float64   `json:"liftedIndex"`
		Visibility        []float64   `json:"visibility"`
		FreezingLevel     []float64   `json:"freezingLevelHeight"`
		// Nil entries stay null: not every model provides cloud layers or 700 hPa wind
		CloudCoverLow    []*float64 `json:"cloudCoverLow"`
		CloudCoverMid    []*float64 `json:"cloudCoverMid"`
		CloudCoverHigh   []*float64 `json:"cloudCoverHigh"`
		WindSpeed700     []*float64 `json:"windSpeed700hPa"`
		WindDirection700 []*float64 `json:"windDirection700hPa"`
	} `json:"hourly"`
	Daily struct {
		Time                     []time.Time `json:"time"`
		TemperatureMax           []float64   `json:"temperatureMax"`
		TemperatureMin           []float64   `json:"temperatureMin"`
		Sunrise                  []time.Time `json:"sunrise"`
		Sunset                   []time.Time `json:"sunset"`
		DaylightDuration         []float64   `json:"daylightDuration"`
		SunshineDuration         []float64   `json:"sunshineDuration"`
		UvIndexMax               []float64   `json:"uvIndexMax"`
		RainSum                  []float64   `json:"rainSum"`
		ShowersSum               []float64   `json:"showersSum"`
		SnowfallSum              []float64   `json:"snowfallSum"`
		PrecipitationSum         []float64   `json:"precipitationSum"`
		PrecipitationProbability []float64   `json:"precipitationProbabilityMax"`
		WindSpeedMax             []float64   `json:"windSpeedMax"`
		WindGustsMax             []float64   `json:"windGustsMax"`
		WindDirectionDominant    []float64   `json:"windDirectionDominant"`
		DewPointMax              []float64   `json:"dewPointMax"`
		DewPointMin              []float64   `json:"dewPointMin"`
	} `json:"daily"`
	AirQuality *struct {
		Time            []time.Time `json:"time"`
		EuropeanAQI     []float64   `json:"european_aqi"`
		Pm10            []float64   `json:"pm10"`
		Pm2_5           []float64   `json:"pm2_5"`
		NitrogenDioxide []float64   `json:"nitrogen_dioxide"`
		Ozone           []float64   `json:"ozone"`
		SulphurDioxide  []float64   `json:"sulphur_dioxide"`
		AlderPollen     []float64   `json:"alder_pollen"`
		BirchPollen     []float64   `json:"birch_pollen"`
		GrassPollen     []float64   `json:"grass_pollen"`
		MugwortPollen   []float64   `json:"mugwort_pollen"`
		OlivePollen     []float64   `json:"olive_pollen"`
		RagweedPollen   []float64   `json:"ragweed_pollen"`
	} `json:"airQuality,omitempty"`
}

// openMeteoResponse is a partial model of Open-Meteo JSON used for mapping
type openMeteoResponse struct {
	Latitude             float64 `json:"latitude"`
	Longitude            float64 `json:"longitude"`
	Elevation            float64 `json:"elevation"`
	Timezone             string  `json:"timezone"`
	TimezoneAbbreviation string  `json:"timezone_abbreviation"`

	Current struct {
		Time               string  `json:"time"`
		Temperature2m      float64 `json:"temperature_2m"`
		RelativeHumidity2m float64 `json:"relative_humidity_2m"`
		IsDay              int     `json:"is_day"`
		Precipitation      float64 `json:"precipitation"`
		Rain               float64 `json:"rain"`
		Showers            float64 `json:"showers"`
		Snowfall           float64 `json:"snowfall"`
		CloudCover         float64 `json:"cloud_cover"`
		WindSpeed10m       float64 `json:"wind_speed_10m"`
		SurfacePressure    float64 `json:"surface_pressure"`
		WindDirection10m   float64 `json:"wind_direction_10m"`
		WindGusts10m       float64 `json:"wind_gusts_10m"`
		WeatherCode        float64 `json:"weather_code"`
	} `json:"current"`

	Hourly struct {
		Time                     []string   `json:"time"`
		Temperature2m            []float64  `json:"temperature_2m"`
		RelativeHumidity2m       []float64  `json:"relative_humidity_2m"`
		DewPoint2m               []float64  `json:"dew_point_2m"`
		PrecipitationProbability []float64  `json:"precipitation_probability"`
		Precipitation            []float64  `json:"precipitation"`
		Rain                     []float64  `json:"rain"`
		Showers                  []float64  `json:"showers"`
		Snowfall                 []float64  `json:"snowfall"`
		CloudCover               []float64  `json:"cloud_cover"`
		WindSpeed10m             []float64  `json:"wind_speed_10m"`
		WindDirection10m         []float64  `json:"wind_direction_10m"`
		WindGusts10m             []float64  `json:"wind_gusts_10m"`
		IsDay                    []float64  `json:"is_day"`
		ThunderstormProbability  []float64  `json:"thunderstorm_probability"`
		WeatherCode              []float64  `json:"weather_code"`
		SurfacePressure          []float64  `json:"surface_pressure"`
		Cape                     []float64  `json:"cape"`
		LiftedIndex              []float64  `json:"lifted_index"`
		Visibility               []float64  `json:"visibility"`
		FreezingLevelHeight      []float64  `json:"freezing_level_height"`
		CloudCoverLow            []*float64 `json:"cloud_cover_low"`
		CloudCoverMid            []*float64 `json:"cloud_cover_mid"`
		CloudCoverHigh           []*float64 `json:"cloud_cover_high"`
		WindSpeed700hPa          []*float64 `json:"wind_speed_700hPa"`
		WindDirection700hPa      []*float64 `json:"wind_direction_700hPa"`
	} `json:"hourly"`

	Minutely15 struct {
		Time                     []string  `json:"time"`
		Temperature2m            []float64 `json:"temperature_2m"`
		RelativeHumidity2m       []float64 `json:"relative_humidity_2m"`
		PrecipitationProbability []float64 `json:"precipitation_probability"`
		Precipitation            []float64 `json:"precipitation"`
		Rain                     []float64 `json:"rain"`
		Snowfall                 []float64 `json:"snowfall"`
		SnowfallHeight           []float64 `json:"snowfall_height"`
		FreezingLevelHeight      []float64 `json:"freezing_level_height"`
		SunshineDuration         []float64 `json:"sunshine_duration"`
		WeatherCode              []float64 `json:"weather_code"`
		WindSpeed10m             []float64 `json:"wind_speed_10m"`
		WindDirection10m         []float64 `json:"wind_direction_10m"`
		WindGusts10m             []float64 `json:"wind_gusts_10m"`
		LightningPotential       []float64 `json:"lightning_potential"`
		IsDay                    []float64 `json:"is_day"`
	} `json:"minutely_15"`

	Daily struct {
		Time                        []string  `json:"time"`
		Temperature2mMax            []float64 `json:"temperature_2m_max"`
		Temperature2mMin            []float64 `json:"temperature_2m_min"`
		Sunrise                     []string  `json:"sunrise"`
		Sunset                      []string  `json:"sunset"`
		DaylightDuration            []float64 `json:"daylight_duration"`
		SunshineDuration            []float64 `json:"sunshine_duration"`
		UvIndexMax                  []float64 `json:"uv_index_max"`
		RainSum                     []float64 `json:"rain_sum"`
		ShowersSum                  []float64 `json:"showers_sum"`
		SnowfallSum                 []float64 `json:"snowfall_sum"`
		PrecipitationSum            []float64 `json:"precipitation_sum"`
		PrecipitationProbabilityMax []float64 `json:"precipitation_probability_max"`
		WindSpeed10mMax             []float64 `json:"wind_speed_10m_max"`
		WindGusts10mMax             []float64 `json:"wind_gusts_10m_max"`
		WindDirection10mDominant    []float64 `json:"wind_direction_10m_dominant"`
		DewPoint2mMax               []float64 `json:"dew_point_2m_max"`
		DewPoint2mMin               []float64 `json:"dew_point_2m_min"`
	} `json:"daily"`
}

type openMeteoAirQualityResponse struct {
	Hourly struct {
		Time            []string  `json:"time"`
		EuropeanAQI     []float64 `json:"european_aqi"`
		Pm10            []float64 `json:"pm10"`
		Pm2_5           []float64 `json:"pm2_5"`
		NitrogenDioxide []float64 `json:"nitrogen_dioxide"`
		Ozone           []float64 `json:"ozone"`
		SulphurDioxide  []float64 `json:"sulphur_dioxide"`
		AlderPollen     []float64 `json:"alder_pollen"`
		BirchPollen     []float64 `json:"birch_pollen"`
		GrassPollen     []float64 `json:"grass_pollen"`
		MugwortPollen   []float64 `json:"mugwort_pollen"`
		OlivePollen     []float64 `json:"olive_pollen"`
		RagweedPollen   []float64 `json:"ragweed_pollen"`
	} `json:"hourly"`
}

// NewWeatherService creates a new WeatherService with caching enabled
func NewWeatherService() *WeatherService {
	ws := &WeatherService{
		httpClient: &http.Client{Timeout: 12 * time.Second},
		cache:      make(map[string]*weatherCacheEntry),
		cacheTTL:   10 * time.Minute, // Cache weather data for 10 minutes
	}
	// Start background cache cleanup goroutine
	go ws.cleanupCacheLoop()
	return ws
}

// cacheKey generates a unique key for caching based on coordinates, days, and model
func (s *WeatherService) cacheKey(lat, lon float64, days int, model string) string {
	// Round coordinates to 2 decimal places for cache hits on nearby locations
	return fmt.Sprintf("%.2f_%.2f_%d_%s", lat, lon, days, strings.ToLower(model))
}

// getFromCache retrieves weather data from cache if valid
func (s *WeatherService) getFromCache(key string) ([]byte, bool) {
	s.cacheMu.RLock()
	defer s.cacheMu.RUnlock()

	entry, exists := s.cache[key]
	if !exists {
		return nil, false
	}

	// Check if cache entry is still valid
	if time.Since(entry.fetchedAt) > s.cacheTTL {
		return nil, false
	}

	log.Printf("[WeatherCache] HIT for key=%s age=%v", key, time.Since(entry.fetchedAt).Round(time.Second))
	return entry.data, true
}

// setCache stores weather data in cache
func (s *WeatherService) setCache(key string, data []byte) {
	s.cacheMu.Lock()
	defer s.cacheMu.Unlock()

	s.cache[key] = &weatherCacheEntry{
		data:      data,
		fetchedAt: time.Now(),
	}
	log.Printf("[WeatherCache] SET key=%s size=%d bytes", key, len(data))
}

// cleanupCacheLoop periodically removes expired cache entries
func (s *WeatherService) cleanupCacheLoop() {
	ticker := time.NewTicker(5 * time.Minute)
	defer ticker.Stop()

	for range ticker.C {
		s.cacheMu.Lock()
		expired := 0
		for key, entry := range s.cache {
			if time.Since(entry.fetchedAt) > s.cacheTTL {
				delete(s.cache, key)
				expired++
			}
		}
		if expired > 0 {
			log.Printf("[WeatherCache] Cleanup: removed %d expired entries, %d remaining", expired, len(s.cache))
		}
		s.cacheMu.Unlock()
	}
}

// GetCacheStats returns current cache statistics
func (s *WeatherService) GetCacheStats() (entries int, oldestAge time.Duration) {
	s.cacheMu.RLock()
	defer s.cacheMu.RUnlock()

	entries = len(s.cache)
	for _, entry := range s.cache {
		age := time.Since(entry.fetchedAt)
		if age > oldestAge {
			oldestAge = age
		}
	}
	return
}

// ClearCache removes all entries from the weather cache
func (s *WeatherService) ClearCache() {
	s.cacheMu.Lock()
	defer s.cacheMu.Unlock()
	count := len(s.cache)
	s.cache = make(map[string]*weatherCacheEntry)
	log.Printf("[WeatherCache] Cleared %d entries", count)
}

// GetWeather retrieves weather data, using cache when available
func (s *WeatherService) GetWeather(ctx context.Context, lat, lon float64, days int, model string) ([]byte, error) {
	// Normalize model name
	if model == "" {
		model = "best_match"
	}

	// Generate cache key with version suffix
	key := s.cacheKey(lat, lon, days, model) + "_v12"

	// Try cache first
	if cached, ok := s.getFromCache(key); ok {
		return cached, nil
	}

	// Cache miss - fetch from API
	log.Printf("[WeatherCache] MISS for key=%s, fetching from Open-Meteo", key)
	data, err := s.fetchAndBuild(ctx, lat, lon, days, model)
	if err != nil {
		return nil, err
	}

	// Store in cache
	s.setCache(key, data)

	return data, nil
}

// GetWeatherBatch fetches weather for multiple locations in parallel
func (s *WeatherService) GetWeatherBatch(ctx context.Context, locations []struct {
	Lat float64
	Lon float64
}, days int, model string) ([][]byte, error) {
	if model == "" {
		model = "best_match"
	}

	results := make([][]byte, len(locations))
	errors := make([]error, len(locations))

	var wg sync.WaitGroup
	wg.Add(len(locations))

	// Semaphore to limit concurrency (max 5 parallel requests)
	maxConcurrency := 5
	sem := make(chan struct{}, maxConcurrency)

	for i, loc := range locations {
		go func(idx int, lat, lon float64) {
			defer wg.Done()

			// Acquire token
			sem <- struct{}{}
			defer func() { <-sem }() // Release token

			var data []byte
			err := safe.Do("weather batch", func() (err error) {
				data, err = s.GetWeather(ctx, lat, lon, days, model)
				return err
			})
			results[idx] = data
			errors[idx] = err
		}(i, loc.Lat, loc.Lon)
	}

	wg.Wait()

	// Check for errors — return first failure so callers can surface it
	for i, err := range errors {
		if err != nil {
			return results, fmt.Errorf("batch error for location %d (%.2f, %.2f): %w", i, locations[i].Lat, locations[i].Lon, err)
		}
	}

	return results, nil
}

func (s *WeatherService) fetchAndBuild(ctx context.Context, lat, lon float64, days int, model string) ([]byte, error) {
	// Build request
	base := "https://api.open-meteo.com/v1/forecast"
	q := url.Values{}
	q.Set("latitude", strconv.FormatFloat(lat, 'f', 6, 64))
	q.Set("longitude", strconv.FormatFloat(lon, 'f', 6, 64))
	q.Set("timezone", "auto")
	// Cap days to a model-specific maximum
	if days <= 0 {
		days = 14
	}
	max := modelMaxDays(model)
	if days > max {
		days = max
	}
	q.Set("forecast_days", strconv.Itoa(days))
	if model != "" {
		q.Set("models", model)
	}

	daily := []string{
		"temperature_2m_max", "temperature_2m_min", "sunrise", "sunset", "daylight_duration", "sunshine_duration", "uv_index_max", "rain_sum", "showers_sum", "snowfall_sum", "precipitation_sum", "precipitation_hours", "precipitation_probability_max", "wind_speed_10m_max", "wind_gusts_10m_max", "wind_direction_10m_dominant", "dew_point_2m_max", "dew_point_2m_min",
	}
	hourly := []string{
		"temperature_2m", "relative_humidity_2m", "dew_point_2m", "precipitation_probability", "precipitation", "rain", "showers", "snowfall", "cloud_cover", "wind_speed_10m", "wind_direction_10m", "wind_gusts_10m", "is_day", "thunderstorm_probability", "weather_code", "surface_pressure", "cape", "lifted_index", "visibility", "freezing_level_height",
		"cloud_cover_low", "cloud_cover_mid", "cloud_cover_high", "wind_speed_700hPa", "wind_direction_700hPa",
	}
	minutely15 := []string{
		"temperature_2m", "relative_humidity_2m", "precipitation_probability", "precipitation", "rain", "snowfall", "snowfall_height", "freezing_level_height", "sunshine_duration", "weather_code", "wind_speed_10m", "wind_direction_10m", "wind_gusts_10m", "lightning_potential", "is_day", "freezing_level_height",
	}
	current := []string{
		"temperature_2m", "relative_humidity_2m", "is_day", "precipitation", "rain", "showers", "snowfall", "cloud_cover", "wind_speed_10m", "surface_pressure", "wind_direction_10m", "wind_gusts_10m", "weather_code",
	}
	q.Set("daily", strings.Join(daily, ","))
	q.Set("hourly", strings.Join(hourly, ","))
	if modelSupportsMinutely15(model) {
		q.Set("minutely_15", strings.Join(minutely15, ","))
	}
	q.Set("current", strings.Join(current, ","))

	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, base+"?"+q.Encode(), nil)

	resp, err := s.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("open-meteo request failed: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		b, _ := io.ReadAll(resp.Body)
		return nil, fmt.Errorf("open-meteo status %d: %s", resp.StatusCode, string(b))
	}
	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, err
	}

	var om openMeteoResponse
	if err := json.Unmarshal(raw, &om); err != nil {
		// Some deployments return an array of responses; try to decode first element
		var arr []openMeteoResponse
		if err2 := json.Unmarshal(raw, &arr); err2 != nil || len(arr) == 0 {
			return nil, fmt.Errorf("parse open-meteo: %w", err)
		}
		om = arr[0]
	}

	// Map to WeatherData
	// Load location for correct local time parsing (e.g. "Europe/Berlin")
	loc, err := time.LoadLocation(om.Timezone)
	if err != nil {
		// Fallback to UTC if loading fails
		loc = time.UTC
	}
	var out WeatherData
	out.Location = WeatherLocation{
		Latitude:             om.Latitude,
		Longitude:            om.Longitude,
		Elevation:            om.Elevation,
		Timezone:             om.Timezone,
		TimezoneAbbreviation: om.TimezoneAbbreviation,
	}
	// current
	currentTime, err := parseTimeInLocation(om.Current.Time, loc)
	if err != nil {
		return nil, fmt.Errorf("parse current time: %w", err)
	}
	out.Current.Time = currentTime
	out.Current.Temperature = om.Current.Temperature2m
	out.Current.Humidity = round(om.Current.RelativeHumidity2m)
	out.Current.IsDay = om.Current.IsDay == 1
	out.Current.Precipitation = om.Current.Precipitation
	out.Current.Rain = om.Current.Rain
	out.Current.Showers = om.Current.Showers
	out.Current.Snowfall = om.Current.Snowfall
	out.Current.CloudCover = round(om.Current.CloudCover)
	out.Current.WindSpeed = round(om.Current.WindSpeed10m)
	out.Current.SurfacePressure = round(om.Current.SurfacePressure)
	out.Current.WindDirection = round(om.Current.WindDirection10m)
	out.Current.WindGusts = round(om.Current.WindGusts10m)
	out.Current.WeatherCode = om.Current.WeatherCode

	// hourly
	out.Hourly.Time = make([]time.Time, len(om.Hourly.Time))
	for i, t := range om.Hourly.Time {
		parsed, err := parseTimeInLocation(t, loc)
		if err != nil {
			return nil, fmt.Errorf("parse hourly time[%d]: %w", i, err)
		}
		out.Hourly.Time[i] = parsed
	}
	out.Hourly.Temperature = om.Hourly.Temperature2m
	out.Hourly.Humidity = om.Hourly.RelativeHumidity2m
	out.Hourly.DewPoint = om.Hourly.DewPoint2m
	out.Hourly.PrecipitationProb = om.Hourly.PrecipitationProbability
	out.Hourly.Precipitation = om.Hourly.Precipitation
	out.Hourly.Rain = om.Hourly.Rain
	out.Hourly.Showers = om.Hourly.Showers
	out.Hourly.Snowfall = om.Hourly.Snowfall
	out.Hourly.CloudCover = om.Hourly.CloudCover
	out.Hourly.WindSpeed = om.Hourly.WindSpeed10m
	out.Hourly.WindDirection = om.Hourly.WindDirection10m
	out.Hourly.WindGusts = om.Hourly.WindGusts10m
	out.Hourly.IsDay = om.Hourly.IsDay
	out.Hourly.ThunderstormProb = om.Hourly.ThunderstormProbability
	out.Hourly.WeatherCode = om.Hourly.WeatherCode
	out.Hourly.SurfacePressure = om.Hourly.SurfacePressure
	out.Hourly.Cape = om.Hourly.Cape
	out.Hourly.LiftedIndex = om.Hourly.LiftedIndex
	out.Hourly.Visibility = om.Hourly.Visibility
	out.Hourly.FreezingLevel = om.Hourly.FreezingLevelHeight
	out.Hourly.CloudCoverLow = om.Hourly.CloudCoverLow
	out.Hourly.CloudCoverMid = om.Hourly.CloudCoverMid
	out.Hourly.CloudCoverHigh = om.Hourly.CloudCoverHigh
	out.Hourly.WindSpeed700 = om.Hourly.WindSpeed700hPa
	out.Hourly.WindDirection700 = om.Hourly.WindDirection700hPa

	// minutely_15 (optional)
	if len(om.Minutely15.Time) > 0 {
		times := make([]time.Time, len(om.Minutely15.Time))
		for i, t := range om.Minutely15.Time {
			parsed, err := parseTimeInLocation(t, loc)
			if err != nil {
				return nil, fmt.Errorf("parse minutely15 time[%d]: %w", i, err)
			}
			times[i] = parsed
		}
		out.Minutely15 = &struct {
			Time                     []time.Time `json:"time"`
			Temperature              []float64   `json:"temperature"`
			Humidity                 []float64   `json:"humidity"`
			PrecipitationProbability []float64   `json:"precipitationProbability"`
			Precipitation            []float64   `json:"precipitation"`
			Rain                     []float64   `json:"rain"`
			Snowfall                 []float64   `json:"snowfall"`
			SnowfallHeight           []float64   `json:"snowfallHeight"`
			FreezingLevelHeight      []float64   `json:"freezingLevelHeight"`
			SunshineDuration         []float64   `json:"sunshineDuration"`
			WeatherCode              []float64   `json:"weatherCode"`
			WindSpeed                []float64   `json:"windSpeed"`
			WindDirection            []float64   `json:"windDirection"`
			WindGusts                []float64   `json:"windGusts"`
			LightningPotential       []float64   `json:"lightningPotential"`
			IsDay                    []float64   `json:"isDay"`
		}{
			Time:                     times,
			Temperature:              om.Minutely15.Temperature2m,
			Humidity:                 om.Minutely15.RelativeHumidity2m,
			PrecipitationProbability: om.Minutely15.PrecipitationProbability,
			Precipitation:            om.Minutely15.Precipitation,
			Rain:                     om.Minutely15.Rain,
			Snowfall:                 om.Minutely15.Snowfall,
			SnowfallHeight:           om.Minutely15.SnowfallHeight,
			FreezingLevelHeight:      om.Minutely15.FreezingLevelHeight,
			SunshineDuration:         om.Minutely15.SunshineDuration,
			WeatherCode:              om.Minutely15.WeatherCode,
			WindSpeed:                om.Minutely15.WindSpeed10m,
			WindDirection:            om.Minutely15.WindDirection10m,
			WindGusts:                om.Minutely15.WindGusts10m,
			LightningPotential:       om.Minutely15.LightningPotential,
			IsDay:                    om.Minutely15.IsDay,
		}
	}

	// daily
	out.Daily.Time = make([]time.Time, len(om.Daily.Time))
	for i, t := range om.Daily.Time {
		parsed, err := parseDateInLocation(t, loc)
		if err != nil {
			return nil, fmt.Errorf("parse daily time[%d]: %w", i, err)
		}
		out.Daily.Time[i] = parsed
	}
	out.Daily.Sunrise = make([]time.Time, len(om.Daily.Sunrise))
	for i, t := range om.Daily.Sunrise {
		parsed, err := parseTimeInLocation(t, loc)
		if err != nil {
			return nil, fmt.Errorf("parse sunrise[%d]: %w", i, err)
		}
		out.Daily.Sunrise[i] = parsed
	}
	out.Daily.Sunset = make([]time.Time, len(om.Daily.Sunset))
	for i, t := range om.Daily.Sunset {
		parsed, err := parseTimeInLocation(t, loc)
		if err != nil {
			return nil, fmt.Errorf("parse sunset[%d]: %w", i, err)
		}
		out.Daily.Sunset[i] = parsed
	}
	out.Daily.TemperatureMax = om.Daily.Temperature2mMax
	out.Daily.TemperatureMin = om.Daily.Temperature2mMin
	out.Daily.DaylightDuration = om.Daily.DaylightDuration
	out.Daily.SunshineDuration = om.Daily.SunshineDuration
	if len(out.Daily.SunshineDuration) > 0 {
		log.Printf("weather fetch lat=%.5f lon=%.5f sunshine0=%.2f", om.Latitude, om.Longitude, out.Daily.SunshineDuration[0])
	} else {
		log.Printf("weather fetch lat=%.5f lon=%.5f sunshine data missing", om.Latitude, om.Longitude)
	}
	out.Daily.UvIndexMax = om.Daily.UvIndexMax
	out.Daily.RainSum = om.Daily.RainSum
	out.Daily.ShowersSum = om.Daily.ShowersSum
	out.Daily.SnowfallSum = om.Daily.SnowfallSum
	out.Daily.PrecipitationSum = om.Daily.PrecipitationSum
	out.Daily.PrecipitationProbability = om.Daily.PrecipitationProbabilityMax
	out.Daily.WindSpeedMax = om.Daily.WindSpeed10mMax
	out.Daily.WindGustsMax = om.Daily.WindGusts10mMax
	out.Daily.WindDirectionDominant = om.Daily.WindDirection10mDominant
	out.Daily.DewPointMax = om.Daily.DewPoint2mMax
	out.Daily.DewPointMin = om.Daily.DewPoint2mMin

	// Fetch Air Quality
	aq, err := s.fetchAirQuality(ctx, lat, lon, days, loc)
	if err != nil {
		log.Printf("[WeatherService] Failed to fetch air quality: %v", err)
	} else {
		out.AirQuality = aq
	}

	// Marshal to JSON
	return json.Marshal(out)
}

func (s *WeatherService) fetchAirQuality(ctx context.Context, lat, lon float64, days int, loc *time.Location) (*struct {
	Time            []time.Time `json:"time"`
	EuropeanAQI     []float64   `json:"european_aqi"`
	Pm10            []float64   `json:"pm10"`
	Pm2_5           []float64   `json:"pm2_5"`
	NitrogenDioxide []float64   `json:"nitrogen_dioxide"`
	Ozone           []float64   `json:"ozone"`
	SulphurDioxide  []float64   `json:"sulphur_dioxide"`
	AlderPollen     []float64   `json:"alder_pollen"`
	BirchPollen     []float64   `json:"birch_pollen"`
	GrassPollen     []float64   `json:"grass_pollen"`
	MugwortPollen   []float64   `json:"mugwort_pollen"`
	OlivePollen     []float64   `json:"olive_pollen"`
	RagweedPollen   []float64   `json:"ragweed_pollen"`
}, error) {
	q := url.Values{}
	q.Set("latitude", fmt.Sprintf("%g", lat))
	q.Set("longitude", fmt.Sprintf("%g", lon))
	q.Set("timezone", "auto")
	q.Set("forecast_days", strconv.Itoa(days))

	hourly := []string{
		"european_aqi", "pm10", "pm2_5", "nitrogen_dioxide", "ozone", "sulphur_dioxide",
		"alder_pollen", "birch_pollen", "grass_pollen", "mugwort_pollen", "olive_pollen", "ragweed_pollen",
	}
	q.Set("hourly", strings.Join(hourly, ","))

	reqURL := "https://air-quality-api.open-meteo.com/v1/air-quality?" + q.Encode()
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, reqURL, nil)
	resp, err := s.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("bad status: %d", resp.StatusCode)
	}

	var om openMeteoAirQualityResponse
	if err := json.NewDecoder(resp.Body).Decode(&om); err != nil {
		return nil, err
	}

	times := make([]time.Time, len(om.Hourly.Time))
	for i, t := range om.Hourly.Time {
		parsed, err := parseTimeInLocation(t, loc)
		if err != nil {
			return nil, fmt.Errorf("parse air quality time[%d]: %w", i, err)
		}
		times[i] = parsed
	}

	return &struct {
		Time            []time.Time `json:"time"`
		EuropeanAQI     []float64   `json:"european_aqi"`
		Pm10            []float64   `json:"pm10"`
		Pm2_5           []float64   `json:"pm2_5"`
		NitrogenDioxide []float64   `json:"nitrogen_dioxide"`
		Ozone           []float64   `json:"ozone"`
		SulphurDioxide  []float64   `json:"sulphur_dioxide"`
		AlderPollen     []float64   `json:"alder_pollen"`
		BirchPollen     []float64   `json:"birch_pollen"`
		GrassPollen     []float64   `json:"grass_pollen"`
		MugwortPollen   []float64   `json:"mugwort_pollen"`
		OlivePollen     []float64   `json:"olive_pollen"`
		RagweedPollen   []float64   `json:"ragweed_pollen"`
	}{
		Time:            times,
		EuropeanAQI:     om.Hourly.EuropeanAQI,
		Pm10:            om.Hourly.Pm10,
		Pm2_5:           om.Hourly.Pm2_5,
		NitrogenDioxide: om.Hourly.NitrogenDioxide,
		Ozone:           om.Hourly.Ozone,
		SulphurDioxide:  om.Hourly.SulphurDioxide,
		AlderPollen:     om.Hourly.AlderPollen,
		BirchPollen:     om.Hourly.BirchPollen,
		GrassPollen:     om.Hourly.GrassPollen,
		MugwortPollen:   om.Hourly.MugwortPollen,
		OlivePollen:     om.Hourly.OlivePollen,
		RagweedPollen:   om.Hourly.RagweedPollen,
	}, nil
}

// modelSupportsMinutely15 reports whether Open-Meteo provides 15-minute data for the model.
func modelSupportsMinutely15(model string) bool {
	m := strings.ToLower(strings.TrimSpace(model))
	if m == "" || m == "best_match" {
		return true
	}
	if strings.HasPrefix(m, "icon") {
		return true
	}
	return false
}

// modelMaxDays returns a conservative maximum number of forecast days per model.
// Defaults to 16 for global/seamless models. Regional high-res models are capped lower.
func modelMaxDays(model string) int {
	switch strings.ToLower(strings.TrimSpace(model)) {
	case "", "best_match":
		return 16
	// DWD ICON family
	case "icon_d2":
		return 2
	case "icon_seamless":
		return 16
	// ECMWF - IFS supports up to 15 days forecast
	case "ecmwf_ifs":
		return 15
	case "ecmwf_aifs025_single":
		return 15
	// NOAA GFS family
	case "gfs_seamless":
		return 16
	// GEM (Canada)
	case "gem_global":
		return 16
	case "gem_regional":
		return 3
	case "gem_seamless":
		return 16
	// MET Norway
	case "metno_nordic":
		return 3
	case "metno_seamless":
		return 16
	// KNMI
	case "knmi_seamless":
		return 16
	// DMI
	case "dmi_seamless":
		return 16
	// UK Met Office
	case "ukmo_seamless":
		return 16
	// JMA / KMA
	case "jma_seamless":
		return 16
	case "kma_seamless":
		return 16
	// Meteo-France
	case "meteofrance_seamless":
		return 16
	// MeteoSwiss
	// Italy ARPAE
	default:
		return 16
	}
}

func parseTimeInLocation(s string, loc *time.Location) (time.Time, error) {
	// Try RFC3339 first (with explicit offset)
	if t, err := time.Parse(time.RFC3339, s); err == nil {
		return t, nil
	}
	// Then try layouts without offset in provided location
	layouts := []string{
		"2006-01-02T15:04:05",
		"2006-01-02T15:04",
		"2006-01-02 15:04:05",
		"2006-01-02 15:04",
		"2006-01-02",
	}
	for _, l := range layouts {
		if t, err := time.ParseInLocation(l, s, loc); err == nil {
			return t, nil
		}
	}
	return time.Time{}, fmt.Errorf("unable to parse time %q in %s", s, loc.String())
}

func parseDateInLocation(s string, loc *time.Location) (time.Time, error) {
	return parseTimeInLocation(s, loc)
}

func round(v float64) float64 { return float64(int(v + 0.5)) }

// EnsembleDayData holds aggregated ensemble statistics for a single day
type EnsembleDayData struct {
	Date            string  `json:"date"`
	TempMaxMean     float64 `json:"tempMaxMean"`
	TempMaxMin      float64 `json:"tempMaxMin"`
	TempMaxMax      float64 `json:"tempMaxMax"`
	TempMinMean     float64 `json:"tempMinMean"`
	TempMinMin      float64 `json:"tempMinMin"`
	TempMinMax      float64 `json:"tempMinMax"`
	PrecipMean      float64 `json:"precipMean"`
	PrecipMin       float64 `json:"precipMin"`
	PrecipMax       float64 `json:"precipMax"`
	RainMean        float64 `json:"rainMean"`
	RainMin         float64 `json:"rainMin"`
	RainMax         float64 `json:"rainMax"`
	SnowMean        float64 `json:"snowMean"`
	SnowMin         float64 `json:"snowMin"`
	SnowMax         float64 `json:"snowMax"`
	SunshineMean    float64 `json:"sunshineMean"`
	SunshineMin     float64 `json:"sunshineMin"`
	SunshineMax     float64 `json:"sunshineMax"`
	WindSpeedMean   float64 `json:"windSpeedMean"`
	WindSpeedMin    float64 `json:"windSpeedMin"`
	WindSpeedMax    float64 `json:"windSpeedMax"`
	WindDirDominant float64 `json:"windDirDominant"`
	DewPointMaxMean float64 `json:"dewPointMaxMean"`
	DewPointMaxMin  float64 `json:"dewPointMaxMin"`
	DewPointMaxMax  float64 `json:"dewPointMaxMax"`
	DewPointMinMean float64 `json:"dewPointMinMean"`
	DewPointMinMin  float64 `json:"dewPointMinMin"`
	DewPointMinMax  float64 `json:"dewPointMinMax"`
	FogHoursMean    float64 `json:"fogHoursMean"`
	FogHoursMin     float64 `json:"fogHoursMin"`
	FogHoursMax     float64 `json:"fogHoursMax"`
	PrecipProb      float64 `json:"precipProb"`
	MemberCount     int     `json:"memberCount"`
}

// EnsembleResponse contains ensemble data for a model
type EnsembleResponse struct {
	Model      string              `json:"model"`
	Label      string              `json:"label"`
	Days       []EnsembleDayData   `json:"days"`
	HourlyMean *EnsembleHourlyData `json:"hourlyMean,omitempty"`
	Plume      *EnsemblePlumeData  `json:"plume,omitempty"`
	Supported  bool                `json:"supported"`
	Error      string              `json:"error,omitempty"`
}

type EnsemblePlumeData struct {
	Time          []int64     `json:"time"`          // Unix timestamps
	Temperature   [][]float64 `json:"temperature"`   // [memberIndex][timeIndex]
	Precipitation [][]float64 `json:"precipitation"` // [memberIndex][timeIndex]
}

// EnsembleHourlyData holds aggregated mean values for hourly ensemble data
type EnsembleHourlyData struct {
	Time            []int64   `json:"time"` // Unix timestamps
	TempMean        []float64 `json:"tempMean"`
	PrecipMean      []float64 `json:"precipMean"`
	RainMean        []float64 `json:"rainMean"`
	SnowMean        []float64 `json:"snowMean"`
	WindSpeedMean   []float64 `json:"windSpeedMean"`
	WindDirDominant []float64 `json:"windDirDominant"`
	CloudCoverMean  []float64 `json:"cloudCoverMean"`
	HumidityMean    []float64 `json:"humidityMean"`
	DewPointMean    []float64 `json:"dewPointMean"`
	PrecipProb      []float64 `json:"precipProb"` // % of members with precip > 0.1mm
	MemberCount     int       `json:"memberCount"`
}

// ensembleRawResponse is used to parse the Open-Meteo Ensemble API response
type ensembleRawResponse struct {
	Latitude  float64                `json:"latitude"`
	Longitude float64                `json:"longitude"`
	Timezone  string                 `json:"timezone"`
	Daily     map[string]interface{} `json:"daily"`
	Hourly    map[string]interface{} `json:"hourly"`
}

// GetEnsembleData fetches ensemble data for a location and model, calculates mean/min/max
func (s *WeatherService) GetEnsembleData(ctx context.Context, lat, lon float64, days int, model string) (*EnsembleResponse, error) {
	// Check if model supports ensemble
	ensembleModel := mapToEnsembleModel(model)
	if ensembleModel == "" {
		return &EnsembleResponse{
			Model:     model,
			Label:     getModelLabel(model),
			Supported: false,
			Error:     "Ensemble not available for this model",
		}, nil
	}

	if days <= 0 {
		days = 14
	}

	cacheKey := fmt.Sprintf("ensemble_%s_%g_%g_%d_v1", ensembleModel, lat, lon, days)
	if cached, ok := s.getFromCache(cacheKey); ok {
		var cachedResult EnsembleResponse
		if err := json.Unmarshal(cached, &cachedResult); err == nil {
			return &cachedResult, nil
		}
	}

	// Build request to ensemble API
	base := "https://ensemble-api.open-meteo.com/v1/ensemble"
	q := url.Values{}
	q.Set("latitude", strconv.FormatFloat(lat, 'f', 6, 64))
	q.Set("longitude", strconv.FormatFloat(lon, 'f', 6, 64))
	q.Set("timezone", "auto")
	if days <= 0 {
		days = 14
	}
	q.Set("forecast_days", strconv.Itoa(days))
	q.Set("models", ensembleModel)

	// Daily parameters we want
	dailyParams := []string{
		"temperature_2m_max", "temperature_2m_min",
		"precipitation_sum", "sunshine_duration",
		"wind_speed_10m_max", "wind_direction_10m_dominant",
		"dew_point_2m_max", "dew_point_2m_min",
	}
	q.Set("daily", strings.Join(dailyParams, ","))

	// Hourly params for fog detection, plume, daily aggregation AND hourly mean calculation
	q.Set("hourly", "visibility,temperature_2m,precipitation,rain,showers,snowfall,cloud_cover,relative_humidity_2m,dew_point_2m,wind_speed_10m,wind_direction_10m")

	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, base+"?"+q.Encode(), nil)

	resp, err := s.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("ensemble API request failed: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		b, _ := io.ReadAll(resp.Body)
		return nil, fmt.Errorf("ensemble API status %d: %s", resp.StatusCode, string(b))
	}

	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, err
	}

	var omResp ensembleRawResponse
	if err := json.Unmarshal(raw, &omResp); err != nil {
		return nil, fmt.Errorf("parse ensemble response: %w", err)
	}

	// Parse the daily data and calculate statistics
	result := &EnsembleResponse{
		Model:     model,
		Label:     getModelLabel(model),
		Supported: true,
	}

	// Get time array
	timeArr, ok := omResp.Daily["time"].([]interface{})
	if !ok {
		return nil, fmt.Errorf("missing time array in ensemble response")
	}

	numDays := len(timeArr)
	result.Days = make([]EnsembleDayData, numDays)

	for i := 0; i < numDays; i++ {
		result.Days[i].Date = fmt.Sprintf("%v", timeArr[i])

		// Temperature Max
		tempMaxValues := extractMemberValues(omResp.Daily, "temperature_2m_max", i)
		if len(tempMaxValues) > 0 {
			result.Days[i].TempMaxMean, result.Days[i].TempMaxMin, result.Days[i].TempMaxMax = calcStats(tempMaxValues)
			result.Days[i].MemberCount = len(tempMaxValues)
		}

		// Temperature Min
		tempMinValues := extractMemberValues(omResp.Daily, "temperature_2m_min", i)
		if len(tempMinValues) > 0 {
			result.Days[i].TempMinMean, result.Days[i].TempMinMin, result.Days[i].TempMinMax = calcStats(tempMinValues)
		}

		// Precipitation
		precipValues := extractMemberValues(omResp.Daily, "precipitation_sum", i)
		if len(precipValues) > 0 {
			result.Days[i].PrecipMean, result.Days[i].PrecipMin, result.Days[i].PrecipMax = calcStats(precipValues)
		}

		// Sunshine (convert from seconds to hours)
		sunshineValues := extractMemberValues(omResp.Daily, "sunshine_duration", i)
		if len(sunshineValues) > 0 {
			for j := range sunshineValues {
				sunshineValues[j] = sunshineValues[j] / 3600.0 // seconds to hours
			}
			result.Days[i].SunshineMean, result.Days[i].SunshineMin, result.Days[i].SunshineMax = calcStats(sunshineValues)
		}

		// Wind speed
		windValues := extractMemberValues(omResp.Daily, "wind_speed_10m_max", i)
		if len(windValues) > 0 {
			result.Days[i].WindSpeedMean, result.Days[i].WindSpeedMin, result.Days[i].WindSpeedMax = calcStats(windValues)
		}

		// Wind direction (use circular mean)
		windDirValues := extractMemberValues(omResp.Daily, "wind_direction_10m_dominant", i)
		if len(windDirValues) > 0 {
			result.Days[i].WindDirDominant = circularMean(windDirValues)
		}

		// Dew point max
		dewMaxValues := extractMemberValues(omResp.Daily, "dew_point_2m_max", i)
		if len(dewMaxValues) > 0 {
			result.Days[i].DewPointMaxMean, result.Days[i].DewPointMaxMin, result.Days[i].DewPointMaxMax = calcStats(dewMaxValues)
		}

		// Dew point min
		dewMinValues := extractMemberValues(omResp.Daily, "dew_point_2m_min", i)
		if len(dewMinValues) > 0 {
			result.Days[i].DewPointMinMean, result.Days[i].DewPointMinMin, result.Days[i].DewPointMinMax = calcStats(dewMinValues)
		}

		// Fog hours (from hourly visibility) - count hours with visibility < 1000m per member
		fogHoursValues := extractHourlyFogHoursPerMember(omResp.Hourly, i, numDays)
		if len(fogHoursValues) > 0 {
			result.Days[i].FogHoursMean, result.Days[i].FogHoursMin, result.Days[i].FogHoursMax = calcStats(fogHoursValues)
		}

		// Rain (sum of rain + showers) per member for the day
		rainValues := extractHourlyRainPerMember(omResp.Hourly, i, numDays)
		if len(rainValues) > 0 {
			result.Days[i].RainMean, result.Days[i].RainMin, result.Days[i].RainMax = calcStats(rainValues)
		}

		// Snow per member for the day
		snowValues := extractHourlySnowPerMember(omResp.Hourly, i, numDays)
		if len(snowValues) > 0 {
			result.Days[i].SnowMean, result.Days[i].SnowMin, result.Days[i].SnowMax = calcStats(snowValues)
		}

		// Precipitation Probability (percentage of members with >= 0.1mm precip)
		precipProb := calculatePrecipProbability(omResp.Daily, i)
		result.Days[i].PrecipProb = precipProb
	}

	// Extract Hourly Plume Data
	plumeTimeArr, ok := omResp.Hourly["time"].([]interface{})
	if ok {
		plume := &EnsemblePlumeData{
			Time:          make([]int64, len(plumeTimeArr)),
			Temperature:   make([][]float64, 0),
			Precipitation: make([][]float64, 0),
		}

		// Parse time in station timezone
		ensembleLoc, locErr := time.LoadLocation(omResp.Timezone)
		if locErr != nil || omResp.Timezone == "" {
			ensembleLoc = time.UTC
		}
		for i, t := range plumeTimeArr {
			if statsStr, ok := t.(string); ok {
				if parsed, err := time.ParseInLocation("2006-01-02T15:04", statsStr, ensembleLoc); err == nil {
					plume.Time[i] = parsed.Unix()
				}
			}
		}

		// Helper to extract a single series (control or member)
		extractSeries := func(key string) []float64 {
			if data, ok := omResp.Hourly[key].([]interface{}); ok {
				series := make([]float64, len(data))
				for i, v := range data {
					if val, ok := v.(float64); ok {
						series[i] = val
					}
				}
				return series
			}
			return nil
		}

		// 1. Control Run (temperature_2m)
		if control := extractSeries("temperature_2m"); control != nil {
			plume.Temperature = append(plume.Temperature, control)
		}

		// 2. Members (temperature_2m_memberXX)
		for m := 1; m <= 99; m++ {
			key := fmt.Sprintf("temperature_2m_member%02d", m)
			if member := extractSeries(key); member != nil {
				plume.Temperature = append(plume.Temperature, member)
			} else {
				break
			}
		}

		// 3. Control Run (precipitation)
		if control := extractSeries("precipitation"); control != nil {
			plume.Precipitation = append(plume.Precipitation, control)
		}

		// 4. Members (precipitation_memberXX)
		for m := 1; m <= 99; m++ {
			key := fmt.Sprintf("precipitation_member%02d", m)
			if member := extractSeries(key); member != nil {
				plume.Precipitation = append(plume.Precipitation, member)
			} else {
				break
			}
		}

		result.Plume = plume
	}

	// Aggregate hourly mean values across all members
	ensembleLoc, locErr := time.LoadLocation(omResp.Timezone)
	if locErr != nil || omResp.Timezone == "" {
		ensembleLoc = time.UTC
	}
	result.HourlyMean = aggregateEnsembleHourlyMean(omResp.Hourly, ensembleLoc)

	if jsonBytes, err := json.Marshal(result); err == nil {
		s.setCache(cacheKey, jsonBytes)
	}

	return result, nil
}

// aggregateEnsembleHourlyMean calculates mean values across all ensemble members for each hour
func aggregateEnsembleHourlyMean(hourly map[string]interface{}, loc *time.Location) *EnsembleHourlyData {
	if hourly == nil {
		return nil
	}

	// Get time array
	timeArr, ok := hourly["time"].([]interface{})
	if !ok || len(timeArr) == 0 {
		return nil
	}

	numHours := len(timeArr)
	result := &EnsembleHourlyData{
		Time:            make([]int64, numHours),
		TempMean:        make([]float64, numHours),
		PrecipMean:      make([]float64, numHours),
		RainMean:        make([]float64, numHours),
		SnowMean:        make([]float64, numHours),
		WindSpeedMean:   make([]float64, numHours),
		WindDirDominant: make([]float64, numHours),
		CloudCoverMean:  make([]float64, numHours),
		HumidityMean:    make([]float64, numHours),
		DewPointMean:    make([]float64, numHours),
		PrecipProb:      make([]float64, numHours),
	}

	// Parse time strings to unix timestamps (station timezone)
	for i, t := range timeArr {
		if timeStr, ok := t.(string); ok {
			if parsed, err := time.ParseInLocation("2006-01-02T15:04", timeStr, loc); err == nil {
				result.Time[i] = parsed.Unix()
			}
		}
	}

	// Helper to extract all member arrays for a parameter
	extractAllMemberArrays := func(baseParam string) [][]float64 {
		var arrays [][]float64
		// Control run
		if arr, ok := hourly[baseParam].([]interface{}); ok {
			series := make([]float64, len(arr))
			for i, v := range arr {
				if val, ok := v.(float64); ok {
					series[i] = val
				}
			}
			arrays = append(arrays, series)
		}
		// Members
		for m := 1; m <= 99; m++ {
			key := fmt.Sprintf("%s_member%02d", baseParam, m)
			arr, ok := hourly[key].([]interface{})
			if !ok {
				break
			}
			series := make([]float64, len(arr))
			for i, v := range arr {
				if val, ok := v.(float64); ok {
					series[i] = val
				}
			}
			arrays = append(arrays, series)
		}
		return arrays
	}

	// Helper to calculate mean at each hour index
	calcMeanAtHour := func(arrays [][]float64, hourIdx int) float64 {
		if len(arrays) == 0 {
			return 0
		}
		sum := 0.0
		count := 0
		for _, arr := range arrays {
			if hourIdx < len(arr) {
				sum += arr[hourIdx]
				count++
			}
		}
		if count == 0 {
			return 0
		}
		return sum / float64(count)
	}

	// Helper to calculate precip probability at each hour (% of members with precip > 0.1mm)
	calcPrecipProbAtHour := func(arrays [][]float64, hourIdx int) float64 {
		if len(arrays) == 0 {
			return 0
		}
		count := 0
		withPrecip := 0
		for _, arr := range arrays {
			if hourIdx < len(arr) {
				count++
				if arr[hourIdx] >= 0.1 {
					withPrecip++
				}
			}
		}
		if count == 0 {
			return 0
		}
		return float64(withPrecip) / float64(count) * 100
	}

	// Helper to calculate dominant wind direction (circular mean)
	calcDominantWindDir := func(arrays [][]float64, hourIdx int) float64 {
		if len(arrays) == 0 {
			return 0
		}
		sinSum := 0.0
		cosSum := 0.0
		count := 0
		for _, arr := range arrays {
			if hourIdx < len(arr) {
				rad := arr[hourIdx] * (3.14159265 / 180)
				sinSum += math.Sin(rad)
				cosSum += math.Cos(rad)
				count++
			}
		}
		if count == 0 {
			return 0
		}
		avgRad := math.Atan2(sinSum/float64(count), cosSum/float64(count))
		deg := avgRad * (180 / 3.14159265)
		if deg < 0 {
			deg += 360
		}
		return deg
	}

	// Extract all member data
	tempArrays := extractAllMemberArrays("temperature_2m")
	precipArrays := extractAllMemberArrays("precipitation")
	rainArrays := extractAllMemberArrays("rain")
	showersArrays := extractAllMemberArrays("showers")
	snowArrays := extractAllMemberArrays("snowfall")
	windSpeedArrays := extractAllMemberArrays("wind_speed_10m")
	windDirArrays := extractAllMemberArrays("wind_direction_10m")
	cloudArrays := extractAllMemberArrays("cloud_cover")
	humidityArrays := extractAllMemberArrays("relative_humidity_2m")
	dewPointArrays := extractAllMemberArrays("dew_point_2m")

	// Set member count
	result.MemberCount = len(tempArrays)

	// Calculate means for each hour
	for h := 0; h < numHours; h++ {
		result.TempMean[h] = calcMeanAtHour(tempArrays, h)
		result.PrecipMean[h] = calcMeanAtHour(precipArrays, h)

		// Rain = rain + showers
		rainMean := calcMeanAtHour(rainArrays, h)
		showersMean := calcMeanAtHour(showersArrays, h)
		result.RainMean[h] = rainMean + showersMean

		result.SnowMean[h] = calcMeanAtHour(snowArrays, h)
		result.WindSpeedMean[h] = calcMeanAtHour(windSpeedArrays, h)
		result.WindDirDominant[h] = calcDominantWindDir(windDirArrays, h)
		result.CloudCoverMean[h] = calcMeanAtHour(cloudArrays, h)
		result.HumidityMean[h] = calcMeanAtHour(humidityArrays, h)
		result.DewPointMean[h] = calcMeanAtHour(dewPointArrays, h)
		result.PrecipProb[h] = calcPrecipProbAtHour(precipArrays, h)
	}

	return result
}

// extractMemberValues extracts all member values for a parameter at a given day index
func extractMemberValues(daily map[string]interface{}, param string, dayIndex int) []float64 {
	var values []float64

	// First check the control run (without member suffix)
	if arr, ok := daily[param].([]interface{}); ok && dayIndex < len(arr) {
		if v, ok := arr[dayIndex].(float64); ok {
			values = append(values, v)
		}
	}

	// Then check all members (member01 to member99)
	for m := 1; m <= 99; m++ {
		key := fmt.Sprintf("%s_member%02d", param, m)
		arr, ok := daily[key].([]interface{})
		if !ok {
			break // No more members
		}
		if dayIndex < len(arr) {
			if v, ok := arr[dayIndex].(float64); ok {
				values = append(values, v)
			}
		}
	}

	return values
}

// extractHourlyFogHoursPerMember counts fog hours (visibility < 1000m) for each ensemble member for a given day
func extractHourlyFogHoursPerMember(hourly map[string]interface{}, dayIndex int, totalDays int) []float64 {
	if hourly == nil {
		log.Printf("[Ensemble] hourly data is nil, cannot extract fog hours")
		return nil
	}

	// Each day has 24 hours
	hoursPerDay := 24
	startHour := dayIndex * hoursPerDay
	endHour := startHour + hoursPerDay

	var fogHoursCounts []float64

	// Helper to count fog hours in an array for the given day
	countFogHours := func(arr []interface{}) float64 {
		if startHour >= len(arr) {
			return 0
		}
		actualEnd := endHour
		if actualEnd > len(arr) {
			actualEnd = len(arr)
		}
		fogCount := 0.0
		for h := startHour; h < actualEnd; h++ {
			if v, ok := arr[h].(float64); ok && v < 1000 {
				fogCount++
			}
		}
		return fogCount
	}

	// Check control run
	if arr, ok := hourly["visibility"].([]interface{}); ok {
		fogHoursCounts = append(fogHoursCounts, countFogHours(arr))
	}

	// Check ensemble members
	for m := 1; m <= 99; m++ {
		key := fmt.Sprintf("visibility_member%02d", m)
		arr, ok := hourly[key].([]interface{})
		if !ok {
			break // No more members
		}
		fogHoursCounts = append(fogHoursCounts, countFogHours(arr))
	}

	return fogHoursCounts
}

// extractHourlyRainPerMember sums hourly rain+showers for each ensemble member for a given day
func extractHourlyRainPerMember(hourly map[string]interface{}, dayIndex int, totalDays int) []float64 {
	if hourly == nil {
		return nil
	}

	hoursPerDay := 24
	startHour := dayIndex * hoursPerDay
	endHour := startHour + hoursPerDay

	// Helper to sum values in an array for the given day
	sumValues := func(arr []interface{}) float64 {
		if startHour >= len(arr) {
			return 0
		}
		actualEnd := endHour
		if actualEnd > len(arr) {
			actualEnd = len(arr)
		}
		sum := 0.0
		for h := startHour; h < actualEnd; h++ {
			if v, ok := arr[h].(float64); ok && v > 0 {
				sum += v
			}
		}
		return sum
	}

	// We need to sum rain + showers for each member
	var rainSums []float64

	// Control run
	rainArr, hasRain := hourly["rain"].([]interface{})
	showersArr, hasShowers := hourly["showers"].([]interface{})
	if hasRain || hasShowers {
		controlSum := 0.0
		if hasRain {
			controlSum += sumValues(rainArr)
		}
		if hasShowers {
			controlSum += sumValues(showersArr)
		}
		rainSums = append(rainSums, controlSum)
	}

	// Ensemble members
	for m := 1; m <= 99; m++ {
		rainKey := fmt.Sprintf("rain_member%02d", m)
		showersKey := fmt.Sprintf("showers_member%02d", m)
		rainMemberArr, hasRainMember := hourly[rainKey].([]interface{})
		showersMemberArr, hasShowersMember := hourly[showersKey].([]interface{})
		if !hasRainMember && !hasShowersMember {
			break // No more members
		}
		memberSum := 0.0
		if hasRainMember {
			memberSum += sumValues(rainMemberArr)
		}
		if hasShowersMember {
			memberSum += sumValues(showersMemberArr)
		}
		rainSums = append(rainSums, memberSum)
	}

	return rainSums
}

// extractHourlySnowPerMember sums hourly snowfall for each ensemble member for a given day
func extractHourlySnowPerMember(hourly map[string]interface{}, dayIndex int, totalDays int) []float64 {
	if hourly == nil {
		return nil
	}

	hoursPerDay := 24
	startHour := dayIndex * hoursPerDay
	endHour := startHour + hoursPerDay

	// Helper to sum values in an array for the given day
	sumValues := func(arr []interface{}) float64 {
		if startHour >= len(arr) {
			return 0
		}
		actualEnd := endHour
		if actualEnd > len(arr) {
			actualEnd = len(arr)
		}
		sum := 0.0
		for h := startHour; h < actualEnd; h++ {
			if v, ok := arr[h].(float64); ok && v > 0 {
				sum += v
			}
		}
		return sum
	}

	var snowSums []float64

	// Control run
	if snowArr, ok := hourly["snowfall"].([]interface{}); ok {
		snowSums = append(snowSums, sumValues(snowArr))
	}

	// Ensemble members
	for m := 1; m <= 99; m++ {
		key := fmt.Sprintf("snowfall_member%02d", m)
		arr, ok := hourly[key].([]interface{})
		if !ok {
			break // No more members
		}
		snowSums = append(snowSums, sumValues(arr))
	}

	return snowSums
}

// calcStats calculates mean, min, and max of a slice
func calcStats(values []float64) (mean, min, max float64) {
	if len(values) == 0 {
		return 0, 0, 0
	}

	sum := 0.0
	min = values[0]
	max = values[0]

	for _, v := range values {
		if v != v { // Check for NaN
			continue
		}

		sum += v
		if v < min {
			min = v
		}
		if v > max {
			max = v
		}
	}

	mean = sum / float64(len(values))
	// Ensure no NaNs in output (e.g. if all values were NaN or len was 0)
	if mean != mean {
		mean = 0
	}
	if min != min {
		min = 0
	}
	if max != max {
		max = 0
	}

	return mean, min, max
}

// circularMean calculates the circular mean of angles in degrees
func circularMean(angles []float64) float64 {
	if len(angles) == 0 {
		return 0
	}

	sinSum := 0.0
	cosSum := 0.0

	for _, a := range angles {
		rad := a * 3.14159265358979323846 / 180.0
		sinSum += sin(rad)
		cosSum += cos(rad)
	}

	meanRad := atan2(sinSum, cosSum)
	meanDeg := meanRad * 180.0 / 3.14159265358979323846

	if meanDeg < 0 {
		meanDeg += 360
	}

	return meanDeg
}

// Simple trig functions to avoid importing math
func sin(x float64) float64 {
	// Taylor series approximation
	x = fmod(x, 2*3.14159265358979323846)
	if x < 0 {
		x += 2 * 3.14159265358979323846
	}
	if x > 3.14159265358979323846 {
		x -= 2 * 3.14159265358979323846
	}

	result := x
	term := x
	for i := 1; i <= 10; i++ {
		term *= -x * x / float64((2*i)*(2*i+1))
		result += term
	}
	return result
}

func cos(x float64) float64 {
	return sin(x + 3.14159265358979323846/2)
}

func atan2(y, x float64) float64 {
	if x > 0 {
		return atan(y / x)
	} else if x < 0 && y >= 0 {
		return atan(y/x) + 3.14159265358979323846
	} else if x < 0 && y < 0 {
		return atan(y/x) - 3.14159265358979323846
	} else if x == 0 && y > 0 {
		return 3.14159265358979323846 / 2
	} else if x == 0 && y < 0 {
		return -3.14159265358979323846 / 2
	}
	return 0
}

func atan(x float64) float64 {
	// Simple atan approximation
	if x > 1 {
		return 3.14159265358979323846/2 - atan(1/x)
	} else if x < -1 {
		return -3.14159265358979323846/2 - atan(1/x)
	}
	result := x
	term := x
	for i := 1; i <= 15; i++ {
		term *= -x * x
		result += term / float64(2*i+1)
	}
	return result
}

func fmod(x, y float64) float64 {
	return x - float64(int(x/y))*y
}

// mapToEnsembleModel maps regular model names to their ensemble equivalents
func mapToEnsembleModel(model string) string {
	switch strings.ToLower(model) {
	case "best_match", "":
		return "icon_seamless" // Default to ICON for Europe
	case "ecmwf_ifs":
		return "ecmwf_ifs025" // ECMWF IFS ensemble
	case "ecmwf_aifs025_single":
		return "ecmwf_aifs025" // ECMWF AIFS has its own ensemble model
	case "gfs_seamless":
		return "gfs_seamless"
	case "icon_seamless", "icon_d2":
		return "icon_seamless"
	case "gem_seamless", "gem_global":
		return "gem_global"
	default:
		return "" // Ensemble not supported
	}
}

// getModelLabel returns a human-readable label for a model
func getModelLabel(model string) string {
	labels := map[string]string{
		"best_match":           "Automatisch",
		"ecmwf_ifs":            "ECMWF IFS",
		"ecmwf_aifs025_single": "ECMWF AIFS",
		"gfs_seamless":         "GFS",
		"icon_seamless":        "ICON",
		"icon_d2":              "ICON-D2",
		"gem_seamless":         "GEM",
		"gem_global":           "GEM",
	}
	if label, ok := labels[model]; ok {
		return label
	}
	return model
}

// calculatePrecipProbability calculates the percentage of members with precipitation >= 0.1mm
func calculatePrecipProbability(daily map[string]interface{}, dayIndex int) float64 {
	memberCount := 0
	wetCount := 0

	// Check control run
	if arr, ok := daily["precipitation_sum"].([]interface{}); ok && dayIndex < len(arr) {
		memberCount++
		if v, ok := arr[dayIndex].(float64); ok && v >= 0.1 {
			wetCount++
		}
	}

	// Check members
	for m := 1; m <= 99; m++ {
		key := fmt.Sprintf("precipitation_sum_member%02d", m)
		arr, ok := daily[key].([]interface{})
		if !ok {
			break
		}
		if dayIndex < len(arr) {
			memberCount++
			if v, ok := arr[dayIndex].(float64); ok && v >= 0.1 {
				wetCount++
			}
		}
	}

	if memberCount == 0 {
		return 0
	}
	return (float64(wetCount) / float64(memberCount)) * 100.0
}
