package services

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"fulmio/backend/internal/i18n"
	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
	"fulmio/backend/internal/safe"
)

const (
	widgetCacheTTL      = 10 * time.Minute
	widgetConsensusTTL  = 30 * time.Minute
	widgetErrorTTL      = 2 * time.Minute
	widgetForecastHours = 12
	widgetForecastDays  = 6
	widgetDefaultModel  = "best_match"
	widgetForecastURL   = "https://api.open-meteo.com/v1/forecast"
	widgetBodyLimit     = 1 << 20
)

// WidgetData is the short summary for a homescreen widget.
type WidgetData struct {
	Place       string       `json:"place"`
	Temperature *float64     `json:"temperature"`
	High        *float64     `json:"high"`
	Low         *float64     `json:"low"`
	RainChance  *float64     `json:"rain_chance"`
	Code        *int         `json:"code"`
	IsDay       bool         `json:"is_day"`
	Condition   string       `json:"condition,omitempty"`
	Summary     string       `json:"summary"`
	Warning     string       `json:"warning,omitempty"`
	Hours       []WidgetHour `json:"hours"`
	Days        []WidgetDay  `json:"days"`
	UpdatedAt   string       `json:"updated_at"`

	warning *WeatherWarning // the one behind Warning, before it has a language
}

// WidgetHour is one hour of the preview, Time is local to the place.
type WidgetHour struct {
	Time        string   `json:"time"`
	Temperature *float64 `json:"temperature"`
	Code        *int     `json:"code"`
	RainChance  *float64 `json:"rain_chance"`
	IsDay       bool     `json:"is_day"`
}

// WidgetDay is one day of the preview, the first one is today.
type WidgetDay struct {
	Date       string   `json:"date"`
	High       *float64 `json:"high"`
	Low        *float64 `json:"low"`
	Code       *int     `json:"code"`
	RainChance *float64 `json:"rain_chance"`
}

type widgetFavorites interface {
	GetPrimaryFavorite(userID string) (*models.Favorite, error)
}

type widgetUsers interface {
	GetUserByID(id string) (*models.User, error)
}

type widgetWeights interface {
	Get(userID string, latKey, lonKey int) (*models.ConsensusWeightsRow, error)
}

type widgetCalibration interface {
	Get(lat, lon float64) CalibrationResult
}

// WidgetService builds the widget summary of a user's primary favorite. The
// current values and hours come from the user's weather model, high, low and
// rain chance from the consensus of the app.
type WidgetService struct {
	favorites   widgetFavorites
	users       widgetUsers
	weights     widgetWeights
	warnings    *WeatherWarningsService
	meteoalarm  *MeteoalarmService
	calibration widgetCalibration
	client      *http.Client
	forecastURL string
	ensembleURL string
	now         func() time.Time
	cache       *sunCache[WidgetData]
	consensus   *sunCache[consensusInputs]
}

// NewWidgetService creates the service.
func NewWidgetService(favorites widgetFavorites, users widgetUsers, weights widgetWeights, warnings *WeatherWarningsService, meteoalarm *MeteoalarmService, calibration widgetCalibration) *WidgetService {
	return &WidgetService{
		favorites:   favorites,
		users:       users,
		weights:     weights,
		warnings:    warnings,
		meteoalarm:  meteoalarm,
		calibration: calibration,
		client:      &http.Client{Timeout: 10 * time.Second},
		forecastURL: widgetForecastURL,
		ensembleURL: consensusEnsembleURL,
		now:         time.Now,
		cache:       newSunCache[WidgetData](widgetCacheTTL, widgetErrorTTL),
		consensus:   newSunCache[consensusInputs](widgetConsensusTTL, widgetErrorTTL),
	}
}

