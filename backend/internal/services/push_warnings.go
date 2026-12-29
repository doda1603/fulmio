package services

import (
	"context"
	"log"
	"strings"
	"time"

	"fulmio/backend/internal/i18n"
	"fulmio/backend/internal/models"
)

const (
	// The scan shares the 5-minute rhythm of the DWD loops. Its first run is
	// offset behind them (they start at 0, 100 and 200 seconds), so the CAP
	// downloads do not hit memory at the same moment.
	warningScanFirstDelay = 4 * time.Minute
	warningScanInterval   = 5 * time.Minute
	warningFetchTimeout   = 8 * time.Second
	// A warning without an end stays remembered this long.
	warningDefaultMemory = 24 * time.Hour
	warningBodyMaxRunes  = 180
	warningPruneGrace    = 2 * time.Hour
)

// warningAlertKey identifies a hazard across renewals and level changes: DWD
// issues a new CAP identifier for every update, and its event name carries the
// level (WINDBÖEN, STURMBÖEN). The group stays the same, Meteoalarm has none.
func warningAlertKey(w WeatherWarning) string {
	name := w.Group
	if name == "" {
		name = w.Event
	}
	key := "warning:" + strings.ToLower(strings.TrimSpace(name))
	if len(key) > 128 {
		key = key[:128]
	}
	return key
}

func warningMemoryEnd(w WeatherWarning, now time.Time) time.Time {
	if w.Expires.IsZero() {
		return now.Add(warningDefaultMemory)
	}
	return w.Expires
}

// warningScanResult separates warnings to push from warnings that were pushed
// before and only need their remembered end moved.
type warningScanResult struct {
	push    []WeatherWarning
	renewed []WeatherWarning
}

// selectWarningsToPush decides per event: a new event is pushed, so is one
// whose level rose. During quiet hours only level 3 and up gets through; the
// rest stays unmarked and goes out once the quiet time ends, if still active.
func selectWarningsToPush(warnings []WeatherWarning, sent map[string]models.PushAlertSent, prefs models.PushPreferences, quiet bool) warningScanResult {
	minRank := models.SeverityRank(prefs.WarningMinSeverity)
	best := make(map[string]WeatherWarning, len(warnings))
	for _, w := range warnings {
		key := warningAlertKey(w)
		if prev, ok := best[key]; !ok || models.SeverityRank(w.Severity) > models.SeverityRank(prev.Severity) {
			best[key] = w
		}
	}

	var result warningScanResult
	for key, w := range best {
		rank := models.SeverityRank(w.Severity)
		known, seen := sent[key]
		switch {
		case rank < minRank:
		case seen && rank <= known.SeverityRank:
			result.renewed = append(result.renewed, w)
		case quiet && rank < models.SeverityRank(models.SeveritySevere):
		default:
			result.push = append(result.push, w)
		}
	}
	return result
}

// mostSevereWarning returns the highest level; ties keep the feed order.
func mostSevereWarning(warnings []WeatherWarning) WeatherWarning {
	best := warnings[0]
	for _, w := range warnings[1:] {
		if models.SeverityRank(w.Severity) > models.SeverityRank(best.Severity) {
			best = w
		}
	}
	return best
}

func warningTimeLabel(say i18n.Say, t, now time.Time) string {
	local := t.In(now.Location())
	switch local.Format("2006-01-02") {
	case now.Format("2006-01-02"):
		return local.Format("15:04")
	case now.AddDate(0, 0, 1).Format("2006-01-02"):
		return say("morgen %s", local.Format("15:04"))
	}
	return local.Format(say("02.01. 15:04"))
}

func truncateRunes(s string, max int) string {
	runes := []rune(strings.TrimSpace(s))
	if len(runes) <= max {
		return string(runes)
	}
	return strings.TrimSpace(string(runes[:max-1])) + "…"
}

