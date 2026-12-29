package repository

import (
	"math"
	"testing"
	"time"

	"fulmio/backend/internal/models"
)

func day(s string) time.Time {
	t, _ := time.Parse(dateLayout, s)
	return t
}

func f(v float64) *float64 { return &v }

func approx(t *testing.T, label string, got, want, tol float64) {
	t.Helper()
	if math.Abs(got-want) > tol {
		t.Errorf("%s = %.4f, want %.4f (±%.4f)", label, got, want, tol)
	}
}

func TestPVWeightCoversOneYear(t *testing.T) {
	approx(t, "full year", pvWeight(day("2025-12-31"), day("2026-12-31")), 1, 1e-9)
	approx(t, "June", pvWeight(day("2026-05-31"), day("2026-06-30")), 0.135, 1e-9)
	approx(t, "half of June", pvWeight(day("2026-05-31"), day("2026-06-15")), 0.0675, 1e-9)
	approx(t, "empty", pvWeight(day("2026-06-15"), day("2026-06-15")), 0, 0)
}

func TestCounterInterpolation(t *testing.T) {
	s := counterSeries{{day("2026-01-10"), 100}, {day("2026-01-20"), 200}}

	if v, ok := s.at(day("2026-01-15"), uniformWeight); !ok || v != 150 {
		t.Errorf("at(mid) = %v, %v; want 150", v, ok)
	}
	if _, ok := s.at(day("2026-01-05"), uniformWeight); ok {
		t.Error("before the first reading the counter must be unknown")
	}
	if _, ok := s.at(day("2026-01-25"), uniformWeight); ok {
		t.Error("after the last reading the counter must be unknown")
	}

	// A range running past the last reading is measured up to it.
	m, ok := s.usageOver(day("2026-01-16"), day("2026-01-31"), uniformWeight, false)
	if !ok || m.until != day("2026-01-20") {
		t.Fatalf("usageOver partial = %+v, %v", m, ok)
	}
	approx(t, "partial usage", m.usage, 50, 1e-9)

	// Without a baseline before the range a chart bucket stays empty…
	if _, ok := s.usageOver(day("2026-01-01"), day("2026-01-31"), uniformWeight, false); ok {
		t.Error("bucket without a baseline must stay empty")
	}
	// …while a range total falls back to the first reading inside it.
	if m, ok := s.usageOver(day("2026-01-01"), day("2026-01-31"), uniformWeight, true); !ok || m.usage != 100 {
		t.Errorf("late-baseline total = %+v, %v; want 100", m, ok)
	}
}

func TestBucketsSplitReadingIntervalsAcrossMonths(t *testing.T) {
	readings := []models.ConsumptionReading{
		{ReadingDate: "2026-01-15", Value: 0},
		{ReadingDate: "2026-02-14", Value: 300}, // 30 days, 10/day
		{ReadingDate: "2026-03-16", Value: 600},
	}
	buckets := computeBuckets(readings, "2026-02-01", "2026-03-31", "month")
	if len(buckets) != 2 {
		t.Fatalf("got %d buckets", len(buckets))
	}
	// Feb: counter(Jan 31) = 160, counter(Feb 28) = 440
	approx(t, "February", *buckets[0].Usage, 280, 1e-6)
	if buckets[0].MeasuredUntil != nil {
		t.Error("February is fully measured")
	}
	// March: measured from Feb 28 up to the last reading on Mar 16
	approx(t, "March so far", *buckets[1].Usage, 160, 1e-6)
	if buckets[1].MeasuredUntil == nil || *buckets[1].MeasuredUntil != "2026-03-16" {
		t.Errorf("March measured_until = %v", buckets[1].MeasuredUntil)
	}
}

func TestSolarProjectionIsSeasonallyNormalised(t *testing.T) {
	// 0.135 of a year's yield fell into June: 270 kWh → 2000 kWh/year.
	feed := counterSeries{{day("2026-05-31"), 1000}, {day("2026-06-30"), 1270}}
	p := computeSolarProjection(feed, f(0.08), day("2026-07-01"), true)

	if p.Method != "seasonal" || p.AnnualEstimate == nil {
		t.Fatalf("projection = %+v", p)
	}
	approx(t, "annual", *p.AnnualEstimate, 2000, 1e-6)
	// Measured June + expected Jan–May and Jul–Dec = the annual estimate.
	approx(t, "projected year", *p.ProjectedYear, 2000, 1e-6)
	approx(t, "projected revenue", *p.ProjectedYearRevenue, 160, 1e-6)
	approx(t, "ytd", *p.YearToDate, 270, 1e-6)

	if len(p.MonthlyOutlook) != 12 {
		t.Fatalf("outlook has %d months", len(p.MonthlyOutlook))
	}
	june := p.MonthlyOutlook[5]
	if june.FeedIn == nil || june.FeedInForecast != nil {
		t.Errorf("June should be measured only: %+v", june)
	}
	approx(t, "December forecast", *p.MonthlyOutlook[11].FeedInForecast, 40, 1e-6)
}

