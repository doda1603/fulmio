package services

import (
	"encoding/json"
	"fmt"
	"log"
	"math"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"
)

const (
	calPastDays    = 45
	calCacheTTL    = 24 * time.Hour
	calErrorTTL    = time.Hour
	calMinHoursDay = 20 // a day with fewer measured hours has no reliable extremes
	calUTCDaySecs  = 86400
	// The correction is measured at the station, and night lows differ a lot
	// over short distances. Farther away it would correct the wrong place.
	calMaxDistanceKm = 15.0
)

// CalibrationSegment is the correction for a range of forecast days: subtract
// BiasMax from the high and BiasMin from the low.
type CalibrationSegment struct {
	From    int     `json:"from"`
	To      int     `json:"to"`
	BiasMax float64 `json:"bias_max"`
	BiasMin float64 `json:"bias_min"`
}

// CalibrationModelScore is a model's recent error at the station.
type CalibrationModelScore struct {
	Model   string  `json:"model"`
	TempMAE float64 `json:"temp_mae"`
	RainMAE float64 `json:"rain_mae"`
}

// CalibrationResult compares the models with a nearby station.
// CalibrationLeadSkill is the blend's mean temperature error at one lead time.
type CalibrationLeadSkill struct {
	Lead    int     `json:"lead"`
	TempMAE float64 `json:"temp_mae"`
}

// CalibrationDayPair is one day's forecast high and the measured one.
type CalibrationDayPair struct {
	Date     string  `json:"date"`
	Forecast float64 `json:"forecast"`
	Measured float64 `json:"measured"`
}

// CalibrationSkill tells how the blended forecast did at the station: the three
// models with the standard weights, without correction, ensembles or user weights.
type CalibrationSkill struct {
	TempMAE    float64                `json:"temp_mae"`
	HighHits   int                    `json:"high_hits"`
	HighDays   int                    `json:"high_days"`
	HitDegrees float64                `json:"hit_degrees"`
	RainHits   int                    `json:"rain_hits"`
	RainDays   int                    `json:"rain_days"`
	Leads      []CalibrationLeadSkill `json:"leads"`
	Recent     []CalibrationDayPair   `json:"recent"`
}

type CalibrationResult struct {
	Available bool                    `json:"available"`
	Pending   bool                    `json:"pending,omitempty"` // first check of the station is running
	Message   string                  `json:"message,omitempty"`
	Station   *StationInfo            `json:"station,omitempty"`
	Days      int                     `json:"days,omitempty"`
	FittedAt  *time.Time              `json:"fitted_at,omitempty"`
	Segments  []CalibrationSegment    `json:"segments,omitempty"`
	Scores    []CalibrationModelScore `json:"scores,omitempty"`
	Skill     *CalibrationSkill       `json:"skill,omitempty"`
}

// CalibrationService compares the models with measurements, per station.
type CalibrationService struct {
	station     *StationService
	sunshine    *SunshineService // shares its previous-runs download code
	now         func() time.Time
	previousURL string
	results     *sunCache[CalibrationResult]
	fits        fitBudget
}

// NewCalibrationService creates the service.
func NewCalibrationService(station *StationService, sunshine *SunshineService) *CalibrationService {
	return &CalibrationService{
		station:     station,
		sunshine:    sunshine,
		now:         time.Now,
		previousURL: sunPreviousURL,
		results:     newSunCache[CalibrationResult](calCacheTTL, calErrorTTL),
	}
}

// Get returns the check of the nearest station without waiting. The first
// request of a station starts it in the background, as the sunshine mix does.
func (s *CalibrationService) Get(lat, lon float64) CalibrationResult {
	current := s.station.GetCurrent(lat, lon)
	if !current.Available || current.Station == nil {
		return CalibrationResult{Message: current.Message}
	}
	station := *current.Station
	result, ok := s.results.peek(strconv.Itoa(station.ID), s.now, func() (CalibrationResult, error) {
		if err := s.fits.take(s.now(), calFitsPerHour); err != nil {
			return CalibrationResult{}, err
		}
		res, err := s.fit(station)
		if err != nil {
			log.Printf("calibration station %s: %v", station.Name, err)
		}
		return res, err
	})
	if !ok {
		return CalibrationResult{Pending: true}
	}
	result.Station = &station
	if station.DistanceKm > calMaxDistanceKm {
		// Farther away neither the correction nor the verdict on the forecast
		// says much about this place. The model scores stay as a rough guide.
		result.Segments = nil
		result.Skill = nil
	}
	return result
}