// dwdHazards are the events of the DWD. It writes in German, so another language gets the name of
// the hazard with its times, and the text of the DWD stays in the app.
var dwdHazards = []string{
	i18n.Mark("FROST"), i18n.Mark("STRENGER FROST"), i18n.Mark("GLÄTTE"), i18n.Mark("GLATTEIS"), i18n.Mark("LEITERSEILSCHWINGUNGEN"),
	i18n.Mark("GEWITTER"), i18n.Mark("STARKES GEWITTER"), i18n.Mark("SCHWERES GEWITTER"), i18n.Mark("EXTREMES GEWITTER"),
	i18n.Mark("WINDBÖEN"), i18n.Mark("STURMBÖEN"), i18n.Mark("SCHWERE STURMBÖEN"), i18n.Mark("ORKANARTIGE BÖEN"), i18n.Mark("ORKANBÖEN"), i18n.Mark("EXTREME ORKANBÖEN"),
	i18n.Mark("STARKWIND"), i18n.Mark("STURM"), i18n.Mark("SCHWERER STURM"), i18n.Mark("ORKANARTIGER STURM"), i18n.Mark("ORKAN"),
	i18n.Mark("STARKREGEN"), i18n.Mark("HEFTIGER STARKREGEN"), i18n.Mark("EXTREM HEFTIGER STARKREGEN"),
	i18n.Mark("DAUERREGEN"), i18n.Mark("ERGIEBIGER DAUERREGEN"), i18n.Mark("EXTREM ERGIEBIGER DAUERREGEN"),
	i18n.Mark("LEICHTER SCHNEEFALL"), i18n.Mark("SCHNEEFALL"), i18n.Mark("STARKER SCHNEEFALL"), i18n.Mark("EXTREM STARKER SCHNEEFALL"),
	i18n.Mark("SCHNEEVERWEHUNG"), i18n.Mark("STARKE SCHNEEVERWEHUNG"), i18n.Mark("EXTREM STARKE SCHNEEVERWEHUNG"),
	i18n.Mark("TAUWETTER"), i18n.Mark("STARKES TAUWETTER"), i18n.Mark("NEBEL"), i18n.Mark("HITZE"), i18n.Mark("STARKE HITZE"), i18n.Mark("EXTREME HITZE"), i18n.Mark("UV-INDEX"),
}

// warningHazard is the hazard behind an event name, "" for one that is not in the list. The names of
// thunderstorms go on with what comes along ("SCHWERES GEWITTER mit ORKANBÖEN"), the start is enough.
func warningHazard(w WeatherWarning) string {
	event, found := strings.ToUpper(strings.TrimSpace(w.Event)), ""
	for _, hazard := range dwdHazards {
		if (event == hazard || strings.HasPrefix(event, hazard+" ")) && len(hazard) > len(found) {
			found = hazard
		}
	}
	return found
}

// warningOnlyGerman: a text of the DWD for somebody who has chosen another language.
func warningOnlyGerman(say i18n.Say, w WeatherWarning) bool {
	return w.Scope == "" && !say.German()
}

func warningTitle(say i18n.Say, w WeatherWarning) string {
	if hazard := warningHazard(w); hazard != "" && warningOnlyGerman(say, w) {
		return say("Amtliche Warnung: %s", say(hazard))
	}
	if headline := strings.TrimSpace(w.Headline); headline != "" {
		return headline
	}
	return w.Event
}

// formatWarningPayload builds the push for one warning; further new warnings
// in the same scan are named as a count.
func formatWarningPayload(say i18n.Say, w WeatherWarning, others int, place string, now time.Time) NotificationPayload {
	w = w.spoken(say)
	var when string
	switch {
	case !w.Onset.IsZero() && w.Onset.After(now) && !w.Expires.IsZero():
		when = say("Ab %s bis %s Uhr.", warningTimeLabel(say, w.Onset, now), warningTimeLabel(say, w.Expires, now))
	case !w.Onset.IsZero() && w.Onset.After(now):
		when = say("Ab %s Uhr.", warningTimeLabel(say, w.Onset, now))
	case !w.Expires.IsZero():
		when = say("Bis %s Uhr.", warningTimeLabel(say, w.Expires, now))
	}

	parts := make([]string, 0, 3)
	if place = strings.TrimSpace(place); place != "" {
		parts = append(parts, place+":")
	}
	if when != "" {
		parts = append(parts, when)
	}
	if d := truncateRunes(w.Description, warningBodyMaxRunes); d != "" && !warningOnlyGerman(say, w) {
		parts = append(parts, d)
	}
	if others > 0 {
		parts = append(parts, say("Dazu %d weitere Warnung(en).", others))
	}

	return NotificationPayload{
		Title: "⚠️ " + warningTitle(say, w),
		Body:  strings.Join(parts, " "),
		Icon:  "/icon-192.png",
		Url:   "/weather",
		TTL:   3 * time.Hour, Urgent: true,
	}
}

