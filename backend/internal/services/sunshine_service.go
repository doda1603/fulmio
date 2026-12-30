package services

import (
	"context"
	"encoding/json"
	"errors"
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

// SunshineService builds the sunshine product of the weather app: what the
// satellite measured so far today, a short nowcast from it, and the
// calibrated multi-model mix (sunshine_math.go) for the next 16 days. The mix
// parameters are refitted once a day per 0.5° cell from the last 45 days of
// forecasts (Open-Meteo previous runs) and satellite measurements.

const (
	sunForecastURL  = "https://api.open-meteo.com/v1/forecast"
	sunSatelliteURL = "https://satellite-api.open-meteo.com/v1/archive"
	sunPreviousURL  = "https://previous-runs-api.open-meteo.com/v1/forecast"
	sunUserAgent    = "Fulmio/1.0 (weather sunshine)"

	// DWD SIS from MTG: 10-minutely, about 20 minutes behind real time.
	sunSatModel = "dwd_sis_europe_africa_v4"
	// Outside its area Open-Meteo picks another satellite (MSG, Himawari).
	sunSatFallbackModel = "satellite_radiation_seamless"

	sunForecastDays   = 16
	sunForecastTTL    = 30 * time.Minute
	sunObservationTTL = 5 * time.Minute
	sunCalibrationTTL = 24 * time.Hour
	sunErrorTTL       = 2 * time.Minute
	sunCalErrorTTL    = time.Hour
	sunCalPastDays    = 45
	sunCacheMax       = 512

	// Open-Meteo answers 429 "Too many concurrent requests" when one IP has
	// too many requests open; five new places at once were enough (December
	// 2026). The 45-day archive reads of the calibrations (sunshine and
	// station) therefore take one of these slots, the light reads for a
	// page view do not wait for them.
	sunHeavySlots = 2
	// A 429 says "not now", not "broken": the next visit may try again.
	sunBusyErrTTL = 5 * time.Minute
	// Longest wait a Retry-After header may ask for.
	sunRetryAfterMax = 30 * time.Second

	// Satellite data older than this does not describe "now".
	sunObsMaxAge = 75 * time.Minute
	// The last measured stretch that sets the nowcast and "now".
	sunNowWindow = 30 * time.Minute
	// Days of 15-minute values in the result (today and the next two).
	sunMinutelyDays = 3

	sunMicroStep = 5 * time.Minute
)

// SunshineResult is the point JSON for the app. Sunshine values are seconds of
// sunshine in the interval that ends at the time stamp (Open-Meteo convention).
type SunshineResult struct {
	Available     bool                    `json:"available"`
	Message       string                  `json:"message,omitempty"`
	Timezone      string                  `json:"timezone,omitempty"`
	IssuedAt      time.Time               `json:"issuedAt"`
	ObservedUntil *time.Time              `json:"observedUntil,omitempty"`
	Satellite     string                  `json:"satellite,omitempty"`
	Now           *SunshineNow            `json:"now,omitempty"`
	Hourly        SunshineSeries          `json:"hourly"`
	Minutely15    SunshineSeries          `json:"minutely15"`
	Daily         []SunshineDay           `json:"daily"`
	Calibration   SunshineCalibrationInfo `json:"calibration"`
}

// SunshineSeries holds interval sums. Observed is the measured share (0–1) of
// each interval, Possible the seconds the sun is high enough for sunshine.
type SunshineSeries struct {
	Time     []time.Time `json:"time"`
	Sunshine []float64   `json:"sunshine"`
	Possible []float64   `json:"possible"`
	Observed []float64   `json:"observed"`
}

// SunshineDay is one local calendar day.
type SunshineDay struct {
	Date     string  `json:"date"`
	Sunshine float64 `json:"sunshine"` // seconds
	Observed float64 `json:"observed"` // seconds of it that were measured
	Possible float64 `json:"possible"` // seconds
	Models   int     `json:"models"`   // models in the mix (most in any hour)
}

// SunshineNow describes the sky of the last measured half hour.
type SunshineNow struct {
	Time        time.Time `json:"time"`        // end of the latest satellite slot
	SunFraction float64   `json:"sunFraction"` // share of it with sunshine
	// ClearSkyIndex is the measured global radiation over the clear-sky value
	// (≈ 1 clear, ≈ 0.2–0.4 overcast); nil without clear-sky data.
	ClearSkyIndex *float64 `json:"clearSkyIndex,omitempty"`
}

// SunshineCalibrationInfo says how the mix was set up for this area.
type SunshineCalibrationInfo struct {
	Fitted  bool            `json:"fitted"`
	Days    int             `json:"days"`
	Models  []string        `json:"models"`
	Weights []float64       `json:"weights"`
	Leads   []sunLeadParams `json:"leads"`
}

// sunSeriesSet holds one Open-Meteo block per member (NaN = missing).
type sunSeriesSet struct {
	Time   []time.Time
	Values [][]float64 // index: sunMembers
}

type sunForecast struct {
	Location *time.Location
	TZName   string
	Hourly   sunSeriesSet
	Min15    sunSeriesSet
}

type sunObservation struct {
	Source   string
	Step     time.Duration
	Time     []time.Time // interval ends
	Sunshine []float64   // seconds, NaN = missing
	GHI      []float64   // W/m²
	ClearSky []float64   // W/m²
}

// SunshineService fetches, caches and combines the parts.
type SunshineService struct {
	client       *http.Client
	now          func() time.Time
	forecastURL  string
	satelliteURL string
	previousURL  string

	forecasts    *sunCache[*sunForecast]
	observations *sunCache[*sunObservation]
	calibrations *sunCache[sunCalibration]
	fits         fitBudget

	heavy chan struct{}       // slots for archive reads, see sunHeavySlots
	sleep func(time.Duration) // waits between retries; tests replace it
}

// sunHeavyBackoff are the waits before the retries of an archive read.
var sunHeavyBackoff = []time.Duration{2 * time.Second, 5 * time.Second, 15 * time.Second}

// NewSunshineService creates the service.
func NewSunshineService() *SunshineService {
	s := &SunshineService{
		client:       &http.Client{Timeout: 30 * time.Second},
		now:          time.Now,
		forecastURL:  sunForecastURL,
		satelliteURL: sunSatelliteURL,
		previousURL:  sunPreviousURL,
		heavy:        make(chan struct{}, sunHeavySlots),
		sleep:        time.Sleep,
	}
	s.forecasts = newSunCache[*sunForecast](sunForecastTTL, sunErrorTTL)
	s.observations = newSunCache[*sunObservation](sunObservationTTL, sunErrorTTL)
	s.calibrations = newSunCache[sunCalibration](sunCalibrationTTL, sunCalErrorTTL)
	return s
}

// Known reports whether a point is answered from memory, without asking Open-Meteo.
func (s *SunshineService) Known(lat, lon float64) bool {
	return s.forecasts.has(pointCacheKey(lat, lon), s.now)
}

// GetSunshine returns the sunshine product for a point. Without forecast data
// it reports Available=false; satellite and calibration failures only degrade it.
func (s *SunshineService) GetSunshine(lat, lon float64) SunshineResult {
	key := pointCacheKey(lat, lon)
	type part[T any] struct {
		v   T
		err error
	}
	fcCh := make(chan part[*sunForecast], 1)
	obsCh := make(chan part[*sunObservation], 1)
	go func() {
		v, err := s.forecasts.get(key, s.now, func() (*sunForecast, error) { return s.fetchForecast(lat, lon) })
		fcCh <- part[*sunForecast]{v, err}
	}()
	go func() {
		v, err := s.observations.get(key, s.now, func() (*sunObservation, error) { return s.fetchObservation(lat, lon) })
		obsCh <- part[*sunObservation]{v, err}
	}()
	// The fit takes two large downloads: the first request of a cell starts it
	// and gets the defaults, later ones the fitted mix.
	clat, clon := sunCalCell(lat, lon)
	calibration, ok := s.calibrations.peek(fmt.Sprintf("%.2f,%.2f", clat, clon), s.now, func() (sunCalibration, error) {
		if err := s.fits.take(s.now(), sunFitsPerHour); err != nil {
			return sunCalibration{}, err
		}
		cal, err := s.fitCalibration(clat, clon)
		if err != nil {
			log.Printf("sunshine calibration cell %.2f,%.2f: %v", clat, clon, err)
		}
		return cal, err
	})
	if !ok || calibration.Weights == nil {
		calibration = defaultSunCalibration()
	}
	fc, obs := <-fcCh, <-obsCh

	now := s.now()
	if fc.err != nil || fc.v == nil {
		if fc.err != nil {
			log.Printf("sunshine forecast lat=%.3f lon=%.3f: %v", lat, lon, fc.err)
		}
		return SunshineResult{Available: false, Message: "Sonnenprognose momentan nicht verfügbar", IssuedAt: now}
	}
	if obs.err != nil {
		log.Printf("sunshine satellite lat=%.3f lon=%.3f: %v", lat, lon, obs.err)
	}
	return composeSunshine(lat, lon, now, fc.v, obs.v, calibration)
}

// sunCalCell is the centre of the 0.5° cell the point lies in.
func sunCalCell(lat, lon float64) (float64, float64) {
	return math.Floor(lat*2)/2 + 0.25, math.Floor(lon*2)/2 + 0.25
}

// composeSunshine builds the result on a 5-minute grid: measured steps take the
// satellite value, the steps after the last measurement blend its sun fraction
// into the mix (sunNowcastWeight), the rest is the mix. Hours are spread over
// their quarters by the models' 15-minute values.
func composeSunshine(lat, lon float64, now time.Time, fc *sunForecast, obs *sunObservation, cal sunCalibration) SunshineResult {
	loc := fc.Location
	if loc == nil {
		loc = time.UTC
	}
	res := SunshineResult{
		Available: true,
		Timezone:  fc.TZName,
		IssuedAt:  now.UTC(),
		Daily:     []SunshineDay{},
		Calibration: SunshineCalibrationInfo{
			Fitted:  cal.Fitted,
			Days:    cal.Days,
			Models:  append([]string(nil), sunMembers...),
			Weights: roundAll(cal.Weights, 3),
			Leads:   cal.Leads[:],
		},
	}
	if len(fc.Hourly.Time) == 0 {
		res.Available = false
		res.Message = "Keine Sonnenprognose für diesen Ort"
		return res
	}

	// Satellite slots by end time; "now" from the last measured half hour.
	type slot struct{ sun, ghi, clr float64 }
	slots := map[int64]slot{}
	var obsUntil time.Time
	var obsStep time.Duration
	if obs != nil && obs.Step > 0 {
		obsStep = obs.Step
		for i, t := range obs.Time {
			if math.IsNaN(obs.Sunshine[i]) {
				continue
			}
			slots[t.Unix()] = slot{obs.Sunshine[i], valueAt(obs.GHI, i), valueAt(obs.ClearSky, i)}
			if t.After(obsUntil) {
				obsUntil = t
			}
		}
		res.Satellite = obs.Source
	}
	persist := math.NaN()
	if !obsUntil.IsZero() {
		u := obsUntil.UTC()
		res.ObservedUntil = &u
		if now.Sub(obsUntil) <= sunObsMaxAge {
			var sun, upSec, ghi, clr float64
			for t := obsUntil; t.After(obsUntil.Add(-sunNowWindow)); t = t.Add(-obsStep) {
				sl, ok := slots[t.Unix()]
				if !ok {
					continue
				}
				if solarElevationDeg(lat, lon, t.Add(-obsStep/2)) > sunMinElevationDeg {
					upSec += obsStep.Seconds()
				}
				sun += sl.sun
				if !math.IsNaN(sl.ghi) && !math.IsNaN(sl.clr) {
					ghi += sl.ghi
					clr += sl.clr
				}
			}
			// With the sun up for less than a third of the window there is nothing to judge.
			if upSec >= sunNowWindow.Seconds()/3 {
				persist = math.Min(1, sun/upSec)
				nowInfo := &SunshineNow{Time: u, SunFraction: round3(persist)}
				if clr > 50 {
					k := round3(ghi / clr)
					nowInfo.ClearSkyIndex = &k
				}
				res.Now = nowInfo
			}
		}
	}
	observedAt := func(t time.Time) (float64, bool) {
		if obsStep == 0 {
			return 0, false
		}
		end := time.Unix(int64(math.Ceil(float64(t.Unix())/obsStep.Seconds()))*int64(obsStep.Seconds()), 0)
		sl, ok := slots[end.Unix()]
		if !ok {
			return 0, false
		}
		return math.Min(1, sl.sun/obsStep.Seconds()), true
	}

	min15 := map[int64]int{}
	for i, t := range fc.Min15.Time {
		min15[t.Unix()] = i
	}
	todayY, todayM, todayD := now.In(loc).Date()
	today := time.Date(todayY, todayM, todayD, 0, 0, 0, 0, loc)
	minutelyEnd := today.AddDate(0, 0, sunMinutelyDays)

	type dayAcc struct {
		sun, obs, poss float64
		models         int
	}
	days := map[string]*dayAcc{}
	var dayOrder []string

	for h, end := range fc.Hourly.Time {
		start := end.Add(-time.Hour)
		poss := sunPossibleFraction(lat, lon, end, time.Hour)
		fracs := make([]float64, len(sunMembers))
		for m := range sunMembers {
			fracs[m] = sunFraction(valueAt(fc.Hourly.Values[m], h), 3600, poss)
		}
		mean, n := sunWeightedMean(fracs, cal.Weights)
		lead := localDayDiff(today, start.Add(time.Nanosecond).In(loc))
		mix := cal.lead(lead).apply(mean)

		quarterFrac := spreadOverQuarters(lat, lon, end, mix, fc, min15, cal.Weights)

		var hSun, hPoss, hObs float64
		var qSun, qPoss, qObs float64
		for k := 0; k < 12; k++ {
			stepEnd := start.Add(time.Duration(k+1) * sunMicroStep)
			mid := stepEnd.Add(-sunMicroStep / 2)
			up := solarElevationDeg(lat, lon, mid) > sunMinElevationDeg
			var value float64
			measured := false
			if v, ok := observedAt(mid); ok {
				value, measured = v, true
			} else if up {
				value = quarterFrac[k/3]
				if !math.IsNaN(persist) && mid.After(obsUntil) {
					w := sunNowcastWeight(mid.Sub(obsUntil))
					value = w*persist + (1-w)*value
				}
			}
			sec := value * sunMicroStep.Seconds()
			possSec := 0.0
			if up {
				possSec = sunMicroStep.Seconds()
			}
			obsShare := 0.0
			if measured {
				obsShare = 1
			}
			hSun += sec
			hPoss += possSec
			hObs += obsShare
			qSun += sec
			qPoss += possSec
			qObs += obsShare

			date := mid.In(loc).Format("2006-01-02")
			d := days[date]
			if d == nil {
				d = &dayAcc{}
				days[date] = d
				dayOrder = append(dayOrder, date)
			}
			d.sun += sec
			d.poss += possSec
			if measured {
				d.obs += sec
			}
			if up && n > d.models {
				d.models = n
			}

			if (k+1)%3 == 0 {
				if !stepEnd.After(minutelyEnd) && stepEnd.After(today) {
					res.Minutely15.Time = append(res.Minutely15.Time, stepEnd.UTC())
					res.Minutely15.Sunshine = append(res.Minutely15.Sunshine, round1(qSun))
					res.Minutely15.Possible = append(res.Minutely15.Possible, qPoss)
					res.Minutely15.Observed = append(res.Minutely15.Observed, round3(qObs/3))
				}
				qSun, qPoss, qObs = 0, 0, 0
			}
		}
		res.Hourly.Time = append(res.Hourly.Time, end.UTC())
		res.Hourly.Sunshine = append(res.Hourly.Sunshine, round1(hSun))
		res.Hourly.Possible = append(res.Hourly.Possible, hPoss)
		res.Hourly.Observed = append(res.Hourly.Observed, round3(hObs/12))
	}

	// Only whole days: the first hour's interval starts the evening before.
	first := fc.Hourly.Time[0].Add(-time.Hour).In(loc)
	last := fc.Hourly.Time[len(fc.Hourly.Time)-1].In(loc)
	for _, date := range dayOrder {
		day, _ := time.ParseInLocation("2006-01-02", date, loc)
		if day.Before(first) || day.AddDate(0, 0, 1).After(last) {
			continue
		}
		d := days[date]
		res.Daily = append(res.Daily, SunshineDay{
			Date: date, Sunshine: round1(d.sun), Observed: round1(d.obs), Possible: d.poss, Models: d.models,
		})
	}
	return res
}

// spreadOverQuarters turns the hour's sun fraction into fractions for its four
// quarters, shaped like the models' 15-minute values and keeping the hour's sum.
func spreadOverQuarters(lat, lon float64, end time.Time, mix float64, fc *sunForecast, min15 map[int64]int, weights []float64) [4]float64 {
	out := [4]float64{mix, mix, mix, mix}
	if mix <= 0 {
		return out
	}
	var raw, poss [4]float64
	var sumRaw, sumPoss float64
	for q := 0; q < 4; q++ {
		qEnd := end.Add(-time.Duration(3-q) * 15 * time.Minute)
		i, ok := min15[qEnd.Unix()]
		if !ok {
			return out
		}
		poss[q] = sunPossibleFraction(lat, lon, qEnd, 15*time.Minute)
		fracs := make([]float64, len(sunMembers))
		for m := range sunMembers {
			fracs[m] = sunFraction(valueAt(fc.Min15.Values[m], i), 900, poss[q])
		}
		mean, n := sunWeightedMean(fracs, weights)
		if n == 0 {
			return out
		}
		raw[q] = mean
		sumRaw += mean * poss[q]
		sumPoss += poss[q]
	}
	if sumPoss == 0 || sumRaw/sumPoss < 0.02 {
		return out
	}
	meanRaw := sumRaw / sumPoss
	target := mix * sumPoss
	var got float64
	for q := range out {
		out[q] = math.Min(1, mix*raw[q]/meanRaw)
		got += out[q] * poss[q]
	}
	if got > 0 && math.Abs(got-target) > 1e-9 {
		k := target / got
		for q := range out {
			out[q] = math.Min(1, out[q]*k)
		}
	}
	return out
}

// sunFraction is a member's sunshine (seconds in an interval of length sec)
// relative to what the sun's height allows.
func sunFraction(v, sec, poss float64) float64 {
	if math.IsNaN(v) || poss <= 0 {
		return math.NaN()
	}
	return math.Max(0, math.Min(1, v/(sec*poss)))
}

func localDayDiff(today, t time.Time) int {
	y, m, d := t.Date()
	day := time.Date(y, m, d, 0, 0, 0, 0, today.Location())
	return int(math.Round(day.Sub(today).Hours() / 24))
}

func valueAt(v []float64, i int) float64 {
	if i < 0 || i >= len(v) {
		return math.NaN()
	}
	return v[i]
}

func round1(v float64) float64 { return math.Round(v*10) / 10 }

func roundAll(v []float64, digits int) []float64 {
	p := math.Pow(10, float64(digits))
	out := make([]float64, len(v))
	for i, x := range v {
		out[i] = math.Round(x*p) / p
	}
	return out
}

// --- fetching ---------------------------------------------------------------

func (s *SunshineService) fetchForecast(lat, lon float64) (*sunForecast, error) {
	q := url.Values{}
	q.Set("latitude", strconv.FormatFloat(lat, 'f', 4, 64))
	q.Set("longitude", strconv.FormatFloat(lon, 'f', 4, 64))
	q.Set("timezone", "auto")
	q.Set("timeformat", "unixtime")
	q.Set("forecast_days", strconv.Itoa(sunForecastDays))
	q.Set("hourly", "sunshine_duration")
	q.Set("minutely_15", "sunshine_duration")
	q.Set("past_minutely_15", "96")
	q.Set("forecast_minutely_15", strconv.Itoa(96*sunMinutelyDays))
	q.Set("models", strings.Join(sunMembers, ","))

	var raw struct {
		Timezone   string                     `json:"timezone"`
		Hourly     map[string]json.RawMessage `json:"hourly"`
		Minutely15 map[string]json.RawMessage `json:"minutely_15"`
	}
	if err := s.getJSON(s.forecastURL+"?"+q.Encode(), &raw); err != nil {
		return nil, err
	}
	loc, err := time.LoadLocation(raw.Timezone)
	if err != nil {
		loc = time.UTC
	}
	fc := &sunForecast{Location: loc, TZName: raw.Timezone}
	if fc.Hourly, err = decodeSunMembers(raw.Hourly, "sunshine_duration"); err != nil {
		return nil, fmt.Errorf("hourly: %w", err)
	}
	if len(raw.Minutely15) > 0 {
		if fc.Min15, err = decodeSunMembers(raw.Minutely15, "sunshine_duration"); err != nil {
			log.Printf("sunshine minutely_15: %v", err)
			fc.Min15 = sunSeriesSet{}
		}
	}
	if len(fc.Hourly.Time) == 0 {
		return nil, errors.New("no hourly data")
	}
	return fc, nil
}

// fetchObservation loads the satellite sunshine of yesterday and today in its
// native steps. Outside the MTG product it falls back to Open-Meteo's choice.
func (s *SunshineService) fetchObservation(lat, lon float64) (*sunObservation, error) {
	obs, err := s.fetchSatellite(lat, lon, sunSatModel, 1, 1, true)
	if err == nil && obs.hasValues() {
		return obs, nil
	}
	fallback, err2 := s.fetchSatellite(lat, lon, sunSatFallbackModel, 1, 1, false)
	if err2 != nil {
		if err != nil {
			return nil, err
		}
		return nil, err2
	}
	return fallback, nil
}

func (o *sunObservation) hasValues() bool {
	for _, v := range o.Sunshine {
		if !math.IsNaN(v) {
			return true
		}
	}
	return false
}

func (s *SunshineService) fetchSatellite(lat, lon float64, model string, pastDays, forecastDays int, radiation bool) (*sunObservation, error) {
	vars := "sunshine_duration"
	if radiation {
		vars += ",shortwave_radiation,shortwave_radiation_clear_sky"
	}
	q := url.Values{}
	q.Set("latitude", strconv.FormatFloat(lat, 'f', 4, 64))
	q.Set("longitude", strconv.FormatFloat(lon, 'f', 4, 64))
	q.Set("timezone", "GMT")
	q.Set("timeformat", "unixtime")
	q.Set("past_days", strconv.Itoa(pastDays))
	q.Set("forecast_days", strconv.Itoa(forecastDays))
	q.Set("hourly", vars)
	q.Set("models", model)
	q.Set("temporal_resolution", "native")

	get := s.getJSON
	if pastDays > 2 {
		// The 45-day archive of the calibration, not the last day for "now"
		get = s.getJSONHeavy
	}
	var raw struct {
		Hourly map[string]json.RawMessage `json:"hourly"`
	}
	if err := get(s.satelliteURL+"?"+q.Encode(), &raw); err != nil {
		return nil, err
	}
	times, err := decodeSunTimes(raw.Hourly["time"])
	if err != nil {
		return nil, err
	}
	obs := &sunObservation{Source: model, Time: times}
	obs.Sunshine = decodeSunValues(raw.Hourly["sunshine_duration"], len(times))
	obs.GHI = decodeSunValues(raw.Hourly["shortwave_radiation"], len(times))
	obs.ClearSky = decodeSunValues(raw.Hourly["shortwave_radiation_clear_sky"], len(times))
	if len(times) >= 2 {
		obs.Step = times[1].Sub(times[0])
	}
	if obs.Step <= 0 || obs.Step > time.Hour {
		return nil, fmt.Errorf("satellite %s: unexpected step %v", model, obs.Step)
	}
	return obs, nil
}

// fitCalibration fits the mix for a cell from the last 45 days.
func (s *SunshineService) fitCalibration(lat, lon float64) (sunCalibration, error) {
	vars := []string{"sunshine_duration"}
	for d := 1; d <= sunMaxLead; d++ {
		vars = append(vars, fmt.Sprintf("sunshine_duration_previous_day%d", d))
	}
	q := url.Values{}
	q.Set("latitude", strconv.FormatFloat(lat, 'f', 2, 64))
	q.Set("longitude", strconv.FormatFloat(lon, 'f', 2, 64))
	q.Set("timezone", "GMT")
	q.Set("timeformat", "unixtime")
	q.Set("past_days", strconv.Itoa(sunCalPastDays))
	q.Set("forecast_days", "0")
	q.Set("hourly", strings.Join(vars, ","))
	q.Set("models", strings.Join(sunMembers, ","))

	var raw struct {
		Hourly map[string]json.RawMessage `json:"hourly"`
	}
	if err := s.getJSONHeavy(s.previousURL+"?"+q.Encode(), &raw); err != nil {
		return sunCalibration{}, fmt.Errorf("previous runs: %w", err)
	}
	times, err := decodeSunTimes(raw.Hourly["time"])
	if err != nil {
		return sunCalibration{}, err
	}
	var fc [sunMaxLead + 1][][]float64
	for lead, v := range vars {
		fc[lead] = make([][]float64, len(sunMembers))
		for m, member := range sunMembers {
			fc[lead][m] = decodeSunValues(raw.Hourly[v+"_"+member], len(times))
		}
	}

	obs, err := s.fetchSatellite(lat, lon, sunSatModel, sunCalPastDays, 0, false)
	if err == nil && !obs.hasValues() {
		obs, err = s.fetchSatellite(lat, lon, sunSatFallbackModel, sunCalPastDays, 0, false)
	}
	if err != nil {
		return sunCalibration{}, fmt.Errorf("satellite: %w", err)
	}
	cal := fitSunCalibration(buildSunCalSamples(lat, lon, times, fc, obs))
	log.Printf("sunshine calibration cell %.2f,%.2f: %d days, fitted=%v, leads=%v", lat, lon, cal.Days, cal.Fitted, cal.Leads)
	return cal, nil
}

// buildSunCalSamples pairs every daylight hour's member forecasts with the
// satellite sunshine summed over the same hour (nil when a slot is missing).
func buildSunCalSamples(lat, lon float64, times []time.Time, fc [sunMaxLead + 1][][]float64, obs *sunObservation) []sunCalSample {
	slots := map[int64]float64{}
	for i, t := range obs.Time {
		slots[t.Unix()] = obs.Sunshine[i]
	}
	perHour := int(time.Hour / obs.Step)
	var samples []sunCalSample
	for h, end := range times {
		poss := sunPossibleFraction(lat, lon, end, time.Hour)
		if poss <= 0 {
			continue
		}
		measured := 0.0
		for k := 0; k < perHour; k++ {
			v, ok := slots[end.Add(-time.Duration(k)*obs.Step).Unix()]
			if !ok || math.IsNaN(v) {
				measured = math.NaN()
				break
			}
			measured += v
		}
		s := sunCalSample{
			// Local solar day, so a day's daylight hours never straddle two indices.
			Day:  int(math.Floor((float64(end.Unix()) + lon/15*3600) / 86400)),
			Poss: poss,
			Obs:  math.Min(poss, measured/3600),
		}
		for lead := range fc {
			s.Fracs[lead] = make([]float64, len(sunMembers))
			for m := range sunMembers {
				s.Fracs[lead][m] = sunFraction(valueAt(fc[lead][m], h), 3600, poss)
			}
		}
		samples = append(samples, s)
	}
	return samples
}

// getJSON fetches and decodes u; network errors, 429 and 5xx get one retry.
// It serves page views, so it does not wait long.
func (s *SunshineService) getJSON(u string, out any) error {
	body, retry, err := s.get(u)
	if err != nil && retry {
		s.sleep(time.Second)
		body, _, err = s.get(u)
	}
	if err != nil {
		return err
	}
	return json.Unmarshal(body, out)
}

// getJSONHeavy fetches an archive read (45 days of previous runs or satellite
// data) in one of the sunHeavySlots. It runs in the background, so it retries
// with growing waits, and it keeps its slot while waiting: a busy Open-Meteo
// gets fewer requests from here, not more.
func (s *SunshineService) getJSONHeavy(u string, out any) error {
	s.heavy <- struct{}{}
	defer func() { <-s.heavy }()

	body, retry, err := s.get(u)
	for _, wait := range sunHeavyBackoff {
		if err == nil || !retry {
			break
		}
		var status *openMeteoStatusError
		if errors.As(err, &status) && status.RetryAfter > wait {
			wait = status.RetryAfter
		}
		log.Printf("open-meteo archive read: %v; retry in %v", err, wait)
		s.sleep(wait)
		body, retry, err = s.get(u)
	}
	if err != nil {
		return err
	}
	return json.Unmarshal(body, out)
}

// openMeteoStatusError is an answer other than 200.
type openMeteoStatusError struct {
	Status     int
	RetryAfter time.Duration // from the header, at most sunRetryAfterMax
	Body       string
}

func (e *openMeteoStatusError) Error() string {
	return fmt.Sprintf("HTTP %d: %s", e.Status, e.Body)
}

// isOpenMeteoBusy reports a 429 anywhere in the chain of err.
func isOpenMeteoBusy(err error) bool {
	var status *openMeteoStatusError
	return errors.As(err, &status) && status.Status == http.StatusTooManyRequests
}

// retryAfter reads a Retry-After header in seconds; a date or junk counts as none.
func retryAfter(header string) time.Duration {
	secs, err := strconv.Atoi(strings.TrimSpace(header))
	if err != nil || secs <= 0 {
		return 0
	}
	return time.Duration(min(secs, int(sunRetryAfterMax/time.Second))) * time.Second
}

func (s *SunshineService) get(u string) (body []byte, retry bool, err error) {
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, false, err
	}
	req.Header.Set("User-Agent", sunUserAgent)
	resp, err := s.client.Do(req)
	if err != nil {
		return nil, true, err
	}
	defer resp.Body.Close()
	body, err = io.ReadAll(io.LimitReader(resp.Body, 16<<20))
	if err != nil {
		return nil, true, err
	}
	if resp.StatusCode != http.StatusOK {
		retry = resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode >= 500
		return nil, retry, &openMeteoStatusError{
			Status:     resp.StatusCode,
			RetryAfter: retryAfter(resp.Header.Get("Retry-After")),
			Body:       truncate(string(body), 200),
		}
	}
	return body, false, nil
}