// ForUser returns the summary. A user without a favorite gets a hint instead
// of an error, so the widget can show it.
func (s *WidgetService) ForUser(userID string) (WidgetData, error) {
	model, say := s.preferences(userID)
	fav, err := s.favorites.GetPrimaryFavorite(userID)
	if err != nil {
		return WidgetData{}, err
	}
	if fav == nil {
		return WidgetData{Place: say("Kein Standardort"), Summary: say("Bitte in der App einen Favoriten speichern.")}, nil
	}
	key := pointCacheKey(fav.Latitude, fav.Longitude) + "|" + model
	data, err := s.cache.get(key, s.now, func() (WidgetData, error) { return s.buildWithFallback(fav, model) })
	if err != nil {
		return WidgetData{}, err
	}
	// The cache is shared per point; weights, the name of a favorite and the language belong to one user.
	data = s.withConsensus(data, userID, fav)
	if data.Condition != "" {
		data.Condition = say(data.Condition)
	}
	if data.warning != nil {
		data.Warning = widgetWarning(say, *data.warning)
	}
	data.Summary = widgetSummary(say, data)
	data.Place = fav.GetDisplayName()
	return data, nil
}

// preferences are the weather model and the language of a user, the usual ones if they are unknown.
func (s *WidgetService) preferences(userID string) (string, i18n.Say) {
	model, say := widgetDefaultModel, i18n.In(models.DefaultLanguage)
	if s.users == nil {
		return model, say
	}
	user, err := s.users.GetUserByID(userID)
	if err != nil {
		log.Printf("widget user: %v", err)
		return model, say
	}
	if user == nil {
		return model, say
	}
	if user.WeatherModel != "" {
		model = user.WeatherModel
	}
	return model, i18n.In(user.Language)
}

// buildWithFallback keeps the widget alive when a stored model is not offered anymore.
func (s *WidgetService) buildWithFallback(fav *models.Favorite, model string) (WidgetData, error) {
	data, err := s.build(fav, model)
	if err != nil && model != widgetDefaultModel {
		log.Printf("widget model %s: %v", model, err)
		return s.build(fav, widgetDefaultModel)
	}
	return data, err
}

func (s *WidgetService) getJSON(baseURL string, q url.Values, target any) error {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, baseURL+"?"+q.Encode(), nil)
	if err != nil {
		return err
	}
	resp, err := s.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("forecast: HTTP %d", resp.StatusCode)
	}
	return json.NewDecoder(io.LimitReader(resp.Body, widgetBodyLimit)).Decode(target)
}

