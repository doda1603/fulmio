package services

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"math"
	"math/rand"
	"net/http"
	"slices"
	"strings"
	"time"

	"fulmio/backend/internal/i18n"
	"fulmio/backend/internal/models"
)

// The morning report. Hours (rain window, thunder, fog, gusts) come from the
// default model, high, low and rain chance from the consensus, so the push
// names the same numbers as the app and the widget.

const (
	// reportPrepare is how long before the report time the consensus is loaded.
	// The check against the station only starts with the first request for a
	// place and takes a moment, the report would go out without it.
	reportPrepare = 5 * time.Minute

	// Below this chance a wet model hour is one opinion among many.
	reportUnlikelyRain = 30.0
	// From here the app draws a rain symbol for the day.
	reportLikelyRain = 50.5

	// From here the app draws the storm symbol and speaks of "Sturmböen" (STORM_GUST_KMH).
	reportStormGust = 65.0

	// Types below this share (percent) of the wet hours are left out of the text.
	reportMinorShare = 15
)

// dayConsensusSource is the part of the widget service the report needs.
type dayConsensusSource interface {
	DayConsensus(userID string, fav *models.Favorite, date string) (DayConsensus, error)
}

// SetDayConsensus connects the notifier to the consensus. Without it the
// report uses the default model alone.
func (n *PushNotifier) SetDayConsensus(source dayConsensusSource) {
	n.dayConsensus = source
}

// consensusFor returns the consensus of the day, empty without one.
func (n *PushNotifier) consensusFor(userID string, fav *models.Favorite, date string) DayConsensus {
	if n.dayConsensus == nil {
		return DayConsensus{}
	}
	day, err := n.dayConsensus.DayConsensus(userID, fav, date)
	if err != nil {
		log.Printf("push report consensus user=%s: %v", userID, err)
		return DayConsensus{}
	}
	return day
}

// prepareReports loads the consensus shortly before a report is due.
func (n *PushNotifier) prepareReports(subs []models.PushSubscription, favs *tickFavorites, prefs map[string]models.PushPreferences) {
	if n.dayConsensus == nil {
		return
	}
	for _, userSubs := range subsByUser(subs) {
		userID := userSubs[0].UserID
		due := slices.ContainsFunc(userSubs, func(sub models.PushSubscription) bool {
			return prefs[userID].IsReportDue(localTime(sub).Add(reportPrepare), reportPrepare)
		})
		if !due {
			continue
		}
		if fav, err := favs.get(userID); err == nil && fav != nil {
			n.consensusFor(userID, fav, favoriteToday(fav))
		}
	}
}

func favoriteLocation(fav *models.Favorite) *time.Location {
	tz := strings.TrimSpace(fav.Timezone)
	if tz == "" {
		return time.UTC
	}
	loc, err := time.LoadLocation(tz)
	if err != nil {
		return time.UTC
	}
	return loc
}

// favoriteToday is today's date at the favorite.
func favoriteToday(fav *models.Favorite) string {
	return time.Now().In(favoriteLocation(fav)).Format("2006-01-02")
}

// getOpenMeteo loads and decodes a forecast.
func (n *PushNotifier) getOpenMeteo(apiURL string, target any) error {
	req, err := http.NewRequest(http.MethodGet, apiURL, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/json")
	client := n.httpClient
	if client == nil {
		client = &http.Client{Timeout: 10 * time.Second}
	}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 2048))
		return fmt.Errorf("open-meteo http %d: %s", resp.StatusCode, string(b))
	}
	return json.NewDecoder(resp.Body).Decode(target)
}

// todaySunshineHours is today's sunshine from the calibrated mix (measured so
// far plus forecast); ok=false without the service or its data.
func (n *PushNotifier) todaySunshineHours(fav *models.Favorite, today string) (float64, bool) {
	if n.sunshineSvc == nil {
		return 0, false
	}
	r := n.sunshineSvc.GetSunshine(fav.Latitude, fav.Longitude)
	if !r.Available {
		return 0, false
	}
	for _, d := range r.Daily {
		if d.Date == today {
			return d.Sunshine / 3600, true
		}
	}
	return 0, false
}

