package services

import (
	"log"
	"strings"
	"time"

	"fulmio/backend/internal/i18n"
	"fulmio/backend/internal/models"
)

// pollenPushMinValue is the DWD index from which a plant is worth a push:
// 2 means "mittlere Belastung".
const pollenPushMinValue = 2.0

const pollenAlertMemory = 36 * time.Hour

// pollenIndexLabels maps the DWD scale to its value and its German wording.
var pollenIndexLabels = map[string]struct {
	value float64
	label string
}{
	"2":   {2, i18n.Mark("mittel")},
	"2-3": {2.5, i18n.Mark("mittel bis hoch")},
	"3":   {3, i18n.Mark("hoch")},
}

// formatPollenPush lists the selected plants with a relevant load today. It
// returns false when none of them bothers the user.
func formatPollenPush(say i18n.Say, types []string, pollen map[string]DWDPollenForecast, place string) (NotificationPayload, bool) {
	entries := make([]string, 0, len(types))
	for _, key := range types {
		forecast, ok := pollen[key]
		if !ok {
			continue
		}
		index, ok := pollenIndexLabels[forecast.Today]
		if !ok || index.value < pollenPushMinValue {
			continue
		}
		name := forecast.NameDE
		if name == "" {
			name = key
		}
		entries = append(entries, say(name)+" "+say(index.label))
	}
	if len(entries) == 0 {
		return NotificationPayload{}, false
	}
	body := strings.Join(entries, ", ") + "."
	if place = strings.TrimSpace(place); place != "" {
		body = place + ": " + body
	}
	return NotificationPayload{
		Title: say("🌾 Pollenflug heute"),
		Body:  body,
		Icon:  "/icon-192.png",
		Url:   "/weather",
		TTL:   pushKeepDay,
	}, true
}

// checkPollenAlerts sends one note per day at the report time, independent of
// whether the report itself is enabled.
func (n *PushNotifier) checkPollenAlerts(subs []models.PushSubscription, favs *tickFavorites, prefs map[string]models.PushPreferences) {
	if n.pollenSvc == nil {
		return
	}
	byUser := make(map[string][]models.PushSubscription)
	for _, sub := range subs {
		p := prefs[sub.UserID]
		if p.PollenEnabled && p.PollenTypes != "" && p.IsReportTime(localTime(sub), reportWindow) {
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
	now := time.Now()
	sent, err := n.pushRepo.GetAlertsSent(userIDs, now)
	if err != nil {
		log.Printf("pollen push: loading sent alerts failed: %v", err)
		return
	}

	for userID, userSubs := range byUser {
		key := "pollen:" + localTime(userSubs[0]).Format("2006-01-02")
		if _, done := sent[userID][key]; done {
			continue
		}
		fav, err := favs.get(userID)
		if err != nil || fav == nil {
			continue
		}
		pollen, err := n.pollenSvc.GetPollenForCoords(fav.Latitude, fav.Longitude)
		if err != nil {
			log.Printf("pollen push: %v", err)
			continue
		}
		if pollen == nil {
			continue // outside Germany
		}
		payload, ok := formatPollenPush(sayFor(userSubs), prefs[userID].PollenTypeList(), pollen.Pollen, fav.GetDisplayName())
		if !ok {
			continue
		}
		if n.sendToDevices(userSubs, payload, "pollen") {
			n.rememberAlert(userID, key, 0, now.Add(pollenAlertMemory), now)
		}
	}
}
