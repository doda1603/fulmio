package repository

import (
	"math"
	"time"

	"fulmio/backend/internal/models"
)

// ============================================================================
// Solar feed-in ("Einspeisung")
// ============================================================================
//
// Feed-in is analysed on its own. The grid import of the same meter shows
// up next to it purely for comparison ("you exported 300 kWh in July and
// bought 120 kWh back") — nothing here ever offsets the consumption, cost
// or prediction figures of the meter.

// GetSolarAnalysis returns the feed-in statistics of a meter for [start,
// end], bucketed by month or week, plus the seasonal projection. Returns
// nil when the meter doesn't exist.
func (r *ConsumptionRepository) GetSolarAnalysis(userID, meterID, start, end, granularity string) (*models.SolarAnalysis, error) {
	meter, err := r.GetMeterByID(userID, meterID)
	if err != nil || meter == nil {
		return nil, err
	}
	readings, err := r.GetReadings(userID, meterID)
	if err != nil {
		return nil, err
	}
	prices, _ := r.GetPricePeriods(userID, meterID)
	return computeSolarAnalysis(meter, readings, prices, start, end, granularity, time.Now()), nil
}

func computeSolarAnalysis(meter *models.ConsumptionMeter, readings []models.ConsumptionReading, prices []models.MeterPricePeriod,
	start, end, granularity string, now time.Time) *models.SolarAnalysis {
	feed := newCounterSeries(readings, feedInRegister)
	grid := newCounterSeries(readings, consumptionRegister)
	prod := newCounterSeries(readings, productionRegister)

	a := &models.SolarAnalysis{
		StartDate:    start,
		EndDate:      end,
		FeedInTariff: meter.FeedInTariff,
		ImportPrice:  currentUnitPrice(meter, prices),
		Buckets:      []models.SolarBucket{},
		Trailing12:   []models.SolarBucket{},
	}
	a.Projection = computeSolarProjection(feed, meter.FeedInTariff, now, true)

	startDate, ok1 := parseDay(start)
	endDate, ok2 := parseDay(end)
	if !ok1 || !ok2 || endDate.Before(startDate) {
		return a
	}
	for _, p := range feed {
		if !p.date.Before(startDate) && !p.date.After(endDate) {
			a.ReadingCount++
		}
	}

	annual := a.Projection.AnnualEstimate
	a.Buckets = solarBuckets(feed, grid, prod, startDate, endDate, granularity, annual)
	today := dayOf(now)
	a.Trailing12 = solarBuckets(feed, grid, prod, time.Date(today.Year(), today.Month()-11, 1, 0, 0, 0, 0, time.UTC), today, "month", annual)

	m, ok := feed.usageOver(startDate, endDate, pvWeight, true)
	if !ok {
		return a
	}
	total := m.usage
	a.FeedInTotal = &total
	if days := m.days(); days > 0 {
		avg := total / days
		a.FeedInDailyAverage = &avg
	}
	if meter.FeedInTariff != nil {
		revenue := total * *meter.FeedInTariff
		a.FeedInRevenue = &revenue
	}

	// Last year over exactly the same days, so a running month compares fairly.
	if prev, ok := feed.delta(m.baseline.AddDate(-1, 0, 0), m.until.AddDate(-1, 0, 0), pvWeight); ok {
		a.PreviousYearFeedIn = &prev
	}

	// Everything else over the span the feed-in register actually covers.
	if imp, ok := grid.delta(m.baseline, m.until, uniformWeight); ok {
		a.GridImportTotal = &imp
	}
	if produced, ok := prod.delta(m.baseline, m.until, pvWeight); ok && produced > 0 {
		a.ProductionTotal = &produced
		self := math.Max(0, produced-total)
		a.SelfConsumption = &self
		rate := math.Min(1, self/produced)
		a.SelfConsumptionRate = &rate
		if a.GridImportTotal != nil && self+*a.GridImportTotal > 0 {
			autarky := self / (self + *a.GridImportTotal)
			a.AutarkyRate = &autarky
		}
	}

	if shift, ok := shiftPotential(feed, grid, m.baseline, m.until); ok {
		a.ShiftPotential = &shift
		if a.ImportPrice != nil {
			gain := *a.ImportPrice - derefOr(meter.FeedInTariff, 0)
			if gain > 0 {
				value := shift * gain
				a.ShiftPotentialValue = &value
			}
		}
	}

	return a
}