// reportDay is everything the text of the report needs.
type reportDay struct {
	low, high  *float64
	rainChance *float64
	wet        []wetHour // hours with precipitation, in order
	sunHours   float64
	uvMax      float64
	maxGust    float64
	thunder    bool
	fog        bool
	ice        bool // precipitation at or below freezing
	tempDrop   bool
}

type wetHour struct {
	hour int
	kind precipKind
}

// buildTodayNarrative creates a short human-readable forecast for today.
func (n *PushNotifier) buildTodayNarrative(say i18n.Say, userID string, fav *models.Favorite) (NotificationPayload, error) {
	apiURL := openMeteoForecastURL(fav,
		"temperature_2m,precipitation,rain,showers,snowfall,weather_code,wind_gusts_10m",
		"uv_index_max,sunshine_duration,precipitation_probability_max",
		1,
	)
	var data reportForecast
	if err := n.getOpenMeteo(apiURL, &data); err != nil {
		return NotificationPayload{}, err
	}

	today := favoriteToday(fav)
	day := data.day(today)
	if h, ok := n.todaySunshineHours(fav, today); ok {
		day.sunHours = h
	}
	day.applyConsensus(n.consensusFor(userID, fav, today))
	headline, body := day.text(say, func(opts ...string) string { return opts[rand.Intn(len(opts))] })

	if n.warningsSvc != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		warns, werr := n.warningsSvc.GetWarningsForPoint(ctx, fav.Latitude, fav.Longitude)
		cancel()
		if werr == nil && len(warns) > 0 {
			w := mostSevereWarning(warns)
			headline = "⚠️ " + warningTitle(say, w)
			if w.Description != "" && !warningOnlyGerman(say, w) {
				body = w.Description + " — " + body
			}
		}
	}

	return NotificationPayload{
		Title: headline,
		Body:  body,
		Icon:  "/icon-192.png",
		Url:   "/weather",
		TTL:   pushKeepDay,
	}, nil
}

// reportForecast is the part of the Open-Meteo answer the report reads.
type reportForecast struct {
	Hourly struct {
		Time     []string   `json:"time"`
		Temp     []*float64 `json:"temperature_2m"`
		Prec     []*float64 `json:"precipitation"`
		Rain     []*float64 `json:"rain"`
		Showers  []*float64 `json:"showers"`
		Snowfall []*float64 `json:"snowfall"`
		Code     []*float64 `json:"weather_code"`
		Gusts    []*float64 `json:"wind_gusts_10m"`
	} `json:"hourly"`
	Daily struct {
		UVMax      []*float64 `json:"uv_index_max"`
		Sunshine   []*float64 `json:"sunshine_duration"`
		RainChance []*float64 `json:"precipitation_probability_max"`
	} `json:"daily"`
}

// day reads the values of the given date, all from the one model.
func (f reportForecast) day(date string) reportDay {
	d := reportDay{rainChance: widgetValueAt(f.Daily.RainChance, 0)}
	if uv := widgetValueAt(f.Daily.UVMax, 0); uv != nil {
		d.uvMax = *uv
	}
	if sun := widgetValueAt(f.Daily.Sunshine, 0); sun != nil {
		d.sunHours = *sun / 3600
	}

	var morning, afternoon []float64
	for i, t := range f.Hourly.Time {
		at, err := time.Parse("2006-01-02T15:04", t)
		if err != nil || !strings.HasPrefix(t, date) {
			continue
		}
		hour := at.Hour()
		temp := widgetValueAt(f.Hourly.Temp, i)
		if temp != nil {
			if d.low == nil || *temp < *d.low {
				d.low = temp
			}
			if d.high == nil || *temp > *d.high {
				d.high = temp
			}
			if hour >= 6 && hour <= 9 {
				morning = append(morning, *temp)
			}
			if hour >= 12 && hour <= 15 {
				afternoon = append(afternoon, *temp)
			}
		}
		if gust := widgetValueAt(f.Hourly.Gusts, i); gust != nil {
			d.maxGust = max(d.maxGust, *gust)
		}
		code := widgetCode(widgetValueAt(f.Hourly.Code, i))
		if code != nil {
			d.thunder = d.thunder || *code == 95 || *code == 96 || *code == 99
			d.fog = d.fog || *code == 45 || *code == 48
		}
		if prec := widgetValueAt(f.Hourly.Prec, i); prec != nil && *prec > 0.1 {
			rain := sumOf(widgetValueAt(f.Hourly.Rain, i), widgetValueAt(f.Hourly.Showers, i))
			kind := precipKindOfHour(rain, widgetValueAt(f.Hourly.Snowfall, i), temp, code)
			d.wet = append(d.wet, wetHour{hour: hour, kind: kind})
			d.ice = d.ice || kind == precipFreezing || (temp != nil && *temp <= 0)
		}
	}
	if m, a := meanOf(morning), meanOf(afternoon); m != nil && a != nil {
		d.tempDrop = *m-*a > 5
	}
	return d
}

