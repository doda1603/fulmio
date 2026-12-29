package services

import (
	"math"
	"time"
)

// Sun mix ("Sonnen-Mix") math: sun position, the calibrated blend of the
// models' sunshine and the fit of its parameters. Pure functions, no I/O.
//
// All Open-Meteo models derive sunshine from their direct beam and count far
// too much of it. Against the DWD/EUMETSAT MTG satellite sunshine (10-minute
// values, 8 German cities, 29 Aug – 28 Oct 2026, day ahead) ICON was 1.6 h/day
// too sunny, ECMWF 2.2 h, GFS 2.5 h; the app's consensus (ICON/ECMWF/GFS) had a
// mean error of 2.25 h/day. The weighted mean of seven models, sharpened per
// lead day as scale·mean^gamma, cut it to 0.99 h/day (cross-validated).

// sunMinElevationDeg: below this the direct beam hardly reaches the 120 W/m²
// a sunshine recorder needs, so no sunshine is possible.
const sunMinElevationDeg = 3.0

// sunMaxLead is the last lead day with its own parameters; later days use it too.
const sunMaxLead = 7

// sunMembers are the models of the mix. The HARMONIE runs (KNMI, DMI) and
// AROME/ARPEGE end after 2–4 days, UKMO and ICON after about a week; then
// ECMWF and GFS are left.
var sunMembers = []string{
	"knmi_harmonie_arome_europe",
	"ukmo_seamless",
	"icon_seamless",
	"dmi_harmonie_arome_europe",
	"meteofrance_seamless",
	"ecmwf_ifs025",
	"gfs_seamless",
}

// sunDefaultWeights are inverse squared daily errors from the study above.
var sunDefaultWeights = []float64{0.21, 0.21, 0.17, 0.16, 0.12, 0.07, 0.06}

// sunLeadParams sharpen the weighted mean m of the models' sun fractions to
// min(1, Scale·m^Gamma). Gamma > 1 lowers hours on which the models disagree;
// Scale < 1 removes the excess left when the few long-range models all say "sun".
type sunLeadParams struct {
	Gamma float64 `json:"gamma"`
	Scale float64 `json:"scale"`
}

// sunDefaultLeads (lead day 0 = today … 7+) from the same study, smoothed.
var sunDefaultLeads = [sunMaxLead + 1]sunLeadParams{
	{2.0, 1.0}, {1.8, 0.95}, {3.0, 0.9}, {3.0, 0.9}, {3.0, 0.88}, {3.0, 0.85}, {2.0, 0.75}, {1.4, 0.65},
}

// sunCalibration holds the mix parameters for one area.
type sunCalibration struct {
	Weights []float64 // aligned with sunMembers, sum 1
	Leads   [sunMaxLead + 1]sunLeadParams
	Days    int  // days with satellite data the fit used
	Fitted  bool // false: defaults
}

func defaultSunCalibration() sunCalibration {
	return sunCalibration{Weights: append([]float64(nil), sunDefaultWeights...), Leads: sunDefaultLeads}
}

func (c sunCalibration) lead(day int) sunLeadParams {
	if day < 0 {
		day = 0
	}
	if day > sunMaxLead {
		day = sunMaxLead
	}
	return c.Leads[day]
}

var j2000 = time.Date(2000, 1, 1, 12, 0, 0, 0, time.UTC)

// solarElevationDeg is the sun's elevation above the horizon (low-precision
// almanac, good to about 0.1°).
func solarElevationDeg(lat, lon float64, t time.Time) float64 {
	const rad = math.Pi / 180
	n := t.Sub(j2000).Hours() / 24
	L := math.Mod(280.46+0.9856474*n, 360)
	g := math.Mod(357.528+0.9856003*n, 360) * rad
	lambda := (L + 1.915*math.Sin(g) + 0.02*math.Sin(2*g)) * rad
	eps := (23.439 - 4e-7*n) * rad
	dec := math.Asin(math.Sin(eps) * math.Sin(lambda))
	ra := math.Atan2(math.Cos(eps)*math.Sin(lambda), math.Cos(lambda))
	gmst := math.Mod(18.697374558+24.06570982441908*n, 24)
	ha := (gmst*15+lon)*rad - ra
	la := lat * rad
	return math.Asin(math.Sin(la)*math.Sin(dec)+math.Cos(la)*math.Cos(dec)*math.Cos(ha)) / rad
}

