package services

import (
	"errors"
	"strings"
	"testing"
	"time"

	"fulmio/backend/internal/models"
)

func testWarning(event, severity string) WeatherWarning {
	return WeatherWarning{ID: event + severity, Event: event, Severity: severity, Headline: "Amtliche WARNUNG vor " + event}
}

func alertKeys(warnings []WeatherWarning) []string {
	keys := make([]string, 0, len(warnings))
	for _, w := range warnings {
		keys = append(keys, w.Event+"/"+w.Severity)
	}
	return keys
}

func TestSelectWarningsToPush(t *testing.T) {
	defaults := models.DefaultPushPreferences("u")
	storm := testWarning("STURMBÖEN", models.SeverityModerate)
	frost := testWarning("FROST", models.SeverityMinor)
	severe := testWarning("ORKANBÖEN", models.SeveritySevere)

	t.Run("new warning above the minimum", func(t *testing.T) {
		got := selectWarningsToPush([]WeatherWarning{storm}, nil, defaults, false)
		if len(got.push) != 1 || len(got.renewed) != 0 {
			t.Fatalf("got %+v", got)
		}
	})

	t.Run("below the minimum stays silent", func(t *testing.T) {
		got := selectWarningsToPush([]WeatherWarning{frost}, nil, defaults, false)
		if len(got.push) != 0 || len(got.renewed) != 0 {
			t.Fatalf("got %+v", got)
		}
	})

	t.Run("a renewal with a new CAP id is not pushed again", func(t *testing.T) {
		renewed := storm
		renewed.ID = "another-cap-identifier"
		sent := map[string]models.PushAlertSent{
			warningAlertKey(storm): {SeverityRank: models.SeverityRank(storm.Severity)},
		}
		got := selectWarningsToPush([]WeatherWarning{renewed}, sent, defaults, false)
		if len(got.push) != 0 || len(got.renewed) != 1 {
			t.Fatalf("got %+v", got)
		}
	})

	t.Run("a higher level is pushed again", func(t *testing.T) {
		raised := testWarning("STURMBÖEN", models.SeveritySevere)
		sent := map[string]models.PushAlertSent{
			warningAlertKey(storm): {SeverityRank: models.SeverityRank(storm.Severity)},
		}
		got := selectWarningsToPush([]WeatherWarning{raised}, sent, defaults, false)
		if len(got.push) != 1 {
			t.Fatalf("got %+v", got)
		}
	})

	t.Run("a lower level of the same hazard stays silent", func(t *testing.T) {
		before := testWarning("SCHWERE STURMBÖEN", models.SeveritySevere)
		before.Group = "WIND"
		after := testWarning("STURMBÖEN", models.SeverityModerate)
		after.Group = "WIND"
		sent := map[string]models.PushAlertSent{
			warningAlertKey(before): {SeverityRank: models.SeverityRank(before.Severity)},
		}
		got := selectWarningsToPush([]WeatherWarning{after}, sent, defaults, false)
		if len(got.push) != 0 || len(got.renewed) != 1 {
			t.Fatalf("got %+v", got)
		}
	})

	t.Run("a higher level of the same hazard is pushed", func(t *testing.T) {
		before := testWarning("WINDBÖEN", models.SeverityMinor)
		before.Group = "WIND"
		after := testWarning("STURMBÖEN", models.SeverityModerate)
		after.Group = "WIND"
		sent := map[string]models.PushAlertSent{
			warningAlertKey(before): {SeverityRank: models.SeverityRank(before.Severity)},
		}
		if got := selectWarningsToPush([]WeatherWarning{after}, sent, defaults, false); len(got.push) != 1 {
			t.Fatalf("got %+v", got)
		}
	})

	t.Run("quiet hours hold back level 2 but not level 3", func(t *testing.T) {
		got := selectWarningsToPush([]WeatherWarning{storm, severe}, nil, defaults, true)
		if keys := alertKeys(got.push); len(keys) != 1 || keys[0] != "ORKANBÖEN/Severe" {
			t.Fatalf("got %v", keys)
		}
	})

	t.Run("several areas of one event count once with the highest level", func(t *testing.T) {
		got := selectWarningsToPush([]WeatherWarning{storm, testWarning("STURMBÖEN", models.SeveritySevere)}, nil, defaults, false)
		if keys := alertKeys(got.push); len(keys) != 1 || keys[0] != "STURMBÖEN/Severe" {
			t.Fatalf("got %v", keys)
		}
	})
}