func (d *reportDay) applyConsensus(c DayConsensus) {
	if c.High != nil && c.Low != nil {
		d.high, d.low = c.High, c.Low
	}
	if c.RainChance != nil {
		d.rainChance = c.RainChance
	}
}

// degrees rounds without the "-0" that %.0f writes.
func degrees(v float64) string {
	r := math.Round(v)
	if r == 0 {
		return "0"
	}
	return fmt.Sprintf("%.0f", r)
}

func (d reportDay) tempText(say i18n.Say) string {
	switch {
	case d.low == nil || d.high == nil:
		return "—"
	case *d.high-*d.low <= 3:
		return degrees(*d.high) + "°C"
	case *d.high >= 20:
		return say("bis zu %s°C", degrees(*d.high))
	}
	return say("%s bis %s°C", degrees(*d.low), degrees(*d.high))
}

// riskWord names the risk while no hour is wet, as coldRiskWord does in the app.
func (d reportDay) riskWord() string {
	if d.low != nil && d.high != nil {
		switch mid := (*d.low + *d.high) / 2; {
		case mid <= 0:
			return i18n.Mark("Schneerisiko")
		case mid <= 2:
			return i18n.Mark("Niederschlagsrisiko")
		}
	}
	return i18n.Mark("Regenrisiko")
}

// mainKind is the type of most wet hours, the first one on a tie.
func mainKind(wet []wetHour) precipKind {
	count := map[precipKind]int{}
	best := precipUnknown
	for _, h := range wet {
		count[h.kind]++
	}
	for _, h := range wet {
		if best == precipUnknown || count[h.kind] > count[best] {
			best = h.kind
		}
	}
	return best
}

// precipWindow names what falls and when: "Schnee, dann Regen heute 08:00–14:00 Uhr."
func precipWindow(say i18n.Say, wet []wetHour) string {
	if len(wet) == 0 {
		return ""
	}
	count := map[precipKind]int{}
	for _, h := range wet {
		count[h.kind]++
	}
	var kinds []string
	changes, last := -1, precipUnknown
	for _, h := range wet {
		// A single hour of something else in a long day is not worth a word, ice is.
		if h.kind != precipFreezing && count[h.kind]*100 < reportMinorShare*len(wet) {
			continue
		}
		if changes < 0 || h.kind != last {
			changes++
		}
		last = h.kind
		if noun := say(h.kind.noun()); !slices.Contains(kinds, noun) {
			kinds = append(kinds, noun)
		}
	}
	what := strings.Join(kinds, say(", dann "))
	if changes >= len(kinds) {
		end := len(kinds) - 1
		what = say("%s und %s im Wechsel", strings.Join(kinds[:end], ", "), kinds[end])
	}
	what = capitalized(what)
	from, to := wet[0].hour, wet[len(wet)-1].hour
	if from == to {
		return say("%s gegen %02d:00 Uhr.", what, from)
	}
	return say("%s heute %02d:00–%02d:00 Uhr.", what, from, to+1)
}

