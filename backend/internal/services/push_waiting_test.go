package services

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
)

func TestPushTellsWhatStillWaits(t *testing.T) {
	encoded := func(p NotificationPayload) string {
		raw, err := json.Marshal(p)
		if err != nil {
			t.Fatal(err)
		}
		return string(raw)
	}
	// Other modules know nothing of the number and must not clear it
	if got := encoded(NotificationPayload{Title: "Regen"}); strings.Contains(got, "app_badge") || strings.Contains(got, "waiting") {
		t.Errorf("weather: %s", got)
	}
	p := NotificationPayload{}
	p.addWaiting(models.CrewWaiting{Tags: []string{}})
	if got := encoded(p); !strings.Contains(got, `"app_badge":0`) || !strings.Contains(got, `"waiting":[]`) {
		t.Errorf("nothing waits any more: %s", got)
	}

	many := models.CrewWaiting{Count: 7}
	for i := range crewPushWaiting + 1 {
		many.Tags = append(many.Tags, fmt.Sprintf("crew-%036d", i))
	}
	p = NotificationPayload{}
	p.addWaiting(many)
	if p.Waiting != nil || *p.AppBadge != 7 {
		t.Errorf("a list cut short would close what is still unread: %+v", p)
	}
	p.addWaiting(models.CrewWaiting{Tags: many.Tags[:crewPushWaiting]})
	if got := p.Waiting[0]; got != "crew-00000000" || len(p.Waiting) != crewPushWaiting {
		t.Errorf("%d tags, the first is %q", len(p.Waiting), got)
	}
	p.Title, p.Body, p.Url = strings.Repeat("ü", 120), strings.Repeat("ü", 140), "/crew?c="+strings.Repeat("a", 36)
	if size := len(encoded(p)); size > 3000 {
		t.Errorf("%d bytes, a push message holds a little under 4000", size)
	}
}

// Whoever is locked out of Crew hears of it once, and nothing of Crew stays behind on the device.
func TestCrewLockedPayload(t *testing.T) {
	sent, err := json.Marshal(crewLockedPayload(german))
	if err != nil {
		t.Fatal(err)
	}
	for _, part := range []string{`"app_badge":0`, `"waiting":[]`, `"tag":"report-about"`, `"url":"/crew"`} {
		if !strings.Contains(string(sent), part) {
			t.Errorf("%s is missing in %s", part, sent)
		}
	}
}

// The lock screen shows nothing the filter has found, and one member's choice does not change what the next one gets.
func TestCrewPushVeiled(t *testing.T) {
	message := models.CrewMessage{AuthorName: "ben", Body: "du Hurensohn", Veiled: true}
	sent := repository.CrewSent{Message: message, Channel: models.CrewChannel{ID: "c", Kind: models.CrewKindDirect}}
	hidden, open := crewPushPayload(german, sent, "", true), crewPushPayload(german, sent, "", false)
	if hidden.Body != crewVeiled || hidden.Title != "ben" || open.Body != message.Body {
		t.Errorf("hidden %+v, open %+v", hidden, open)
	}
}