func (s *WidgetService) build(fav *models.Favorite, model string) (WidgetData, error) {
	q := url.Values{}
	q.Set("latitude", widgetCoordinate(fav.Latitude))
	q.Set("longitude", widgetCoordinate(fav.Longitude))
	q.Set("current", "temperature_2m,weather_code,is_day")
	q.Set("hourly", "temperature_2m,weather_code,precipitation_probability,is_day")
	q.Set("daily", "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max")
	q.Set("models", model)
	q.Set("forecast_hours", strconv.Itoa(widgetForecastHours))
	q.Set("forecast_days", strconv.Itoa(widgetForecastDays))
	q.Set("timezone", "auto")

	var raw struct {
		Current struct {
			Temperature *float64 `json:"temperature_2m"`
			Code        *float64 `json:"weather_code"`
			IsDay       *float64 `json:"is_day"`
		} `json:"current"`
		Hourly struct {
			Time        []string   `json:"time"`
			Temperature []*float64 `json:"temperature_2m"`
			Code        []*float64 `json:"weather_code"`
			Rain        []*float64 `json:"precipitation_probability"`
			IsDay       []*float64 `json:"is_day"`
		} `json:"hourly"`
		Daily struct {
			Time []string   `json:"time"`
			Code []*float64 `json:"weather_code"`
			High []*float64 `json:"temperature_2m_max"`
			Low  []*float64 `json:"temperature_2m_min"`
			Rain []*float64 `json:"precipitation_probability_max"`
		} `json:"daily"`
	}
	if err := s.getJSON(s.forecastURL, q, &raw); err != nil {
		return WidgetData{}, err
	}

	data := WidgetData{
		Temperature: raw.Current.Temperature,
		High:        widgetValueAt(raw.Daily.High, 0),
		Low:         widgetValueAt(raw.Daily.Low, 0),
		RainChance:  widgetValueAt(raw.Daily.Rain, 0),
		Code:        widgetCode(raw.Current.Code),
		IsDay:       widgetIsDay(raw.Current.IsDay),
		Hours:       make([]WidgetHour, 0, len(raw.Hourly.Time)),
		Days:        make([]WidgetDay, 0, len(raw.Daily.Time)),
		UpdatedAt:   s.now().UTC().Format(time.RFC3339),
	}
	for i, t := range raw.Hourly.Time {
		data.Hours = append(data.Hours, WidgetHour{
			Time:        t,
			Temperature: widgetValueAt(raw.Hourly.Temperature, i),
			Code:        widgetCode(widgetValueAt(raw.Hourly.Code, i)),
			RainChance:  widgetValueAt(raw.Hourly.Rain, i),
			IsDay:       widgetIsDay(widgetValueAt(raw.Hourly.IsDay, i)),
		})
	}
	for i, t := range raw.Daily.Time {
		data.Days = append(data.Days, WidgetDay{
			Date:       t,
			High:       widgetValueAt(raw.Daily.High, i),
			Low:        widgetValueAt(raw.Daily.Low, i),
			Code:       widgetCode(widgetValueAt(raw.Daily.Code, i)),
			RainChance: widgetValueAt(raw.Daily.Rain, i),
		})
	}
	if data.Code != nil {
		data.Condition = weatherCodeText(*data.Code)
	}

	warnings, err := warningsForFavorite(s.warnings, s.meteoalarm, fav)
	if err != nil {
		log.Printf("widget warnings: %v", err)
	} else if len(warnings) > 0 {
		w := mostSevereWarning(warnings)
		data.warning = &w
	}
	return data, nil
}

// consensusDays computes the consensus of a user for a place. The returned
// function gives one date, ok=false outside the forecast.
func (s *WidgetService) consensusDays(userID string, fav *models.Favorite) (func(date string) (consensusDay, bool), error) {
	inputs, err := s.consensus.get(pointCacheKey(fav.Latitude, fav.Longitude), s.now, func() (consensusInputs, error) {
		return s.loadConsensus(fav)
	})
	if err != nil {
		return nil, err
	}
	terrain := consensusTerrain(fav.Latitude, fav.Longitude, inputs.elevation)
	custom := s.customWeights(userID, fav)
	corrections := s.corrections(fav)

	return func(date string) (consensusDay, bool) {
		index := slices.Index(inputs.dates, date)
		if index < 0 {
			return consensusDay{}, false
		}
		weights, correction := consensusTerrainWeights[terrain], calibrationSegmentFor(corrections, index+1)
		// The correction is only checked for the standard mix, as in the app.
		if segment := customSegmentFor(custom, index+1); segment != nil {
			weights, correction = consensusFractions(segment.Weights), nil
		}
		return inputs.day(index, terrain, weights, correction), true
	}, nil
}

// DayConsensus returns the consensus of one date for the morning report.
func (s *WidgetService) DayConsensus(userID string, fav *models.Favorite, date string) (DayConsensus, error) {
	days, err := s.consensusDays(userID, fav)
	if err != nil {
		return DayConsensus{}, err
	}
	day, ok := days(date)
	if !ok {
		return DayConsensus{}, fmt.Errorf("consensus: no values for %s", date)
	}
	return DayConsensus{High: day.high, Low: day.low, RainChance: day.rain}, nil
}

