package services

import (
	"strings"
	"sync"
	"testing"
	"time"

	"fulmio/backend/internal/i18n"
	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
)

// The other tests check the German texts
var german = i18n.In("de")

func TestPushSpeaksTheLanguageOfTheAccount(t *testing.T) {
	english := sayFor([]models.PushSubscription{{Language: "en"}})
	// Devices of an account nobody knows a language of, and none at all
	for _, devices := range [][]models.PushSubscription{nil, {{}}, {{Language: "de"}}} {
		if !sayFor(devices).German() {
			t.Errorf("%v: want German", devices)
		}
	}

	snow, rain := wetHours(precipSnow, 8, 11), wetHours(precipRain, 12, 15)
	if got := precipWindow(english, append(snow, rain...)); got != "Snow, then rain today 08:00–16:00." {
		t.Error(got)
	}
	headline, body := reportDay{low: ptr(-3.0), high: ptr(-0.3), rainChance: ptr(90.0), wet: snow, ice: true}.text(english, firstOption)
	if headline != "❄️ Snowfall today" || body != "Snow today 08:00–12:00. Wrap up warm! Temperatures: 0°C. ⚠️ Watch out for ice!" {
		t.Errorf("%q, %q", headline, body)
	}
	if got := formatNowcastBody(english, precipFreezing, 12, ""); got != "Freezing rain in 12 minutes at your place. Careful, it may get icy." {
		t.Error(got)
	}
	if p := shoppingTripPayload(english, ShoppingTrip{Shopper: "Ben", Open: 3}); p.Title != "Ben is going shopping now" || p.Body != "“Shared list”: 3 items to buy. Anything missing?" {
		t.Errorf("%+v", p)
	}
	sent := repository.CrewSent{Message: models.CrewMessage{AuthorName: "Anna", Images: []models.CrewImage{{}}}, Channel: models.CrewChannel{Name: "general", Kind: models.CrewKindText}}
	if p := crewPushPayload(english, sent, "Family", false); p.Title != "Anna in #general (Family)" || p.Body != "Sent a picture" {
		t.Errorf("%+v", p)
	}
}

func TestWarningsOfTheDWDInAnotherLanguage(t *testing.T) {
	english, now := i18n.In("en"), time.Date(2026, 12, 29, 12, 0, 0, 0, time.UTC)
	w := WeatherWarning{Event: "SCHWERES GEWITTER mit ORKANBÖEN", Headline: "Amtliche UNWETTERWARNUNG vor SCHWEREM GEWITTER", Description: "Es treten Gewitter auf.", Expires: now.Add(26 * time.Hour)}
	if p := formatWarningPayload(english, w, 1, "Freiburg", now); p.Title != "⚠️ Official warning: severe thunderstorms" || p.Body != "Freiburg: Until tomorrow 14:00. And 1 more warning(s)." {
		t.Errorf("%+v", p)
	}
	if p := formatWarningPayload(german, w, 0, "Freiburg", now); p.Title != "⚠️ "+w.Headline || !strings.Contains(p.Body, w.Description) {
		t.Errorf("%+v", p)
	}
	// Abroad the feed speaks for itself, and a hazard we do not know keeps its name
	abroad := WeatherWarning{Event: "Wind", Headline: "Strong wind", Description: "Gusts up to 80 km/h", Scope: AbroadScopeLocal}
	if p := formatWarningPayload(english, abroad, 0, "", now); p.Title != "⚠️ Strong wind" || p.Body != abroad.Description {
		t.Errorf("%+v", p)
	}
	if got := warningTitle(english, WeatherWarning{Event: "NEUES", Headline: "Amtliche WARNUNG vor NEUEM"}); got != "Amtliche WARNUNG vor NEUEM" {
		t.Error(got)
	}
}

// One trip, and everybody hears of it in their own language.
func TestOneMessageForSeveralLanguages(t *testing.T) {
	store := &fakePushStore{subs: []models.PushSubscription{
		{ID: "a", UserID: "anna", Endpoint: "anna", TimeZone: "UTC", Enabled: true, Language: "de"},
		{ID: "e", UserID: "emma", Endpoint: "emma", TimeZone: "UTC", Enabled: true, Language: "en"},
	}}
	var mu sync.Mutex
	titles := map[string]string{}
	n := &PushNotifier{pushRepo: store, sendFn: func(endpoint, _, _ string, payload NotificationPayload) error {
		mu.Lock()
		defer mu.Unlock()
		titles[endpoint] = payload.Title
		return nil
	}}
	n.SetShoppingNotifications(fakeShoppingSettings{})
	n.SendShoppingTrip(ShoppingTrip{Shopper: "Ben", Open: 1}, []models.ShoppingListMember{{UserID: "anna", Username: "anna"}, {UserID: "emma", Username: "emma"}})
	if titles["anna"] != "Ben geht jetzt einkaufen" || titles["emma"] != "Ben is going shopping now" {
		t.Errorf("%v", titles)
	}
}
