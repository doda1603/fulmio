package services

import (
	"math"
	"math/rand"
	"testing"
	"time"
)

// syntheticDays builds a record where all models share a bias plus noise.
func syntheticDays(n int, seed int64, bias func(day int) float64, noise float64) []calDay {
	rng := rand.New(rand.NewSource(seed))
	days := make([]calDay, 0, n)
	for i := 0; i < n; i++ {
		obsMax := 12 + 6*math.Sin(float64(i)/5)
		obsMin := obsMax - 7
		d := calDay{ObsMax: obsMax, ObsMin: obsMin, ObsRain: 1}
		for lead := 1; lead <= calMaxLead; lead++ {
			d.Max[lead] = make([]float64, 3)
			d.Min[lead] = make([]float64, 3)
			d.Rain[lead] = make([]float64, 3)
			for m := 0; m < 3; m++ {
				e := rng.NormFloat64() * noise
				d.Max[lead][m] = obsMax + bias(i) + e
				d.Min[lead][m] = obsMin + bias(i) + e
				d.Rain[lead][m] = 1
			}
		}
		days = append(days, d)
	}
	return days
}

func constantBias(v float64) func(int) float64 {
	return func(int) float64 { return v }
}

func TestCalBlendSkipsMissingModels(t *testing.T) {
	got := calBlend([]float64{10, math.NaN(), 20})
	if want := (10*0.5 + 20*0.15) / 0.65; math.Abs(got-want) > 1e-9 {
		t.Fatalf("got %v, want %v", got, want)
	}
	if !math.IsNaN(calBlend([]float64{math.NaN(), math.NaN(), math.NaN()})) {
		t.Fatal("no data must stay NaN")
	}
}

func TestCalBiasShrinksAndCaps(t *testing.T) {
	days := syntheticDays(45, 1, constantBias(0.8), 0)
	want := 0.8 * calWindowDays / (calWindowDays + calBiasShrink)
	if got := calBias(days, []int{1}, calTargetMin); math.Abs(got-want) > 1e-9 {
		t.Fatalf("got %v, want %v", got, want)
	}

	hot := syntheticDays(45, 1, constantBias(5), 0)
	if got := calBias(hot, []int{1}, calTargetMax); got != calBiasCap {
		t.Fatalf("a large bias must hit the cap, got %v", got)
	}
	if got := calBias(nil, []int{1}, calTargetMax); got != 0 {
		t.Fatalf("no days, no bias, got %v", got)
	}
}

func TestCalBiasLooksOnlyAtTheNewestDays(t *testing.T) {
	// Warm for 30 days, then cold: the older days must not count.
	days := syntheticDays(45, 1, func(i int) float64 {
		if i < 24 {
			return 1
		}
		return -1
	}, 0)
	if got := calBias(days, []int{1}, calTargetMax); got >= 0 {
		t.Fatalf("got %v, want a negative bias", got)
	}
}

func TestCalCorrectionKeepsAStableBias(t *testing.T) {
	days := syntheticDays(45, 2, constantBias(1), 0.3)
	if got := calCorrection(days, []int{1}, calTargetMin); got < 0.5 {
		t.Fatalf("a stable bias must be corrected, got %v", got)
	}
}

func TestCalCorrectionRejectsAnUnstableBias(t *testing.T) {
	// The sign changes every few days: a past mean predicts nothing.
	unstable := func(i int) float64 {
		if i%8 < 4 {
			return 2
		}
		return -2
	}
	days := syntheticDays(45, 3, unstable, 0.3)
	if got := calCorrection(days, []int{1}, calTargetMin); got != 0 {
		t.Fatalf("an unstable bias must stay uncorrected, got %v", got)
	}
}

func TestCalCorrectionIgnoresPureNoise(t *testing.T) {
	corrected := 0
	for seed := int64(0); seed < 20; seed++ {
		if calCorrection(syntheticDays(45, seed, constantBias(0), 1), []int{1}, calTargetMax) != 0 {
			corrected++
		}
	}
	if corrected > 5 {
		t.Fatalf("%d of 20 unbiased records got a correction", corrected)
	}
}

