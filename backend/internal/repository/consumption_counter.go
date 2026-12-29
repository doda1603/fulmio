package repository

import (
	"sort"
	"time"

	"fulmio/backend/internal/models"
)

// A meter is only read now and then, but period statistics (a month, a
// week, "this year so far") need its counter at arbitrary calendar
// boundaries. counterSeries interpolates between the surrounding readings,
// distributing each interval's usage over its days with a weight function:
// evenly for ordinary consumption, along the seasonal yield curve for solar
// registers (a reading interval spanning March to May did not produce the
// same amount every day).
//
// A reading dated d is the counter at the end of day d, so the usage of the
// inclusive day range [start, end] is counter(end) − counter(start − 1 day).

type counterPoint struct {
	date  time.Time
	value float64
}

type counterSeries []counterPoint

// weightFunc returns the relative amount of energy expected in the days
// (from, to] — only ratios of it are ever used.
type weightFunc func(from, to time.Time) float64

func uniformWeight(from, to time.Time) float64 {
	return to.Sub(from).Hours() / 24
}

// pvMonthlyShare is the typical share of a year's PV yield per calendar
// month for a fixed system in Germany (south-ish orientation, ~30°
// tilt). It sums to 1.
var pvMonthlyShare = [12]float64{0.025, 0.045, 0.085, 0.115, 0.13, 0.135, 0.135, 0.12, 0.09, 0.065, 0.035, 0.02}

// pvWeight is the expected share of an average year's PV yield that falls
// into the days (from, to].
func pvWeight(from, to time.Time) float64 {
	if !to.After(from) {
		return 0
	}
	var total float64
	cursor := from.AddDate(0, 0, 1)
	for !cursor.After(to) {
		monthEnd := time.Date(cursor.Year(), cursor.Month()+1, 0, 0, 0, 0, 0, time.UTC)
		segEnd := monthEnd
		if to.Before(segEnd) {
			segEnd = to
		}
		days := segEnd.Sub(cursor).Hours()/24 + 1
		total += pvMonthlyShare[cursor.Month()-1] * days / float64(monthEnd.Day())
		cursor = segEnd.AddDate(0, 0, 1)
	}
	return total
}

func parseDay(s string) (time.Time, bool) {
	t, err := time.Parse(dateLayout, normalizeDate(s))
	return t, err == nil
}

func dayOf(t time.Time) time.Time {
	return time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, time.UTC)
}

func fmtDay(t time.Time) string {
	return t.Format(dateLayout)
}

func daysBetween(from, to time.Time) float64 {
	return to.Sub(from).Hours() / 24
}

// newCounterSeries builds a series from the register pick selects (nil =
// the reading doesn't carry that register).
func newCounterSeries(readings []models.ConsumptionReading, pick func(models.ConsumptionReading) *float64) counterSeries {
	series := make(counterSeries, 0, len(readings))
	for _, rd := range readings {
		v := pick(rd)
		if v == nil {
			continue
		}
		d, ok := parseDay(rd.ReadingDate)
		if !ok {
			continue
		}
		series = append(series, counterPoint{date: d, value: *v})
	}
	sort.Slice(series, func(i, j int) bool { return series[i].date.Before(series[j].date) })
	return series
}

func consumptionRegister(rd models.ConsumptionReading) *float64 { v := rd.Value; return &v }
func feedInRegister(rd models.ConsumptionReading) *float64      { return rd.FeedInValue }
func productionRegister(rd models.ConsumptionReading) *float64  { return rd.ProductionValue }

// at returns the counter at the end of day t, interpolated between the
// readings around it. Outside the measured span it is unknown.
func (s counterSeries) at(t time.Time, w weightFunc) (float64, bool) {
	i := sort.Search(len(s), func(i int) bool { return !s[i].date.Before(t) })
	if i < len(s) && s[i].date.Equal(t) {
		return s[i].value, true
	}
	if i == 0 || i == len(s) {
		return 0, false
	}
	a, b := s[i-1], s[i]
	total := w(a.date, b.date)
	if total <= 0 {
		return a.value, true
	}
	return a.value + (b.value-a.value)*w(a.date, t)/total, true
}

// delta is counter(to) − counter(from), when both are known.
func (s counterSeries) delta(from, to time.Time, w weightFunc) (float64, bool) {
	a, ok1 := s.at(from, w)
	b, ok2 := s.at(to, w)
	if !ok1 || !ok2 {
		return 0, false
	}
	return b - a, true
}

// measured is the usage over a day range together with the part of the
// range the readings actually cover: counter(until) − counter(baseline).
type measured struct {
	usage    float64
	baseline time.Time // counter date the usage starts from (start − 1 day when fully covered)
	until    time.Time // last day covered (end when fully covered)
}

func (m measured) days() float64 { return daysBetween(m.baseline, m.until) }

// usageOver measures [start, end]. When the range runs past the last
// reading it is measured up to that reading. With lateBaseline, a range
// starting before the first reading falls back to the first reading inside
// it as the baseline (fine for a range total, misleading for one bar of a
// period chart).
func (s counterSeries) usageOver(start, end time.Time, w weightFunc, lateBaseline bool) (measured, bool) {
	if len(s) == 0 {
		return measured{}, false
	}
	baseline := start.AddDate(0, 0, -1)
	startVal, ok := s.at(baseline, w)
	if !ok {
		if !lateBaseline || !s[0].date.After(baseline) || s[0].date.After(end) {
			return measured{}, false
		}
		baseline, startVal = s[0].date, s[0].value
	}

	until := end
	endVal, ok := s.at(end, w)
	if !ok {
		last := s[len(s)-1]
		if !last.date.After(baseline) || last.date.After(end) {
			return measured{}, false
		}
		until, endVal = last.date, last.value
	}
	if !until.After(baseline) {
		return measured{}, false
	}
	return measured{usage: endVal - startVal, baseline: baseline, until: until}, true
}
