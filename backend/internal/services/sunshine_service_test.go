package services

import (
	"encoding/json"
	"errors"
	"math"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

const testLat, testLon = 51.83, 8.15 // Oelde

func TestSolarElevation_noonAndMidnight(t *testing.T) {
	// Midsummer solar noon at 8.15° E is about 11:28 UTC: 90 − 51.83 + 23.44 ≈ 61.6°.
	noon := solarElevationDeg(testLat, testLon, time.Date(2026, 6, 21, 11, 28, 0, 0, time.UTC))
	if math.Abs(noon-61.6) > 0.5 {
		t.Fatalf("noon elevation = %.2f, want ≈ 61.6", noon)
	}
	if e := solarElevationDeg(testLat, testLon, time.Date(2026, 6, 21, 23, 30, 0, 0, time.UTC)); e > -10 {
		t.Fatalf("midnight elevation = %.2f, want well below the horizon", e)
	}
}

func TestSunPossibleFraction_sunrise(t *testing.T) {
	end := time.Date(2026, 6, 21, 12, 0, 0, 0, time.UTC)
	if p := sunPossibleFraction(testLat, testLon, end, time.Hour); p != 1 {
		t.Fatalf("midday possible = %v, want 1", p)
	}
	if p := sunPossibleFraction(testLat, testLon, time.Date(2026, 6, 21, 0, 0, 0, 0, time.UTC), time.Hour); p != 0 {
		t.Fatalf("night possible = %v, want 0", p)
	}
	// Sunrise in Oelde on 29 Oct is about 06:20 UTC: the 06–07 UTC hour is partly possible.
	p := sunPossibleFraction(testLat, testLon, time.Date(2026, 10, 29, 7, 0, 0, 0, time.UTC), time.Hour)
	if p <= 0 || p >= 1 {
		t.Fatalf("sunrise hour possible = %v, want between 0 and 1", p)
	}
}

func TestSunWeightedMean_renormalisesMissing(t *testing.T) {
	m, n := sunWeightedMean([]float64{1, math.NaN(), 0}, []float64{0.5, 0.3, 0.2})
	if n != 2 || math.Abs(m-0.5/0.7) > 1e-9 {
		t.Fatalf("mean = %v (n=%d), want %v (n=2)", m, n, 0.5/0.7)
	}
	if m, n := sunWeightedMean([]float64{math.NaN()}, []float64{1}); n != 0 || !math.IsNaN(m) {
		t.Fatalf("all missing = %v (n=%d)", m, n)
	}
}

func TestSunLeadParams_apply(t *testing.T) {
	p := sunLeadParams{Gamma: 2, Scale: 0.9}
	if v := p.apply(1); math.Abs(v-0.9) > 1e-9 {
		t.Fatalf("full sun = %v, want 0.9", v)
	}
	if v := p.apply(0.5); math.Abs(v-0.225) > 1e-9 {
		t.Fatalf("half = %v, want 0.225", v)
	}
	if v := p.apply(math.NaN()); v != 0 {
		t.Fatalf("NaN = %v, want 0", v)
	}
}

func TestSunNowcastWeight_fadesOverTwoHours(t *testing.T) {
	cases := map[time.Duration]float64{0: 0.6, time.Hour: 0.3, 2 * time.Hour: 0, 3 * time.Hour: 0, -time.Minute: 0.6}
	for lead, want := range cases {
		if got := sunNowcastWeight(lead); math.Abs(got-want) > 1e-9 {
			t.Errorf("weight(%v) = %v, want %v", lead, got, want)
		}
	}
}

// testSunForecast: two days of hourly values from 00:00 UTC; every member says
// full sun in every hour (the mix then sees mean = 1).
func testSunForecast(start time.Time, hours int, members ...int) *sunForecast {
	fc := &sunForecast{Location: time.UTC, TZName: "GMT"}
	fc.Hourly.Values = make([][]float64, len(sunMembers))
	for m := range sunMembers {
		fc.Hourly.Values[m] = make([]float64, hours)
		for h := range fc.Hourly.Values[m] {
			fc.Hourly.Values[m][h] = math.NaN()
		}
	}
	for h := 0; h < hours; h++ {
		fc.Hourly.Time = append(fc.Hourly.Time, start.Add(time.Duration(h+1)*time.Hour))
		for _, m := range members {
			fc.Hourly.Values[m][h] = 3600
		}
	}
	return fc
}

func TestComposeSunshine_measuredThenNowcastThenMix(t *testing.T) {
	day := time.Date(2026, 6, 21, 0, 0, 0, 0, time.UTC)
	now := day.Add(10*time.Hour + 20*time.Minute)
	fc := testSunForecast(day.Add(-time.Hour), 49, 0, 1)
	// Satellite: 10-minute slots from 04:00 to 10:00 UTC, overcast (no sun).
	obs := &sunObservation{Source: sunSatModel, Step: 10 * time.Minute}
	for t0 := day.Add(4 * time.Hour); !t0.After(day.Add(10 * time.Hour)); t0 = t0.Add(10 * time.Minute) {
		obs.Time = append(obs.Time, t0)
		obs.Sunshine = append(obs.Sunshine, 0)
		obs.GHI = append(obs.GHI, 150)
		obs.ClearSky = append(obs.ClearSky, 750)
	}
	cal := defaultSunCalibration()
	r := composeSunshine(testLat, testLon, now, fc, obs, cal)
	if !r.Available || r.ObservedUntil == nil || !r.ObservedUntil.Equal(day.Add(10*time.Hour)) {
		t.Fatalf("result = available %v, observedUntil %v", r.Available, r.ObservedUntil)
	}
	if r.Now == nil || r.Now.SunFraction != 0 || r.Now.ClearSkyIndex == nil || math.Abs(*r.Now.ClearSkyIndex-0.2) > 1e-9 {
		t.Fatalf("now = %+v", r.Now)
	}
	hourAt := func(end time.Time) int {
		for i, t := range r.Hourly.Time {
			if t.Equal(end) {
				return i
			}
		}
		t.Fatalf("hour %v missing", end)
		return -1
	}
	// 09–10 UTC: measured, overcast.
	if i := hourAt(day.Add(10 * time.Hour)); r.Hourly.Sunshine[i] != 0 || r.Hourly.Observed[i] != 1 {
		t.Fatalf("measured hour = %v s, observed %v", r.Hourly.Sunshine[i], r.Hourly.Observed[i])
	}
	// 10–11 UTC: right after the overcast measurement the nowcast pulls the
	// full-sun mix (lead 0: scale 1 → 1.0) down.
	i := hourAt(day.Add(11 * time.Hour))
	if r.Hourly.Sunshine[i] <= 0 || r.Hourly.Sunshine[i] >= 0.8*3600 {
		t.Fatalf("nowcast hour = %v s, want between 0 and 48 min", r.Hourly.Sunshine[i])
	}
	// 13–14 UTC: past the nowcast horizon, the mix alone (lead 0: scale 1 → full hour).
	if i := hourAt(day.Add(14 * time.Hour)); math.Abs(r.Hourly.Sunshine[i]-3600) > 0.1 || r.Hourly.Observed[i] != 0 {
		t.Fatalf("mix hour = %v s, observed %v", r.Hourly.Sunshine[i], r.Hourly.Observed[i])
	}
	// Tomorrow (lead 1: scale 0.95): every possible hour 0.95 of the possible time.
	tomorrow := r.Daily[1]
	if tomorrow.Date != "2026-06-22" || math.Abs(tomorrow.Sunshine-0.95*tomorrow.Possible) > 1 {
		t.Fatalf("tomorrow = %+v, want sunshine = 0.95·possible", tomorrow)
	}
	today := r.Daily[0]
	if today.Date != "2026-06-21" || today.Observed != 0 || today.Sunshine >= today.Possible || today.Models != 2 {
		t.Fatalf("today = %+v", today)
	}
	// Hours, quarters and days add up.
	var hourSum float64
	for i, end := range r.Hourly.Time {
		if !end.After(day) || end.After(day.AddDate(0, 0, 1)) {
			continue
		}
		hourSum += r.Hourly.Sunshine[i]
	}
	if math.Abs(hourSum-today.Sunshine) > 2 {
		t.Fatalf("hours %v s ≠ day %v s", hourSum, today.Sunshine)
	}
	var quarterSum float64
	for i, end := range r.Minutely15.Time {
		if end.After(day.AddDate(0, 0, 1)) {
			break
		}
		quarterSum += r.Minutely15.Sunshine[i]
	}
	if math.Abs(quarterSum-today.Sunshine) > 10 {
		t.Fatalf("quarters %v s ≠ day %v s", quarterSum, today.Sunshine)
	}
	if _, err := json.Marshal(r); err != nil {
		t.Fatalf("result does not marshal: %v", err)
	}
}

func TestComposeSunshine_staleSatelliteIsNotNow(t *testing.T) {
	day := time.Date(2026, 6, 21, 0, 0, 0, 0, time.UTC)
	fc := testSunForecast(day.Add(-time.Hour), 25, 2)
	obs := &sunObservation{Source: sunSatModel, Step: 10 * time.Minute,
		Time: []time.Time{day.Add(8 * time.Hour)}, Sunshine: []float64{600}, GHI: []float64{math.NaN()}, ClearSky: []float64{math.NaN()}}
	r := composeSunshine(testLat, testLon, day.Add(12*time.Hour), fc, obs, defaultSunCalibration())
	if r.Now != nil {
		t.Fatalf("now from a 4-hour-old slot: %+v", r.Now)
	}
	if r.ObservedUntil == nil {
		t.Fatal("observedUntil missing")
	}
}

func TestSpreadOverQuarters_keepsTheHour(t *testing.T) {
	end := time.Date(2026, 6, 21, 12, 0, 0, 0, time.UTC)
	fc := &sunForecast{}
	fc.Min15.Values = make([][]float64, len(sunMembers))
	min15 := map[int64]int{}
	shape := []float64{900, 900, 0, 0} // sun in the first half hour only
	for q := 0; q < 4; q++ {
		qEnd := end.Add(-time.Duration(3-q) * 15 * time.Minute)
		min15[qEnd.Unix()] = q
		fc.Min15.Time = append(fc.Min15.Time, qEnd)
	}
	for m := range sunMembers {
		fc.Min15.Values[m] = []float64{math.NaN(), math.NaN(), math.NaN(), math.NaN()}
	}
	fc.Min15.Values[2] = shape
	q := spreadOverQuarters(testLat, testLon, end, 0.4, fc, min15, sunDefaultWeights)
	if math.Abs((q[0]+q[1]+q[2]+q[3])/4-0.4) > 1e-9 || q[2] != 0 || q[0] <= 0.4 {
		t.Fatalf("quarters = %v, want the 0.4 hour in the first half", q)
	}
	// Without 15-minute data the hour stays flat.
	if q := spreadOverQuarters(testLat, testLon, end.Add(time.Hour), 0.4, fc, min15, sunDefaultWeights); q != [4]float64{0.4, 0.4, 0.4, 0.4} {
		t.Fatalf("flat quarters = %v", q)
	}
}

// testCalSamples: n days × 8 daylight hours; every member forecasts full sun,
// the sun actually shines half of every hour.
func testCalSamples(days int) []sunCalSample {
	var out []sunCalSample
	for d := 0; d < days; d++ {
		for h := 0; h < 8; h++ {
			s := sunCalSample{Day: d, Poss: 1, Obs: 0.5}
			for lead := range s.Fracs {
				s.Fracs[lead] = make([]float64, len(sunMembers))
				for m := range sunMembers {
					s.Fracs[lead][m] = 1
				}
			}
			out = append(out, s)
		}
	}
	return out
}

func TestFitSunCalibration_learnsTheExcess(t *testing.T) {
	cal := fitSunCalibration(testCalSamples(40))
	if !cal.Fitted || cal.Days != 40 {
		t.Fatalf("cal = %+v, want fitted on 40 days", cal)
	}
	for lead, p := range cal.Leads {
		if math.Abs(p.apply(1)-0.5) > 0.051 {
			t.Errorf("lead %d: %+v gives %v for full sun, want ≈ 0.5", lead, p, p.apply(1))
		}
	}
	var sum float64
	for _, w := range cal.Weights {
		sum += w
	}
	if math.Abs(sum-1) > 1e-9 {
		t.Fatalf("weights sum to %v", sum)
	}
}

func TestFitSunCalibration_fewDaysKeepDefaults(t *testing.T) {
	cal := fitSunCalibration(testCalSamples(10))
	if cal.Fitted || cal.Leads != sunDefaultLeads {
		t.Fatalf("cal = %+v, want defaults", cal)
	}
}

func TestDecodeSunValues_nullAndMissing(t *testing.T) {
	v := decodeSunValues(json.RawMessage(`[1.5,null,3]`), 4)
	if v[0] != 1.5 || !math.IsNaN(v[1]) || v[2] != 3 || !math.IsNaN(v[3]) {
		t.Fatalf("values = %v", v)
	}
	if v := decodeSunValues(nil, 2); !math.IsNaN(v[0]) || !math.IsNaN(v[1]) {
		t.Fatalf("absent = %v", v)
	}
}

func TestSunCache_sharesLoadsAndCachesErrors(t *testing.T) {
	now := time.Date(2026, 10, 29, 12, 0, 0, 0, time.UTC)
	clock := func() time.Time { return now }
	c := newSunCache[int](time.Minute, 10*time.Second)
	var calls atomic.Int32
	release := make(chan struct{})
	load := func() (int, error) {
		calls.Add(1)
		<-release
		return 7, nil
	}
	var wg sync.WaitGroup
	for i := 0; i < 5; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if v, _ := c.get("k", clock, load); v != 7 {
				t.Errorf("value = %d", v)
			}
		}()
	}
	time.Sleep(20 * time.Millisecond)
	close(release)
	wg.Wait()
	if calls.Load() != 1 {
		t.Fatalf("loads = %d, want 1", calls.Load())
	}

	failing := func() (int, error) { calls.Add(1); return 0, errors.New("down") }
	if _, err := c.get("e", clock, failing); err == nil {
		t.Fatal("want error")
	}
	if _, err := c.get("e", clock, failing); err == nil || calls.Load() != 2 {
		t.Fatalf("cached error: err=%v loads=%d", err, calls.Load())
	}
	now = now.Add(11 * time.Second)
	_, _ = c.get("e", clock, failing)
	if calls.Load() != 3 {
		t.Fatalf("error not retried after errTTL: loads=%d", calls.Load())
	}
}

func TestSunCache_peekStartsLoadInBackground(t *testing.T) {
	now := time.Date(2026, 10, 29, 12, 0, 0, 0, time.UTC)
	clock := func() time.Time { return now }
	c := newSunCache[int](time.Minute, time.Minute)
	done := make(chan struct{})
	if _, ok := c.peek("k", clock, func() (int, error) { defer close(done); return 3, nil }); ok {
		t.Fatal("first peek must not have a value")
	}
	<-done
	time.Sleep(5 * time.Millisecond)
	if v, ok := c.peek("k", clock, func() (int, error) { return 0, errors.New("unused") }); !ok || v != 3 {
		t.Fatalf("second peek = %d, %v", v, ok)
	}
}