// solarBuckets measures feed-in, grid import, production and the shift
// potential per calendar period. Periods not yet (fully) measured get the
// expected rest of their feed-in from the annual estimate as a forecast.
func solarBuckets(feed, grid, prod counterSeries, start, end time.Time, granularity string, annual *float64) []models.SolarBucket {
	boundaries := periodBoundaries(start, end, granularity)
	buckets := make([]models.SolarBucket, 0, len(boundaries))
	var lastFeed time.Time
	if len(feed) > 0 {
		lastFeed = feed[len(feed)-1].date
	}

	for i := 0; i < len(boundaries)-1; i++ {
		periodStart := boundaries[i]
		periodEnd := boundaries[i+1].AddDate(0, 0, -1)
		b := models.SolarBucket{
			PeriodStart: fmtDay(periodStart),
			PeriodEnd:   fmtDay(periodEnd),
			Label:       bucketLabel(periodStart, granularity),
		}

		forecastFrom := periodStart.AddDate(0, 0, -1)
		if m, ok := feed.usageOver(periodStart, periodEnd, pvWeight, false); ok {
			v := m.usage
			b.FeedIn = &v
			forecastFrom = m.until
			if prev, ok := feed.delta(m.baseline.AddDate(-1, 0, 0), m.until.AddDate(-1, 0, 0), pvWeight); ok {
				b.PreviousYearFeedIn = &prev
			}
			if imp, ok := grid.delta(m.baseline, m.until, uniformWeight); ok {
				b.GridImport = &imp
			}
			if produced, ok := prod.delta(m.baseline, m.until, pvWeight); ok {
				b.Production = &produced
				self := math.Max(0, produced-v)
				b.SelfConsumption = &self
			}
			if shift, ok := shiftPotential(feed, grid, m.baseline, m.until); ok {
				b.ShiftPotential = &shift
			}
		} else if len(feed) > 0 && !lastFeed.Before(periodEnd) {
			// Fully in the past but not measurable (before the first
			// reading): leave it empty rather than guessing history.
			forecastFrom = periodEnd
		}

		if annual != nil && forecastFrom.Before(periodEnd) && !forecastFrom.Before(lastFeed) {
			rest := *annual * pvWeight(forecastFrom, periodEnd)
			if rest > 0 {
				b.FeedInForecast = &rest
			}
		}
		buckets = append(buckets, b)
	}
	return buckets
}

// shiftPotential sums, over every stretch between two readings inside
// (from, to], the smaller of feed-in and grid import: energy that was
// exported and bought back within the same stretch. With daily readings
// that is the daily overlap — the most a smarter schedule or a battery
// could have kept; with monthly readings it is an upper bound.
func shiftPotential(feed, grid counterSeries, from, to time.Time) (float64, bool) {
	cuts := []time.Time{from}
	for _, p := range feed {
		if p.date.After(from) && p.date.Before(to) {
			cuts = append(cuts, p.date)
		}
	}
	cuts = append(cuts, to)

	var total float64
	for i := 0; i < len(cuts)-1; i++ {
		f, ok1 := feed.delta(cuts[i], cuts[i+1], pvWeight)
		g, ok2 := grid.delta(cuts[i], cuts[i+1], uniformWeight)
		if !ok1 || !ok2 {
			return 0, false
		}
		total += math.Max(0, math.Min(f, g))
	}
	return total, true
}

