package services

import (
	"context"
	"fmt"
	"log"
	"strings"
	"time"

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

func warningTimeLabel(t, now time.Time) string {
	local := t.In(now.Location())
	switch local.Format("2006-01-02") {
	case now.Format("2006-01-02"):
		return local.Format("15:04")
	case now.AddDate(0, 0, 1).Format("2006-01-02"):
		return "morgen " + local.Format("15:04")
	}
	return local.Format("02.01. 15:04")
}

func truncateRunes(s string, max int) string {
	runes := []rune(strings.TrimSpace(s))
	if len(runes) <= max {
		return string(runes)
	}
	return strings.TrimSpace(string(runes[:max-1])) + "…"
}

// formatWarningPayload builds the push for one warning; further new warnings
// in the same scan are named as a count.
func formatWarningPayload(w WeatherWarning, others int, place string, now time.Time) NotificationPayload {
	var when string
	switch {
	case !w.Onset.IsZero() && w.Onset.After(now) && !w.Expires.IsZero():
		when = fmt.Sprintf("Ab %s bis %s Uhr.", warningTimeLabel(w.Onset, now), warningTimeLabel(w.Expires, now))
	case !w.Onset.IsZero() && w.Onset.After(now):
		when = fmt.Sprintf("Ab %s Uhr.", warningTimeLabel(w.Onset, now))
	case !w.Expires.IsZero():
		when = fmt.Sprintf("Bis %s Uhr.", warningTimeLabel(w.Expires, now))
	}

	parts := make([]string, 0, 3)
	if place = strings.TrimSpace(place); place != "" {
		parts = append(parts, place+":")
	}
	if when != "" {
		parts = append(parts, when)
	}
	if d := truncateRunes(w.Description, warningBodyMaxRunes); d != "" {
		parts = append(parts, d)
	}
	if others > 0 {
		parts = append(parts, fmt.Sprintf("Dazu %d weitere Warnung(en).", others))
	}

	headline := strings.TrimSpace(w.Headline)
	if headline == "" {
		headline = w.Event
	}
	return NotificationPayload{
		Title: "⚠️ " + headline,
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
	payload := formatWarningPayload(top, len(result.push)-1, fav.GetDisplayName(), local)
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