// sunPossibleFraction is the share of (end-d, end] with the sun high enough
// for sunshine, sampled every 5 minutes.
func sunPossibleFraction(lat, lon float64, end time.Time, d time.Duration) float64 {
	n := int(d / (5 * time.Minute))
	if n < 1 {
		n = 1
	}
	step := d / time.Duration(n)
	up := 0
	for k := 0; k < n; k++ {
		if solarElevationDeg(lat, lon, end.Add(-step/2-time.Duration(k)*step)) > sunMinElevationDeg {
			up++
		}
	}
	return float64(up) / float64(n)
}

// sunWeightedMean averages the members' sun fractions (NaN = missing) with the
// weights renormalised to the members present; n is how many there were.
func sunWeightedMean(fracs, weights []float64) (mean float64, n int) {
	var num, den float64
	for i, f := range fracs {
		if math.IsNaN(f) || weights[i] <= 0 {
			continue
		}
		num += weights[i] * f
		den += weights[i]
		n++
	}
	if den == 0 {
		return math.NaN(), 0
	}
	return num / den, n
}

func (p sunLeadParams) apply(mean float64) float64 {
	if math.IsNaN(mean) || mean <= 0 {
		return 0
	}
	return math.Min(1, p.Scale*math.Pow(math.Min(1, mean), p.Gamma))
}

// sunNowcastWeight is the share the last satellite measurement keeps lead
// after its end. Persistence beat the models only within the first hour
// (8 cities, hourly error 10.0 vs 10.6 min at a 50 % blend); after 2 h it adds nothing.
func sunNowcastWeight(lead time.Duration) float64 {
	const maxWeight, horizon = 0.6, 2 * time.Hour
	if lead < 0 {
		lead = 0
	}
	if lead >= horizon {
		return 0
	}
	return maxWeight * (1 - float64(lead)/float64(horizon))
}

// sunCalSample is one daylight hour of the calibration period.
type sunCalSample struct {
	Day   int     // index of the local solar day
	Poss  float64 // possible share of the hour
	Obs   float64 // measured sunshine in hours (0…Poss)
	Fracs [sunMaxLead + 1][]float64
}

const (
	// sunCalMinDays: fewer satellite days than this keep the defaults.
	sunCalMinDays = 20
	// sunCalMinGain: a fitted lead must beat the defaults by this share on days it was not fitted on.
	sunCalMinGain = 0.03
)

// fitSunCalibration fits the member weights (inverse squared daily error at
// lead 1, shrunk towards the defaults) and per lead day the gamma/scale pair
// with the smallest mean daily error. A lead keeps its default unless pairs
// fitted on the even days do clearly better on the odd days and vice versa.
func fitSunCalibration(samples []sunCalSample) sunCalibration {
	cal := defaultSunCalibration()
	nDays := countSunDays(samples, -1, nil)
	cal.Days = nDays
	if nDays < sunCalMinDays {
		return cal
	}

	// Weights: each member's own day-ahead error (lead 1, else lead 0).
	weights := make([]float64, len(sunMembers))
	var total float64
	for m := range sunMembers {
		mse, n := sunMemberDailyMSE(samples, m, 1)
		if n < sunCalMinDays {
			mse, n = sunMemberDailyMSE(samples, m, 0)
		}
		if n < sunCalMinDays || mse <= 0 {
			weights[m] = math.NaN()
			continue
		}
		weights[m] = 1 / mse
		total += weights[m]
	}
	var defTotal float64
	for m, w := range weights {
		if !math.IsNaN(w) {
			defTotal += sunDefaultWeights[m]
		}
	}
	for m, w := range weights {
		if math.IsNaN(w) || total == 0 {
			weights[m] = sunDefaultWeights[m]
			continue
		}
		// Fitted share of the fitted members' default mass, shrunk towards the default.
		fit := w / total * defTotal
		weights[m] = (float64(nDays)*fit + sunCalMinDays*sunDefaultWeights[m]) / float64(nDays+sunCalMinDays)
	}
	normaliseSunWeights(weights)
	cal.Weights = weights

	var even, odd []sunCalSample
	for _, s := range samples {
		if s.Day%2 == 0 {
			even = append(even, s)
		} else {
			odd = append(odd, s)
		}
	}
	for lead := 0; lead <= sunMaxLead; lead++ {
		if countSunDays(samples, lead, weights) < sunCalMinDays {
			continue
		}
		def := sunDefaultLeads[lead]
		pe := bestSunLead(even, lead, weights)
		po := bestSunLead(odd, lead, weights)
		cvErr := (sunLeadDailyMAE(odd, lead, weights, pe) + sunLeadDailyMAE(even, lead, weights, po)) / 2
		defErr := (sunLeadDailyMAE(odd, lead, weights, def) + sunLeadDailyMAE(even, lead, weights, def)) / 2
		if cvErr < defErr*(1-sunCalMinGain) {
			cal.Leads[lead] = bestSunLead(samples, lead, weights)
			cal.Fitted = true
		}
	}
	return cal
}