// decodeSunMembers reads "<variable>_<member>" series of an Open-Meteo block.
func decodeSunMembers(block map[string]json.RawMessage, variable string) (sunSeriesSet, error) {
	times, err := decodeSunTimes(block["time"])
	if err != nil {
		return sunSeriesSet{}, err
	}
	set := sunSeriesSet{Time: times, Values: make([][]float64, len(sunMembers))}
	for m, member := range sunMembers {
		set.Values[m] = decodeSunValues(block[variable+"_"+member], len(times))
	}
	return set, nil
}

func decodeSunTimes(raw json.RawMessage) ([]time.Time, error) {
	var unix []int64
	if err := json.Unmarshal(raw, &unix); err != nil {
		return nil, fmt.Errorf("time: %w", err)
	}
	out := make([]time.Time, len(unix))
	for i, u := range unix {
		out[i] = time.Unix(u, 0).UTC()
	}
	return out, nil
}

// decodeSunValues reads a nullable number array; absent or null entries are NaN.
func decodeSunValues(raw json.RawMessage, n int) []float64 {
	out := make([]float64, n)
	for i := range out {
		out[i] = math.NaN()
	}
	if len(raw) == 0 {
		return out
	}
	var vals []*float64
	if err := json.Unmarshal(raw, &vals); err != nil {
		return out
	}
	for i := 0; i < n && i < len(vals); i++ {
		if vals[i] != nil {
			out[i] = *vals[i]
		}
	}
	return out
}