// text writes headline and body. pick chooses one of several phrasings.
func (d reportDay) text(say i18n.Say, pick func(...string) string) (headline, body string) {
	chance := 0.0
	if d.rainChance != nil {
		chance = *d.rainChance
	}
	// One model has rain, most of the others do not: no rain day, only a hint.
	unlikely := len(d.wet) > 0 && d.rainChance != nil && chance < reportUnlikelyRain
	wet := d.wet
	if unlikely {
		wet = nil
	}

	if len(wet) > 0 {
		headline, body = d.wetText(say, wet, chance, pick)
	} else {
		headline, body = d.dryText(say, pick)
		switch {
		case unlikely:
			body += say(" %s ist nicht ausgeschlossen (%.0f %%).", capitalized(say(mainKind(d.wet).noun())), chance)
		case chance >= reportLikelyRain:
			body += fmt.Sprintf(" %s %.0f %%.", say(d.riskWord()), chance)
		case chance < 20 && d.sunHours < 8:
			body += pick(say(" Bleibt aber trocken."), say(" Kein Niederschlag in Sicht."))
		}
	}

	if d.thunder {
		body += pick(say(" ⛈️ Gewitter möglich!"), say(" ⛈️ Gewittergefahr!"))
	}
	if d.maxGust >= 60 {
		headline += " 🌬️"
		word := say("Kräftige Böen")
		if d.maxGust >= reportStormGust {
			word = say("Sturmböen")
		}
		body += say(" %s bis %.0f km/h — Vorsicht draußen.", word, d.maxGust)
	}
	if d.uvMax >= 8 {
		body += say(" ☀️ UV-Index sehr hoch (%.0f) — unbedingt Sonnenschutz!", d.uvMax)
	} else if d.uvMax >= 6 {
		body += say(" ☀️ UV-Index hoch (%.0f) — Sonnenschutz empfohlen.", d.uvMax)
	}
	if d.tempDrop {
		body += pick(say(" 🌡️ Temperatursturz am Nachmittag — eine Schicht mehr einpacken."),
			say(" 🌡️ Es wird nachmittags deutlich kühler."))
	}
	if window := precipWindow(say, wet); window != "" {
		body = window + " " + body
	}
	return headline, body
}

func (d reportDay) wetText(say i18n.Say, wet []wetHour, chance float64, pick func(...string) string) (headline, body string) {
	from, to := wet[0].hour, wet[len(wet)-1].hour
	switch mainKind(wet) {
	case precipFreezing:
		headline = say("🧊 Gefrierender Regen")
		body = say("%s Dabei %s.", pick(say("Lieber mehr Zeit einplanen."), say("Wege und Straßen können spiegelglatt sein.")), d.tempText(say))
	case precipSnow, precipGraupel:
		headline = pick(say("❄️ Heute Schneefall"), say("❄️ Heute schneit es"))
		body = say("%s Dabei %s.", pick(say("Warm einpacken!"), say("Dick anziehen!")), d.tempText(say))
	case precipSleet:
		headline = pick(say("🌨️ Heute Schneeregen"), say("🌨️ Nasskalter Tag"))
		body = say("%s Dabei %s.", pick(say("Regenjacke und feste Schuhe helfen."), say("Warm und wasserdicht anziehen.")), d.tempText(say))
	default:
		if chance >= 80 {
			headline = pick(say("🌧️ Regentag"), say("🌧️ Heute wird es nass"))
			switch {
			case from > 8:
				body = pick(say("Den Vormittag noch trocken nutzen."), say("Noch Zeit vor dem Regen."))
			case to < 18:
				body = say("%s Der Regen hört gegen %02d Uhr auf.", pick(say("Durchhalten!"), say("Kopf hoch:")), to+1)
			default:
				body = pick(say("Schirm nicht vergessen, es wird nass."), say("Der Regenschirm ist heute dein bester Freund."))
			}
		} else {
			headline = pick(say("🌦️ Wechselhaft"), say("🌦️ Mal Sonne, mal Schauer"))
			body = pick(say("Ein launischer Tag."), say("Das Wetter kann sich nicht entscheiden."))
			if d.rainChance != nil {
				body += say(" Regenwahrscheinlichkeit bei %.0f%%.", chance)
			}
		}
		body += say(" Dabei %s.", d.tempText(say))
	}
	if d.ice {
		body += say(" ⚠️ Vorsicht Glätte!")
	}
	return headline, body
}