// computeSolarProjection estimates a typical year's feed-in from up to the
// last 12 months of the register, normalised with pvWeight: 200 kWh fed in
// over three June weeks is a very different year than 200 kWh over three
// December weeks. From that it projects the current calendar year (measured
// part + expected rest) and the next 30 days.
func computeSolarProjection(feed counterSeries, tariff *float64, now time.Time, withOutlook bool) models.SolarProjection {
	p := models.SolarProjection{Method: "none"}
	today := dayOf(now)
	year := today.Year()
	yearStart := time.Date(year, 1, 1, 0, 0, 0, 0, time.UTC)
	yearEnd := time.Date(year, 12, 31, 0, 0, 0, 0, time.UTC)
	prevYearEnd := yearStart.AddDate(0, 0, -1)

	if len(feed) >= 2 {
		last := feed[len(feed)-1]
		cutoff := last.date.AddDate(-1, 0, 0)
		base := feed[0]
		basisCount := 0
		for _, pt := range feed {
			if !pt.date.After(cutoff) {
				base = pt
			}
		}
		for _, pt := range feed {
			if !pt.date.Before(base.date) {
				basisCount++
			}
		}
		coverage := pvWeight(base.date, last.date)
		fed := last.value - base.value
		p.BasisDays = int(math.Round(daysBetween(base.date, last.date)))
		p.Coverage = math.Min(1, coverage)
		if coverage >= 0.01 && fed >= 0 {
			annual := fed / coverage
			p.AnnualEstimate = &annual
			p.Method = "seasonal"
			if coverage >= 0.95 {
				p.Method = "measured"
			}
			// Capped at 90 %: weather alone moves a year's yield by ±10 %.
			p.Confidence = math.Round(math.Min(0.9, math.Min(1, coverage)*(0.7+0.3*math.Min(1, float64(basisCount)/6)))*100) / 100
		}

		// Year to date: from Jan 1 when the counter is known there,
		// otherwise from the first reading of the year.
		if !last.date.Before(yearStart) {
			if start, ok := feed.at(prevYearEnd, pvWeight); ok {
				ytd := last.value - start
				p.YearToDate = &ytd
				since := fmtDay(yearStart)
				p.YearToDateSince = &since
			} else {
				for _, pt := range feed {
					if !pt.date.Before(yearStart) {
						if pt.date.Before(last.date) {
							ytd := last.value - pt.value
							p.YearToDate = &ytd
							since := fmtDay(pt.date.AddDate(0, 0, 1))
							p.YearToDateSince = &since
						}
						break
					}
				}
			}
			if p.YearToDate != nil && tariff != nil {
				revenue := *p.YearToDate * *tariff
				p.YearToDateRevenue = &revenue
			}
		}

		if total, ok := feed.delta(prevYearEnd.AddDate(-1, 0, 0), prevYearEnd, pvWeight); ok {
			p.PreviousYearTotal = &total
		}

		if p.AnnualEstimate != nil {
			annual := *p.AnnualEstimate
			projected := annual
			if p.YearToDate != nil {
				since, _ := parseDay(*p.YearToDateSince)
				projected = annual*pvWeight(prevYearEnd, since.AddDate(0, 0, -1)) + *p.YearToDate + annual*pvWeight(last.date, yearEnd)
			} else if !last.date.Before(yearStart) {
				projected = annual * pvWeight(prevYearEnd, yearEnd)
			}
			p.ProjectedYear = &projected
			if tariff != nil {
				revenue := projected * *tariff
				p.ProjectedYearRevenue = &revenue
			}
			next := annual * pvWeight(today, today.AddDate(0, 0, 30))
			p.Next30Days = &next
		}
	}

	if withOutlook && p.AnnualEstimate != nil {
		p.MonthlyOutlook = solarOutlook(feed, *p.AnnualEstimate, yearStart)
	}
	return p
}

// solarOutlook lays the current calendar year out month by month: the
// measured feed-in where the register covers it, the seasonal expectation
// for everything it doesn't (months still ahead, or before tracking began).
func solarOutlook(feed counterSeries, annual float64, yearStart time.Time) []models.SolarBucket {
	months := make([]models.SolarBucket, 0, 12)
	for m := 0; m < 12; m++ {
		periodStart := yearStart.AddDate(0, m, 0)
		periodEnd := periodStart.AddDate(0, 1, -1)
		b := models.SolarBucket{
			PeriodStart: fmtDay(periodStart),
			PeriodEnd:   fmtDay(periodEnd),
			Label:       bucketLabel(periodStart, "month"),
		}
		expected := annual * pvWeight(periodStart.AddDate(0, 0, -1), periodEnd)
		if measured, ok := feed.usageOver(periodStart, periodEnd, pvWeight, true); ok {
			v := measured.usage
			b.FeedIn = &v
			expected -= annual * pvWeight(measured.baseline, measured.until)
		}
		if expected > 0.05 {
			b.FeedInForecast = &expected
		}
		months = append(months, b)
	}
	return months
}

// ============================================================================
// Location overview
// ============================================================================

// GetLocationOverview returns every active meter of a location with its
// prediction, a 12-month usage trend and, for solar meters, the feed-in
// projection — computed from one load of readings and prices per meter.
func (r *ConsumptionRepository) GetLocationOverview(userID, locationID string) ([]models.MeterOverview, error) {
	meters, err := r.GetMeters(userID, false)
	if err != nil {
		return nil, err
	}

	now := time.Now()
	today := dayOf(now)
	trendStart := fmtDay(time.Date(today.Year(), today.Month()-11, 1, 0, 0, 0, 0, time.UTC))

	overview := []models.MeterOverview{}
	for i := range meters {
		m := meters[i]
		if m.LocationID != locationID {
			continue
		}
		readings, err := r.GetReadings(userID, m.ID)
		if err != nil {
			return nil, err
		}
		prices, _ := r.GetPricePeriods(userID, m.ID)

		item := models.MeterOverview{
			Meter:      m,
			Prediction: computePrediction(&m, readings, prices, now),
			Trend:      computeBuckets(readings, trendStart, fmtDay(today), "month"),
		}
		if m.FeedInEnabled {
			solar := computeSolarProjection(newCounterSeries(readings, feedInRegister), m.FeedInTariff, now, false)
			item.Solar = &solar
		}
		overview = append(overview, item)
	}
	return overview, nil
}