// bestSunLead searches the gamma/scale pair with the smallest mean daily error.
func bestSunLead(samples []sunCalSample, lead int, weights []float64) sunLeadParams {
	best, bestErr := sunDefaultLeads[lead], math.Inf(1)
	for g := 1.0; g <= 4.0001; g += 0.2 {
		for a := 0.4; a <= 1.0501; a += 0.05 {
			p := sunLeadParams{Gamma: math.Round(g*10) / 10, Scale: math.Round(a*100) / 100}
			if e := sunLeadDailyMAE(samples, lead, weights, p); e < bestErr {
				best, bestErr = p, e
			}
		}
	}
	return best
}

func normaliseSunWeights(w []float64) {
	var sum float64
	for _, v := range w {
		sum += v
	}
	if sum <= 0 {
		copy(w, sunDefaultWeights)
		return
	}
	for i := range w {
		w[i] /= sum
	}
}

// countSunDays counts days whose every daylight hour has an observation and,
// for lead ≥ 0, at least one member forecast.
func countSunDays(samples []sunCalSample, lead int, weights []float64) int {
	ok := map[int]bool{}
	for _, s := range samples {
		good := !math.IsNaN(s.Obs)
		if good && lead >= 0 {
			_, n := sunWeightedMean(s.Fracs[lead], weights)
			good = n > 0
		}
		if prev, seen := ok[s.Day]; !seen || prev {
			ok[s.Day] = good
		}
	}
	n := 0
	for _, v := range ok {
		if v {
			n++
		}
	}
	return n
}

// sunMemberDailyMSE is one member's mean squared daily error (hours²) at a lead.
func sunMemberDailyMSE(samples []sunCalSample, member, lead int) (float64, int) {
	type acc struct {
		est, obs float64
		bad      bool
	}
	days := map[int]*acc{}
	for _, s := range samples {
		d := days[s.Day]
		if d == nil {
			d = &acc{}
			days[s.Day] = d
		}
		f := math.NaN()
		if member < len(s.Fracs[lead]) {
			f = s.Fracs[lead][member]
		}
		if math.IsNaN(s.Obs) || math.IsNaN(f) {
			d.bad = true
			continue
		}
		d.est += s.Poss * f
		d.obs += s.Obs
	}
	var sum float64
	n := 0
	for _, d := range days {
		if d.bad {
			continue
		}
		sum += (d.est - d.obs) * (d.est - d.obs)
		n++
	}
	if n == 0 {
		return 0, 0
	}
	return sum / float64(n), n
}

// sunLeadDailyMAE is the mean absolute daily error (hours) of the mix at a lead.
func sunLeadDailyMAE(samples []sunCalSample, lead int, weights []float64, p sunLeadParams) float64 {
	type acc struct {
		est, obs float64
		bad      bool
	}
	days := map[int]*acc{}
	for _, s := range samples {
		d := days[s.Day]
		if d == nil {
			d = &acc{}
			days[s.Day] = d
		}
		mean, n := sunWeightedMean(s.Fracs[lead], weights)
		if math.IsNaN(s.Obs) || n == 0 {
			d.bad = true
			continue
		}
		d.est += s.Poss * p.apply(mean)
		d.obs += s.Obs
	}
	var sum float64
	n := 0
	for _, d := range days {
		if d.bad {
			continue
		}
		sum += math.Abs(d.est - d.obs)
		n++
	}
	if n == 0 {
		return math.Inf(1)
	}
	return sum / float64(n)
}