func (d reportDay) dryText(say i18n.Say, pick func(...string) string) (headline, body string) {
	high := 0.0
	if d.high != nil {
		high = *d.high
	}
	switch {
	case d.sunHours >= 8:
		headline = pick(say("☀️ Strahlender Sonnenschein!"), say("☀️ Sonne pur!"))
		switch {
		case high >= 25:
			body = say("%s bei %s. %s", pick(say("Ab nach draußen"), say("Perfektes Wetter")), d.tempText(say),
				pick(say("Ein toller Sommertag! 🍦"), say("Eis-Wetter! 🍦")))
		case high <= 15:
			body = say("%.0fh Sonne bei %s — in der Sonne angenehm.", d.sunHours, d.tempText(say))
		default:
			body = say("%s %.0fh Sonne bei %s.", pick(say("Genieß den Tag!"), say("Raus in die Sonne!")), d.sunHours, d.tempText(say))
		}
		return headline, body
	case d.sunHours >= 3:
		headline = pick(say("⛅ Heiter bis wolkig"), say("⛅ Etwas Sonne dabei"))
		body = say("%s — etwa %.0fh Sonne bei %s.",
			pick(say("Ab und zu zeigt sich die Sonne"), say("Zwischendurch sonnig")), d.sunHours, d.tempText(say))
	default:
		headline = pick(say("☁️ Meist bewölkt"), say("☁️ Grauer Tag"))
		body = say("%s bei %s.",
			pick(say("Die Sonne macht sich heute rar"), say("Wolken dominieren den Himmel")), d.tempText(say))
	}
	if d.fog {
		headline = say("🌫️ Neblig trüb")
		body += pick(say(" Zudem Nebel."), say(" Stellenweise neblig."))
	}
	return headline, body
}

// buildTodaySummary is the plain fallback when the hourly request fails.
func (n *PushNotifier) buildTodaySummary(say i18n.Say, userID string, fav *models.Favorite) (NotificationPayload, error) {
	apiURL := openMeteoForecastURL(fav,
		"",
		"temperature_2m_max,temperature_2m_min,precipitation_probability_max,uv_index_max",
		1,
	)
	var data struct {
		Daily struct {
			High       []*float64 `json:"temperature_2m_max"`
			Low        []*float64 `json:"temperature_2m_min"`
			RainChance []*float64 `json:"precipitation_probability_max"`
			UVMax      []*float64 `json:"uv_index_max"`
		} `json:"daily"`
	}
	if err := n.getOpenMeteo(apiURL, &data); err != nil {
		return NotificationPayload{}, err
	}

	day := reportDay{
		high:       widgetValueAt(data.Daily.High, 0),
		low:        widgetValueAt(data.Daily.Low, 0),
		rainChance: widgetValueAt(data.Daily.RainChance, 0),
	}
	day.applyConsensus(n.consensusFor(userID, fav, favoriteToday(fav)))

	var parts []string
	if day.high != nil && day.low != nil {
		parts = append(parts, fmt.Sprintf("Max %s°C / Min %s°C", degrees(*day.high), degrees(*day.low)))
	}
	if day.rainChance != nil {
		parts = append(parts, fmt.Sprintf("%s: %.0f%%", say(day.riskWord()), *day.rainChance))
	}
	if uv := widgetValueAt(data.Daily.UVMax, 0); uv != nil {
		parts = append(parts, fmt.Sprintf("UV: %.0f", *uv))
	}
	if len(parts) == 0 {
		return NotificationPayload{}, fmt.Errorf("open-meteo: no values for today")
	}
	return NotificationPayload{
		Title: say("Täglicher Wetterbericht"),
		Body:  fav.GetDisplayName() + ": " + strings.Join(parts, " · "),
		Icon:  "/icon-192.png",
		Url:   "/weather",
		TTL:   pushKeepDay,
	}, nil
}