func TestCalCorrectionNeedsEnoughDays(t *testing.T) {
	days := syntheticDays(calMinDays-1, 1, constantBias(1), 0)
	if got := calCorrection(days, []int{1}, calTargetMin); got != 0 {
		t.Fatalf("got %v", got)
	}
}

func TestCalModelScores(t *testing.T) {
	days := syntheticDays(30, 5, constantBias(0), 0)
	for i := range days {
		for lead := 1; lead <= calMaxLead; lead++ {
			days[i].Max[lead][0] += 0.5
			days[i].Max[lead][2] += 2
		}
	}
	scores := calModelScores(days)
	if len(scores) != 3 || scores[0].Key != "auto" {
		t.Fatalf("got %+v", scores)
	}
	if scores[1].TempMAE >= scores[0].TempMAE || scores[0].TempMAE >= scores[2].TempMAE {
		t.Fatalf("scores out of order: %+v", scores)
	}
}

func TestBuildCalDays(t *testing.T) {
	start := time.Date(2026, 10, 1, 0, 0, 0, 0, time.UTC)
	value := func(v float64) *float64 { return &v }

	var hours []stationHour
	fc := &calForecast{}
	for lead := 1; lead <= calMaxLead; lead++ {
		fc.Temp[lead] = make([][]float64, 3)
		fc.Rain[lead] = make([][]float64, 3)
	}
	for h := 0; h < 48; h++ {
		at := start.Add(time.Duration(h) * time.Hour)
		fc.Times = append(fc.Times, at)
		for lead := 1; lead <= calMaxLead; lead++ {
			for m := 0; m < 3; m++ {
				fc.Temp[lead][m] = append(fc.Temp[lead][m], 10+float64(h%24)/2+float64(m))
				fc.Rain[lead][m] = append(fc.Rain[lead][m], 0.1)
			}
		}
		// Day 2 has only 12 measured hours and must be dropped.
		if h >= 24 && h%2 == 1 {
			continue
		}
		hours = append(hours, stationHour{Time: at, Temperature: value(5 + float64(h%24)), Precipitation: value(0.5)})
	}

	days := buildCalDays(hours, fc, 0)
	if len(days) != 1 {
		t.Fatalf("got %d days, want 1", len(days))
	}
	d := days[0]
	if d.ObsMax != 28 || d.ObsMin != 5 || math.Abs(d.ObsRain-12) > 1e-9 {
		t.Fatalf("measured day %+v", d)
	}
	if d.Max[1][0] != 21.5 || d.Min[1][2] != 12 || math.Abs(d.Rain[3][1]-2.4) > 1e-9 {
		t.Fatalf("forecast day max=%v min=%v rain=%v", d.Max[1], d.Min[1], d.Rain[3])
	}
}

func TestCalDayIndexUsesLocalSolarDay(t *testing.T) {
	// 23:30 UTC at 15°E is already 00:30 local solar time.
	late := time.Date(2026, 10, 1, 23, 30, 0, 0, time.UTC)
	early := time.Date(2026, 10, 2, 0, 30, 0, 0, time.UTC)
	if calDayIndex(late, 15) != calDayIndex(early, 15) {
		t.Fatal("both moments lie on the same local day")
	}
	if calDayIndex(late, 0) == calDayIndex(early, 0) {
		t.Fatal("at 0° they lie on different days")
	}
}