func (s *CalibrationService) fit(station StationInfo) (CalibrationResult, error) {
	to := s.now().UTC().Truncate(24 * time.Hour)
	from := to.AddDate(0, 0, -calPastDays)
	hours, source, err := s.station.fetchHistory(station.Lat, station.Lon, from, to)
	if err != nil {
		return CalibrationResult{}, fmt.Errorf("station history: %w", err)
	}
	if source == nil || len(hours) == 0 {
		return CalibrationResult{Message: "Keine Messreihe der Station"}, nil
	}

	// The model point is the station itself, so forecast and measurement
	// describe the same place.
	forecast, err := s.fetchPreviousRuns(source.Lat, source.Lon)
	if err != nil {
		return CalibrationResult{}, fmt.Errorf("previous runs: %w", err)
	}
	days := buildCalDays(hours, forecast, source.Lon)
	if len(days) < calMinDays {
		return CalibrationResult{Message: "Noch zu wenige Messtage"}, nil
	}

	fitted := s.now()
	result := CalibrationResult{Available: true, Days: len(days), FittedAt: &fitted}
	for _, group := range calLeadGroups {
		result.Segments = append(result.Segments, CalibrationSegment{
			From:    group.From,
			To:      group.To,
			BiasMax: round1(calCorrection(days, group.Leads, calTargetMax)),
			BiasMin: round1(calCorrection(days, group.Leads, calTargetMin)),
		})
	}
	for _, score := range calModelScores(days) {
		result.Scores = append(result.Scores, CalibrationModelScore{
			Model:   score.Key,
			TempMAE: round1(score.TempMAE),
			RainMAE: round1(score.RainMAE),
		})
	}
	result.Skill = calibrationSkill(calSkillOf(days))
	log.Printf("calibration %s: %d days, %+v", source.StationName, len(days), result.Segments)
	return result, nil
}

// calibrationSkill rounds the skill for the app, nil if no forecast could be judged.
func calibrationSkill(skill calSkill) *CalibrationSkill {
	if skill.HighDays == 0 {
		return nil
	}
	out := &CalibrationSkill{
		TempMAE:    round1(skill.TempMAE),
		HighHits:   skill.HighHits,
		HighDays:   skill.HighDays,
		HitDegrees: calHitDegrees,
		RainHits:   skill.RainHits,
		RainDays:   skill.RainDays,
		Leads:      make([]CalibrationLeadSkill, 0, len(skill.Leads)),
		Recent:     make([]CalibrationDayPair, 0, len(skill.Recent)),
	}
	for _, lead := range skill.Leads {
		out.Leads = append(out.Leads, CalibrationLeadSkill{Lead: lead.Lead, TempMAE: round1(lead.TempMAE)})
	}
	for _, day := range skill.Recent {
		out.Recent = append(out.Recent, CalibrationDayPair{
			// Solar days count from 1970-01-01, so the number is the calendar date.
			Date:     time.Unix(int64(day.Day)*calUTCDaySecs, 0).UTC().Format("2006-01-02"),
			Forecast: round1(day.Forecast),
			Measured: round1(day.Measured),
		})
	}
	return out
}

// calForecast holds the hourly previous-run series: [lead][model][hour].
type calForecast struct {
	Times []time.Time
	Temp  [calMaxLead + 1][][]float64
	Rain  [calMaxLead + 1][][]float64
}

