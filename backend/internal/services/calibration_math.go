package services

import "math"

// Backtest behind these numbers (20 German stations, 45 test days, every day
// judged only by days complete when its forecast was made): correcting the
// recent bias lowered the error of the night lows by 17 % for today and
// tomorrow and 12 % for days 3–5, the error of the highs by about 7 %. From day
// 6 on it barely helps. Refitting the model weights instead made the forecast
// worse, so the fixed weights stay and only the bias is corrected.
const (
	calWindowDays = 21 // the bias drifts with the season, older days mislead
	calBiasShrink = 8.0
	calBiasCap    = 1.5  // °C
	calMinGain    = 0.02 // a correction must beat no correction by this share
	calMinChecks  = 10   // forecasts the check needs to say anything
	calMinDays    = calWindowDays + calMinChecks
	calMaxLead    = 7
)

// The consensus mixes three models. calModels names them as the frontend does
// and as Open-Meteo's previous-runs API needs them.
var calModels = []struct {
	Key, API string
}{
	{"auto", "best_match"},
	{"ecmwf", "ecmwf_ifs025"},
	{"gfs", "gfs_seamless"},
}

// calStandardWeights mirrors the frontend's weights for normal terrain.
var calStandardWeights = [3]float64{0.5, 0.35, 0.15}

// calLeadGroups maps forecast days of the consensus (1 = today) to the lead
// times they are judged on. Lead n means "forecast made n days ahead".
var calLeadGroups = []struct {
	From, To int
	Leads    []int
}{
	{1, 2, []int{1}},
	{3, 5, []int{2, 3, 4}},
	{6, 14, []int{5, 6, 7}},
}

// calDay is one measured day with every model's forecast per lead time.
type calDay struct {
	// Day is the local solar day (see calDayIndex), 0 in records built by hand.
	Day                     int
	ObsMax, ObsMin, ObsRain float64
	// Indexed [lead][model]. NaN marks a missing forecast.
	Max, Min, Rain [calMaxLead + 1][]float64
}

// calTarget selects what a calculation looks at: the highs or the lows.
type calTarget func(d calDay, lead int) (forecast, measured float64)

func calTargetMax(d calDay, lead int) (float64, float64) {
	return calBlend(d.Max[lead]), d.ObsMax
}

func calTargetMin(d calDay, lead int) (float64, float64) {
	return calBlend(d.Min[lead]), d.ObsMin
}

// calBlend mixes the models with the standard weights, skipping missing ones.
func calBlend(values []float64) float64 {
	sum, total := 0.0, 0.0
	for m, v := range values {
		if math.IsNaN(v) {
			continue
		}
		sum += v * calStandardWeights[m]
		total += calStandardWeights[m]
	}
	if total == 0 {
		return math.NaN()
	}
	return sum / total
}

// calBias is the shrunk mean of forecast minus measurement over the newest
// days. Subtract it from a forecast to correct it.
func calBias(days []calDay, leads []int, target calTarget) float64 {
	if len(days) > calWindowDays {
		days = days[len(days)-calWindowDays:]
	}
	sum, n := 0.0, 0
	for _, d := range days {
		for _, lead := range leads {
			forecast, measured := target(d, lead)
			if !math.IsNaN(forecast) {
				sum += forecast - measured
				n++
			}
		}
	}
	if n == 0 {
		return 0
	}
	size := float64(n) / float64(len(leads))
	bias := sum / float64(n) * size / (size + calBiasShrink)
	return math.Max(-calBiasCap, math.Min(calBiasCap, bias))
}

// calBiasHolds replays the record: each day is corrected only with days that
// were complete when its forecast was made, so not with the issue day itself.
// A station whose bias jumps around does not pass, and its forecast stays as it is.
func calBiasHolds(days []calDay, leads []int, target calTarget) bool {
	lag := leads[len(leads)-1]
	var before, after float64
	n := 0
	for i := calWindowDays; i < len(days); i++ {
		bias := calBias(days[:i-lag], leads, target)
		for _, lead := range leads {
			forecast, measured := target(days[i], lead)
			if math.IsNaN(forecast) {
				continue
			}
			before += math.Abs(forecast - measured)
			after += math.Abs(forecast - bias - measured)
			n++
		}
	}
	return n >= calMinChecks && after < before*(1-calMinGain)
}