func TestFormatWarningPayload(t *testing.T) {
	berlin, err := time.LoadLocation("Europe/Berlin")
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 10, 30, 14, 0, 0, 0, berlin)

	w := testWarning("STURMBÖEN", models.SeverityModerate)
	w.Description = "Es treten Sturmböen um 80 km/h auf."
	w.Onset = now.Add(4 * time.Hour)
	w.Expires = now.Add(20 * time.Hour)

	p := formatWarningPayload(german, w, 2, "Hamburg", now)
	if !strings.HasPrefix(p.Title, "⚠️ Amtliche WARNUNG") {
		t.Fatalf("title %q", p.Title)
	}
	for _, want := range []string{"Hamburg:", "Ab 18:00 bis morgen 10:00 Uhr.", "Sturmböen um 80", "2 weitere"} {
		if !strings.Contains(p.Body, want) {
			t.Errorf("body %q misses %q", p.Body, want)
		}
	}

	running := w
	running.Onset = now.Add(-time.Hour)
	running.Expires = now.Add(2 * time.Hour)
	if p := formatWarningPayload(german, running, 0, "", now); !strings.HasPrefix(p.Body, "Bis 16:00 Uhr.") {
		t.Fatalf("running warning body %q", p.Body)
	}

	long := w
	long.Description = strings.Repeat("ä", warningBodyMaxRunes+50)
	if body := formatWarningPayload(german, long, 0, "", now).Body; !strings.HasSuffix(body, "…") || len([]rune(body)) > warningBodyMaxRunes+40 {
		t.Fatalf("description not shortened: %d runes", len([]rune(body)))
	}
}

func TestMostSevereWarning(t *testing.T) {
	got := mostSevereWarning([]WeatherWarning{
		testWarning("A", models.SeverityMinor),
		testWarning("B", models.SeveritySevere),
		testWarning("C", models.SeverityModerate),
	})
	if got.Event != "B" {
		t.Fatalf("got %s", got.Event)
	}
}

func TestSendUserWarnings(t *testing.T) {
	sub := models.PushSubscription{UserID: "u", Endpoint: "e", TimeZone: "UTC"}
	fav := &models.Favorite{Name: "Hamburg"}
	storm := testWarning("STURMBÖEN", models.SeverityModerate)
	prefs := models.DefaultPushPreferences("u")
	now := time.Now()

	t.Run("reaches every device and is remembered", func(t *testing.T) {
		store := &fakePushStore{}
		sends := 0
		n := &PushNotifier{pushRepo: store, sendFn: func(_, _, _ string, _ NotificationPayload) error {
			sends++
			return nil
		}}
		n.sendUserWarnings([]models.PushSubscription{sub, sub}, fav, []WeatherWarning{storm}, nil, prefs, now)
		if sends != 2 || len(store.saved) != 1 {
			t.Fatalf("sends=%d saved=%d", sends, len(store.saved))
		}
	})

	t.Run("a failed send stays unremembered for the retry", func(t *testing.T) {
		store := &fakePushStore{}
		n := &PushNotifier{pushRepo: store, sendFn: func(_, _, _ string, _ NotificationPayload) error {
			return errors.New("push service down")
		}}
		n.sendUserWarnings([]models.PushSubscription{sub}, fav, []WeatherWarning{storm}, nil, prefs, now)
		if len(store.saved) != 0 {
			t.Fatalf("saved %+v", store.saved)
		}
	})

	t.Run("a renewal only moves the remembered end", func(t *testing.T) {
		store := &fakePushStore{}
		n := &PushNotifier{pushRepo: store, sendFn: func(_, _, _ string, _ NotificationPayload) error {
			t.Fatal("renewal must not push")
			return nil
		}}
		renewed := storm
		renewed.Expires = now.Add(6 * time.Hour)
		sent := map[string]models.PushAlertSent{warningAlertKey(storm): {
			SeverityRank: models.SeverityRank(storm.Severity),
			ExpiresAt:    now.Add(time.Hour),
		}}
		n.sendUserWarnings([]models.PushSubscription{sub}, fav, []WeatherWarning{renewed}, sent, prefs, now)
		if len(store.saved) != 1 || !store.saved[0].ExpiresAt.Equal(renewed.Expires) {
			t.Fatalf("saved %+v", store.saved)
		}
	})
}