func TestCalSkillJudgesTheBlendForTheNextDay(t *testing.T) {
	// Every model is 1 °C too warm for tomorrow and 3 °C too warm a week ahead.
	days := syntheticDays(30, 7, constantBias(0), 0)
	for i := range days {
		days[i].Day = 20000 + i
		for m := 0; m < 3; m++ {
			days[i].Max[1][m] += 1
			days[i].Min[1][m] += 1
			days[i].Max[7][m] += 3
			days[i].Min[7][m] += 3
		}
	}
	skill := calSkillOf(days)

	if math.Abs(skill.TempMAE-1) > 1e-9 {
		t.Fatalf("next-day error: got %v, want 1", skill.TempMAE)
	}
	if len(skill.Leads) != calMaxLead || skill.Leads[0].Lead != 1 || skill.Leads[6].Lead != 7 {
		t.Fatalf("leads: %+v", skill.Leads)
	}
	if math.Abs(skill.Leads[6].TempMAE-3) > 1e-9 || math.Abs(skill.Leads[2].TempMAE) > 1e-9 {
		t.Fatalf("lead errors: %+v", skill.Leads)
	}
	if skill.HighDays != 30 || skill.HighHits != 30 {
		t.Fatalf("1 °C off is still a hit: %d of %d", skill.HighHits, skill.HighDays)
	}
	if len(skill.Recent) != calRecentDays || skill.Recent[calRecentDays-1].Day != 20029 {
		t.Fatalf("recent days: %+v", skill.Recent)
	}
	last := skill.Recent[calRecentDays-1]
	if math.Abs(last.Forecast-last.Measured-1) > 1e-9 {
		t.Fatalf("recent pair: %+v", last)
	}
}

func TestCalSkillCountsHitsAndRain(t *testing.T) {
	days := syntheticDays(10, 3, constantBias(0), 0)
	for m := 0; m < 3; m++ {
		days[0].Max[1][m] += 2.5 // high misses
		days[1].Max[1][m] -= 2   // exactly on the edge still counts
		days[2].Rain[1][m] = 0   // forecast dry, measured 1 mm: wrong
		days[3].Rain[1][m] = 5   // both wet: right
	}
	days[4].ObsRain = 0.4 // drizzle below the threshold, forecast 1 mm: wrong
	skill := calSkillOf(days)

	if skill.HighDays != 10 || skill.HighHits != 9 {
		t.Fatalf("highs: %d of %d", skill.HighHits, skill.HighDays)
	}
	if skill.RainDays != 10 || skill.RainHits != 8 {
		t.Fatalf("rain: %d of %d", skill.RainHits, skill.RainDays)
	}
}

func TestCalSkillSkipsDaysWithoutForecast(t *testing.T) {
	days := syntheticDays(5, 1, constantBias(0), 0)
	for m := 0; m < 3; m++ {
		days[0].Max[1][m] = math.NaN()
		days[0].Rain[1][m] = math.NaN()
	}
	skill := calSkillOf(days)
	if skill.HighDays != 4 || skill.RainDays != 4 || len(skill.Recent) != 4 {
		t.Fatalf("got %+v", skill)
	}
	if got := calibrationSkill(calSkillOf(nil)); got != nil {
		t.Fatalf("no days must give no skill, got %+v", got)
	}
}

func TestCalibrationSkillRoundsAndDatesTheDays(t *testing.T) {
	// Solar day 20406 is 2025-11-14.
	skill := calSkill{
		TempMAE:  1.234,
		HighHits: 3, HighDays: 4, RainHits: 2, RainDays: 4,
		Leads:  []calLeadSkill{{Lead: 1, TempMAE: 1.234}, {Lead: 3, TempMAE: 1.96}},
		Recent: []calDayPair{{Day: 20406, Forecast: 8.04, Measured: 8.66}},
	}
	got := calibrationSkill(skill)
	if got.TempMAE != 1.2 || got.HitDegrees != calHitDegrees || got.Leads[1].TempMAE != 2 {
		t.Fatalf("got %+v", got)
	}
	if got.Recent[0].Date != "2025-11-14" || got.Recent[0].Forecast != 8 || got.Recent[0].Measured != 8.7 {
		t.Fatalf("recent: %+v", got.Recent)
	}
}