func TestSolarProjectionNeedsData(t *testing.T) {
	p := computeSolarProjection(counterSeries{{day("2026-06-01"), 5}}, nil, day("2026-06-02"), true)
	if p.Method != "none" || p.AnnualEstimate != nil || p.MonthlyOutlook != nil {
		t.Errorf("single reading must not project: %+v", p)
	}
}

func TestShiftPotentialUsesEachReadingInterval(t *testing.T) {
	// Interval 1: fed in 10, bought 4 → 4 could have been kept.
	// Interval 2: fed in 2, bought 8 → 2.
	feed := counterSeries{{day("2026-07-01"), 0}, {day("2026-07-02"), 10}, {day("2026-07-03"), 12}}
	grid := counterSeries{{day("2026-07-01"), 100}, {day("2026-07-02"), 104}, {day("2026-07-03"), 112}}
	got, ok := shiftPotential(feed, grid, day("2026-07-01"), day("2026-07-03"))
	if !ok {
		t.Fatal("shift potential unavailable")
	}
	approx(t, "shift", got, 6, 1e-9)
}

func TestSolarAnalysisKeepsConsumptionSeparate(t *testing.T) {
	meter := &models.ConsumptionMeter{FeedInEnabled: true, FeedInTariff: f(0.08), PricePerUnit: f(0.32)}
	readings := []models.ConsumptionReading{
		{ReadingDate: "2026-06-30", Value: 5000, FeedInValue: f(1000), ProductionValue: f(3000)},
		{ReadingDate: "2026-07-31", Value: 5150, FeedInValue: f(1400), ProductionValue: f(3600)},
	}
	a := computeSolarAnalysis(meter, readings, nil, "2026-07-01", "2026-07-31", "month", day("2026-08-01"))

	approx(t, "feed-in", *a.FeedInTotal, 400, 1e-6)
	approx(t, "revenue", *a.FeedInRevenue, 32, 1e-6)
	approx(t, "grid import", *a.GridImportTotal, 150, 1e-6)
	approx(t, "self consumption", *a.SelfConsumption, 200, 1e-6)
	approx(t, "self consumption rate", *a.SelfConsumptionRate, 200.0/600, 1e-6)
	approx(t, "autarky", *a.AutarkyRate, 200.0/350, 1e-6)
	approx(t, "shift potential", *a.ShiftPotential, 150, 1e-6)
	approx(t, "shift value", *a.ShiftPotentialValue, 150*0.24, 1e-6)

	// The consumption side of the same meter is untouched by the feed-in.
	stats := computeStats(readings, "2026-07-01", "2026-07-31")
	approx(t, "consumption usage", *stats.TotalUsage, 150, 1e-6)
}

func TestYearOverYearNeedsBothYearsCovered(t *testing.T) {
	// Data only from June 2025: no full previous year before Oct 2025.
	readings := []models.ConsumptionReading{
		{ReadingDate: "2025-06-01", Value: 1000},
		{ReadingDate: "2025-12-01", Value: 2800},
		{ReadingDate: "2026-10-21", Value: 5600},
	}
	p := computePrediction(nil, readings, nil, day("2026-10-28"))
	if p.YearOverYearChangePct != nil || p.PreviousYearUsage != nil {
		t.Errorf("partial previous year must not be compared: %+v", p)
	}

	// Two full years, 10 per day then 11 per day → +10 %.
	readings = []models.ConsumptionReading{
		{ReadingDate: "2024-10-21", Value: 0},
		{ReadingDate: "2025-10-21", Value: 3650},
		{ReadingDate: "2026-10-21", Value: 3650 + 4015},
	}
	p = computePrediction(nil, readings, nil, day("2026-10-28"))
	if p.YearOverYearChangePct == nil {
		t.Fatal("expected a year-over-year change")
	}
	approx(t, "yoy", *p.YearOverYearChangePct, 10, 1e-6)
	approx(t, "previous year", *p.PreviousYearUsage, 3650, 1e-6)
}