func (s *CalibrationService) fetchPreviousRuns(lat, lon float64) (*calForecast, error) {
	var vars, apiModels []string
	for lead := 1; lead <= calMaxLead; lead++ {
		vars = append(vars,
			fmt.Sprintf("temperature_2m_previous_day%d", lead),
			fmt.Sprintf("precipitation_previous_day%d", lead))
	}
	for _, model := range calModels {
		apiModels = append(apiModels, model.API)
	}
	q := url.Values{}
	q.Set("latitude", strconv.FormatFloat(lat, 'f', 3, 64))
	q.Set("longitude", strconv.FormatFloat(lon, 'f', 3, 64))
	q.Set("timezone", "GMT")
	q.Set("timeformat", "unixtime")
	q.Set("past_days", strconv.Itoa(calPastDays))
	q.Set("forecast_days", "0")
	q.Set("hourly", strings.Join(vars, ","))
	q.Set("models", strings.Join(apiModels, ","))

	var raw struct {
		Hourly map[string]json.RawMessage `json:"hourly"`
	}
	if err := s.sunshine.getJSONHeavy(s.previousURL+"?"+q.Encode(), &raw); err != nil {
		return nil, err
	}
	times, err := decodeSunTimes(raw.Hourly["time"])
	if err != nil {
		return nil, err
	}
	fc := &calForecast{Times: times}
	for lead := 1; lead <= calMaxLead; lead++ {
		fc.Temp[lead] = make([][]float64, len(calModels))
		fc.Rain[lead] = make([][]float64, len(calModels))
		for m, model := range calModels {
			fc.Temp[lead][m] = decodeSunValues(raw.Hourly[fmt.Sprintf("temperature_2m_previous_day%d_%s", lead, model.API)], len(times))
			fc.Rain[lead][m] = decodeSunValues(raw.Hourly[fmt.Sprintf("precipitation_previous_day%d_%s", lead, model.API)], len(times))
		}
	}
	return fc, nil
}

// calDayIndex is the local solar day, so a night is never split at UTC midnight.
func calDayIndex(t time.Time, lon float64) int {
	return int(math.Floor((float64(t.Unix()) + lon/15*3600) / calUTCDaySecs))
}

type calAccum struct {
	max, min, rain float64
	n, nRain       int
}

func (a *calAccum) add(temp, rain float64) {
	if !math.IsNaN(temp) {
		if a.n == 0 || temp > a.max {
			a.max = temp
		}
		if a.n == 0 || temp < a.min {
			a.min = temp
		}
		a.n++
	}
	if !math.IsNaN(rain) {
		a.rain += rain
		a.nRain++
	}
}

func orNaN(v *float64) float64 {
	if v == nil {
		return math.NaN()
	}
	return *v
}

// buildCalDays pairs measured days with the forecasts of the same day, oldest
// first. Days with gaps in the measurements are left out.
func buildCalDays(hours []stationHour, fc *calForecast, lon float64) []calDay {
	measured := map[int]*calAccum{}
	for _, h := range hours {
		day := calDayIndex(h.Time, lon)
		a := measured[day]
		if a == nil {
			a = &calAccum{}
			measured[day] = a
		}
		a.add(orNaN(h.Temperature), orNaN(h.Precipitation))
	}

	forecasts := map[[3]int]*calAccum{} // day, lead, model
	for h, t := range fc.Times {
		day := calDayIndex(t, lon)
		if _, ok := measured[day]; !ok {
			continue
		}
		for lead := 1; lead <= calMaxLead; lead++ {
			for m := range calModels {
				key := [3]int{day, lead, m}
				a := forecasts[key]
				if a == nil {
					a = &calAccum{}
					forecasts[key] = a
				}
				a.add(valueAt(fc.Temp[lead][m], h), valueAt(fc.Rain[lead][m], h))
			}
		}
	}

	dayKeys := make([]int, 0, len(measured))
	for day, a := range measured {
		if a.n >= calMinHoursDay && a.nRain >= calMinHoursDay {
			dayKeys = append(dayKeys, day)
		}
	}
	sort.Ints(dayKeys)

	days := make([]calDay, 0, len(dayKeys))
	for _, day := range dayKeys {
		a := measured[day]
		d := calDay{Day: day, ObsMax: a.max, ObsMin: a.min, ObsRain: a.rain}
		for lead := 1; lead <= calMaxLead; lead++ {
			d.Max[lead] = nanSlice(len(calModels))
			d.Min[lead] = nanSlice(len(calModels))
			d.Rain[lead] = nanSlice(len(calModels))
			for m := range calModels {
				f := forecasts[[3]int{day, lead, m}]
				if f == nil || f.n < calMinHoursDay {
					continue
				}
				d.Max[lead][m], d.Min[lead][m] = f.max, f.min
				if f.nRain >= calMinHoursDay {
					d.Rain[lead][m] = f.rain
				}
			}
		}
		days = append(days, d)
	}
	return days
}

func nanSlice(n int) []float64 {
	out := make([]float64, n)
	for i := range out {
		out[i] = math.NaN()
	}
	return out
}