// --- cache ------------------------------------------------------------------

// sunCache keeps one value per key; concurrent callers of a missing key share
// one load. Failures are cached for errTTL so a broken upstream is not hammered.
type sunCache[T any] struct {
	ttl, errTTL time.Duration

	mu      sync.Mutex
	entries map[string]*sunCacheItem[T]
}

type sunCacheItem[T any] struct {
	ready chan struct{}
	val   T
	err   error
	at    time.Time
}

func newSunCache[T any](ttl, errTTL time.Duration) *sunCache[T] {
	return &sunCache[T]{ttl: ttl, errTTL: errTTL, entries: map[string]*sunCacheItem[T]{}}
}

// ttlFor is how long a load result stays: a 429 at most sunBusyErrTTL, so a
// calibration that met a busy Open-Meteo does not keep the defaults for an hour.
// The same goes for a place that found too many waiting for Nominatim.
func (c *sunCache[T]) ttlFor(err error) time.Duration {
	switch {
	case err == nil:
		return c.ttl
	case isOpenMeteoBusy(err), errors.Is(err, errNominatimBusy):
		return min(c.errTTL, sunBusyErrTTL)
	default:
		return c.errTTL
	}
}

func (c *sunCache[T]) get(key string, now func() time.Time, load func() (T, error)) (T, error) {
	c.mu.Lock()
	if it, ok := c.entries[key]; ok {
		select {
		case <-it.ready:
			ttl := c.ttlFor(it.err)
			if now().Sub(it.at) < ttl {
				c.mu.Unlock()
				return it.val, it.err
			}
		default:
			c.mu.Unlock()
			<-it.ready
			return it.val, it.err
		}
	}
	if len(c.entries) >= sunCacheMax {
		for k, it := range c.entries {
			select {
			case <-it.ready:
				if now().Sub(it.at) >= c.ttlFor(it.err) {
					delete(c.entries, k)
				}
			default:
			}
		}
		if len(c.entries) >= sunCacheMax {
			c.entries = map[string]*sunCacheItem[T]{}
		}
	}
	it := &sunCacheItem[T]{ready: make(chan struct{})}
	c.entries[key] = it
	c.mu.Unlock()

	// Everyone else asking for this key waits for it.ready: a panic in load
	// must become an error, or they would wait forever.
	var val T
	err := safe.Do("sunshine load "+key, func() (err error) {
		val, err = load()
		return err
	})
	it.val, it.err, it.at = val, err, now()
	close(it.ready)
	return val, err
}

// has reports whether the key can be answered without loading, or is loading.
func (c *sunCache[T]) has(key string, now func() time.Time) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	it, ok := c.entries[key]
	if !ok {
		return false
	}
	select {
	case <-it.ready:
		return now().Sub(it.at) < c.ttlFor(it.err)
	default:
		return true
	}
}

// peek returns a fresh, successful value without waiting. Otherwise it starts
// the load in the background (unless one runs) and reports ok=false; an
// expired value is still returned while its replacement loads.
func (c *sunCache[T]) peek(key string, now func() time.Time, load func() (T, error)) (val T, ok bool) {
	c.mu.Lock()
	it, exists := c.entries[key]
	if exists {
		select {
		case <-it.ready:
			ttl := c.ttlFor(it.err)
			if now().Sub(it.at) < ttl {
				c.mu.Unlock()
				return it.val, it.err == nil
			}
			val, ok = it.val, it.err == nil
		default:
			c.mu.Unlock()
			return val, false
		}
	}
	c.mu.Unlock()
	go func() { _, _ = c.get(key, now, load) }()
	return val, ok
}