// calCorrection returns the bias to subtract, or 0 if it does not hold up.
func calCorrection(days []calDay, leads []int, target calTarget) float64 {
	if len(days) < calMinDays || !calBiasHolds(days, leads, target) {
		return 0
	}
	return calBias(days, leads, target)
}

// calModelScore is one model's mean error over the record at the shortest lead.
type calModelScore struct {
	Key     string
	TempMAE float64
	RainMAE float64
}

func calModelScores(days []calDay) []calModelScore {
	out := make([]calModelScore, 0, len(calModels))
	for m, model := range calModels {
		var tempSum, rainSum float64
		var tempN, rainN int
		for _, d := range days {
			if v := d.Max[1][m]; !math.IsNaN(v) {
				tempSum += math.Abs(v - d.ObsMax)
				tempN++
			}
			if v := d.Min[1][m]; !math.IsNaN(v) {
				tempSum += math.Abs(v - d.ObsMin)
				tempN++
			}
			if v := d.Rain[1][m]; !math.IsNaN(v) {
				rainSum += math.Abs(v - d.ObsRain)
				rainN++
			}
		}
		if tempN == 0 {
			continue
		}
		score := calModelScore{Key: model.Key, TempMAE: tempSum / float64(tempN)}
		if rainN > 0 {
			score.RainMAE = rainSum / float64(rainN)
		}
		out = append(out, score)
	}
	return out
}

// --- How good was the forecast? ---------------------------------------------

const (
	calHitDegrees = 2.0 // a high counts as right within this many °C
	calWetMM      = 1.0 // a day counts as rainy from this daily sum on
	calRecentDays = 14  // days shown one by one
)

// calLeadSkill is the mean temperature error of the blend at one lead time.
type calLeadSkill struct {
	Lead    int
	TempMAE float64
}

// calDayPair is one day's forecast high (made the day before) and the measured one.
type calDayPair struct {
	Day                int
	Forecast, Measured float64
}

// calSkill sums up how the blended forecast did against the station. It judges
// the plain blend of the three models with the standard weights: no bias
// correction, no ensembles, no weights of the user.
type calSkill struct {
	TempMAE  float64 // highs and lows, forecast for the next day
	HighHits int     // days whose high was right within calHitDegrees
	HighDays int
	RainHits int // days where "rain or not" was right
	RainDays int
	Leads    []calLeadSkill
	Recent   []calDayPair // newest days, oldest first
}

func calSkillOf(days []calDay) calSkill {
	var skill calSkill
	for lead := 1; lead <= calMaxLead; lead++ {
		sum, n := 0.0, 0
		for _, d := range days {
			for _, target := range []calTarget{calTargetMax, calTargetMin} {
				if forecast, measured := target(d, lead); !math.IsNaN(forecast) {
					sum += math.Abs(forecast - measured)
					n++
				}
			}
		}
		if n == 0 {
			continue
		}
		skill.Leads = append(skill.Leads, calLeadSkill{Lead: lead, TempMAE: sum / float64(n)})
		if lead == 1 {
			skill.TempMAE = sum / float64(n)
		}
	}

	for _, d := range days {
		if high := calBlend(d.Max[1]); !math.IsNaN(high) {
			skill.HighDays++
			if math.Abs(high-d.ObsMax) <= calHitDegrees {
				skill.HighHits++
			}
			skill.Recent = append(skill.Recent, calDayPair{Day: d.Day, Forecast: high, Measured: d.ObsMax})
		}
		if rain := calBlend(d.Rain[1]); !math.IsNaN(rain) {
			skill.RainDays++
			if (rain >= calWetMM) == (d.ObsRain >= calWetMM) {
				skill.RainHits++
			}
		}
	}
	if len(skill.Recent) > calRecentDays {
		skill.Recent = skill.Recent[len(skill.Recent)-calRecentDays:]
	}
	return skill
}