// checkWarningAlerts pushes official warnings for each user's primary favorite
// as soon as they appear, not only in the morning report.
func (n *PushNotifier) checkWarningAlerts(subs []models.PushSubscription, favs *tickFavorites, prefs map[string]models.PushPreferences) {
	now := time.Now()
	if n.warningsSvc == nil || now.Before(n.nextWarningScan) {
		return
	}
	n.nextWarningScan = now.Add(warningScanInterval)

	byUser := make(map[string][]models.PushSubscription, len(subs))
	for _, sub := range subs {
		if prefs[sub.UserID].WarningsEnabled {
			byUser[sub.UserID] = append(byUser[sub.UserID], sub)
		}
	}
	if len(byUser) == 0 {
		return
	}
	userIDs := make([]string, 0, len(byUser))
	for id := range byUser {
		userIDs = append(userIDs, id)
	}
	// Rows stay readable past their end: an extension can reach the feed just
	// before the old end and the scan just after it.
	sent, err := n.pushRepo.GetAlertsSent(userIDs, now.Add(-warningPruneGrace))
	if err != nil {
		log.Printf("warning push: loading sent alerts failed: %v", err)
		return
	}

	for userID, userSubs := range byUser {
		fav, err := favs.get(userID)
		if err != nil || fav == nil {
			continue
		}
		warnings, err := warningsForFavorite(n.warningsSvc, n.meteoalarmSvc, fav)
		if err != nil {
			log.Printf("warning push: loading warnings failed: %v", err)
			continue
		}
		n.sendUserWarnings(userSubs, fav, warnings, sent[userID], prefs[userID], now)
	}

	if err := n.pushRepo.PruneAlertsSent(now.Add(-warningPruneGrace)); err != nil {
		log.Printf("warning push: pruning failed: %v", err)
	}
}

// warningsForFavorite uses the DWD inside Germany and Meteoalarm elsewhere.
// Abroad only warnings matched to the place count, not those of the country.
func warningsForFavorite(warningsSvc *WeatherWarningsService, meteoalarmSvc *MeteoalarmService, fav *models.Favorite) ([]WeatherWarning, error) {
	if place, abroad := favoriteAbroad(fav); abroad && meteoalarmSvc != nil {
		all, err := meteoalarmSvc.GetWarnings(place)
		if err != nil {
			return nil, err
		}
		local := make([]WeatherWarning, 0, len(all))
		for _, w := range all {
			if w.Scope == AbroadScopeLocal {
				local = append(local, w)
			}
		}
		return local, nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), warningFetchTimeout)
	defer cancel()
	return warningsSvc.GetWarningsForPoint(ctx, fav.Latitude, fav.Longitude)
}

// sendUserWarnings pushes to all of the user's devices and remembers a warning
// only once at least one device got it, so failed sends are retried.
func (n *PushNotifier) sendUserWarnings(subs []models.PushSubscription, fav *models.Favorite, warnings []WeatherWarning, sent map[string]models.PushAlertSent, prefs models.PushPreferences, now time.Time) {
	local := localTime(subs[0])
	result := selectWarningsToPush(warnings, sent, prefs, prefs.InQuietHours(local))

	for _, w := range result.renewed {
		key := warningAlertKey(w)
		end := warningMemoryEnd(w, now)
		if end.After(sent[key].ExpiresAt) {
			n.rememberAlert(subs[0].UserID, key, sent[key].SeverityRank, end, sent[key].SentAt)
		}
	}
	if len(result.push) == 0 {
		return
	}

	top := mostSevereWarning(result.push)
	payload := formatWarningPayload(sayFor(subs), top, len(result.push)-1, fav.GetDisplayName(), local)
	if !n.sendToDevices(subs, payload, "warning") {
		return
	}
	for _, w := range result.push {
		n.rememberAlert(subs[0].UserID, warningAlertKey(w), models.SeverityRank(w.Severity), warningMemoryEnd(w, now), now)
	}
}

func (n *PushNotifier) rememberAlert(userID, key string, rank int, expires, sentAt time.Time) {
	err := n.pushRepo.SaveAlertSent(models.PushAlertSent{
		UserID:       userID,
		AlertKey:     key,
		SeverityRank: rank,
		ExpiresAt:    expires,
		SentAt:       sentAt,
	})
	if err != nil {
		log.Printf("warning push: remembering alert failed: %v", err)
	}
}