// withConsensus puts the consensus over the values of the single model. Without
// it the widget keeps those. Days is copied, the cache shares it between users.
func (s *WidgetService) withConsensus(data WidgetData, userID string, fav *models.Favorite) WidgetData {
	consensus, err := s.consensusDays(userID, fav)
	if err != nil {
		log.Printf("widget consensus: %v", err)
		return data
	}

	days := make([]WidgetDay, len(data.Days))
	copy(days, data.Days)
	for i := range days {
		day, ok := consensus(days[i].Date)
		if !ok {
			continue
		}
		if day.high != nil {
			days[i].High = day.high
		}
		if day.low != nil {
			days[i].Low = day.low
		}
		if day.rain != nil {
			days[i].RainChance = day.rain
		}
	}
	data.Days = days
	if len(days) > 0 {
		data.High, data.Low, data.RainChance = days[0].High, days[0].Low, days[0].RainChance
	}
	return data
}

func (s *WidgetService) loadConsensus(fav *models.Favorite) (consensusInputs, error) {
	var inputs consensusInputs
	var controlErr error
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		controlErr = safe.Do("widget control runs", func() error { return s.fetchControlRuns(fav, &inputs) })
	}()
	for i, model := range consensusEnsembleModels {
		wg.Add(1)
		go func() {
			defer wg.Done()
			defer safe.Recover("widget ensemble " + model) // the app also goes on without it
			run, err := s.fetchEnsembleRun(fav, model)
			if err != nil {
				// The app also goes on with the main run of this model.
				log.Printf("widget ensemble %s: %v", model, err)
				return
			}
			inputs.ensemble[i] = run
		}()
	}
	wg.Wait()
	return inputs, controlErr
}

func (s *WidgetService) customWeights(userID string, fav *models.Favorite) []models.ConsensusWeightSegment {
	if s.weights == nil {
		return nil
	}
	latKey, lonKey := repository.CoordKeys(fav.Latitude, fav.Longitude)
	row, err := s.weights.Get(userID, latKey, lonKey)
	if err != nil {
		log.Printf("widget weights: %v", err)
		return nil
	}
	return models.SegmentsFromRow(row)
}

func (s *WidgetService) corrections(fav *models.Favorite) []CalibrationSegment {
	if s.calibration == nil {
		return nil
	}
	result := s.calibration.Get(fav.Latitude, fav.Longitude)
	if !result.Available {
		return nil
	}
	return result.Segments
}

func widgetValueAt(values []*float64, i int) *float64 {
	if i < len(values) {
		return values[i]
	}
	return nil
}

func widgetCode(value *float64) *int {
	if value == nil {
		return nil
	}
	code := int(*value)
	return &code
}

func widgetIsDay(value *float64) bool {
	return value != nil && *value != 0
}

func widgetSummary(say i18n.Say, d WidgetData) string {
	parts := make([]string, 0, 3)
	if d.Condition != "" {
		parts = append(parts, d.Condition)
	}
	if d.Low != nil && d.High != nil {
		parts = append(parts, say("%.0f bis %.0f°", *d.Low, *d.High))
	}
	if d.RainChance != nil {
		parts = append(parts, say("Regen %.0f %%", *d.RainChance))
	}
	return strings.Join(parts, " · ")
}

// widgetWarning names a warning in few words. The DWD writes German only, its hazards have a name in
// every language.
func widgetWarning(say i18n.Say, w WeatherWarning) string {
	w = w.spoken(say)
	if hazard := warningHazard(w); hazard != "" && warningOnlyGerman(say, w) {
		return say(hazard)
	}
	if event := strings.TrimSpace(w.Event); event != "" {
		return event
	}
	return w.Headline
}

// weatherCodeText names the WMO codes Open-Meteo uses.
func weatherCodeText(code int) string {
	switch {
	case code == 0:
		return i18n.Mark("klar")
	case code <= 2:
		return i18n.Mark("heiter bis wolkig")
	case code == 3:
		return i18n.Mark("bedeckt")
	case code <= 48:
		return i18n.Mark("Nebel")
	case code <= 57:
		return i18n.Mark("Nieselregen")
	case code <= 67:
		return i18n.Mark("Regen")
	case code <= 77:
		return i18n.Mark("Schnee")
	case code <= 82:
		return i18n.Mark("Regenschauer")
	case code <= 86:
		return i18n.Mark("Schneeschauer")
	}
	return i18n.Mark("Gewitter")
}
