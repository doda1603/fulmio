package services

import (
	"errors"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"fulmio/backend/internal/models"
)

func firstOption(opts ...string) string { return opts[0] }

func wetHours(kind precipKind, from, to int) []wetHour {
	var hours []wetHour
	for h := from; h <= to; h++ {
		hours = append(hours, wetHour{hour: h, kind: kind})
	}
	return hours
}

func TestPrecipWindow(t *testing.T) {
	snow, rain := wetHours(precipSnow, 8, 11), wetHours(precipRain, 12, 15)
	cases := []struct {
		wet  []wetHour
		want string
	}{
		{nil, ""},
		{wetHours(precipRain, 14, 14), "Regen gegen 14:00 Uhr."},
		{snow, "Schnee heute 08:00–12:00 Uhr."},
		{append(append([]wetHour{}, snow...), rain...), "Schnee, dann Regen heute 08:00–16:00 Uhr."},
		{append(append(append([]wetHour{}, snow...), rain...), wetHours(precipSnow, 16, 18)...), "Schnee und Regen im Wechsel heute 08:00–19:00 Uhr."},
		{append(wetHours(precipRain, 6, 14), wetHour{hour: 15, kind: precipSleet}), "Regen heute 06:00–16:00 Uhr."},
		{append(wetHours(precipFreezing, 6, 6), wetHours(precipRain, 7, 15)...), "Gefrierender Regen, dann Regen heute 06:00–16:00 Uhr."},
	}
	for _, c := range cases {
		if got := precipWindow(german, c.wet); got != c.want {
			t.Errorf("got %q, want %q", got, c.want)
		}
	}
}

func TestReportTextNamesTheType(t *testing.T) {
	// A frosty night with rain in the mild afternoon used to be a snow day.
	headline, body := reportDay{low: ptr(-1.0), high: ptr(6.0), rainChance: ptr(90.0), wet: wetHours(precipRain, 13, 16)}.text(german, firstOption)
	if headline != "🌧️ Regentag" || strings.Contains(body, "Schnee") {
		t.Fatalf("rain after frost: %q, %q", headline, body)
	}
	headline, body = reportDay{low: ptr(-3.0), high: ptr(-0.3), rainChance: ptr(90.0), wet: wetHours(precipSnow, 8, 12), ice: true}.text(german, firstOption)
	if headline != "❄️ Heute Schneefall" || body != "Schnee heute 08:00–13:00 Uhr. Warm einpacken! Dabei 0°C. ⚠️ Vorsicht Glätte!" {
		t.Fatalf("snow: %q, %q", headline, body)
	}
	headline, _ = reportDay{low: ptr(0.0), high: ptr(2.0), rainChance: ptr(90.0), wet: wetHours(precipSleet, 8, 12)}.text(german, firstOption)
	if headline != "🌨️ Heute Schneeregen" {
		t.Fatalf("sleet: %q", headline)
	}
}

func TestReportTextFollowsTheConsensusOnRain(t *testing.T) {
	unlikely := reportDay{low: ptr(4.0), high: ptr(9.0), rainChance: ptr(20.0), wet: wetHours(precipRain, 13, 14)}
	headline, body := unlikely.text(german, firstOption)
	if headline != "☁️ Meist bewölkt" || !strings.Contains(body, "Regen ist nicht ausgeschlossen (20 %)") || strings.Contains(body, "trocken") {
		t.Fatalf("only the model has rain: %q, %q", headline, body)
	}

	likely := reportDay{low: ptr(4.0), high: ptr(9.0), rainChance: ptr(70.0)}
	if _, body = likely.text(german, firstOption); !strings.Contains(body, "Regenrisiko 70 %") || strings.Contains(body, "trocken") {
		t.Fatalf("only the model is dry: %q", body)
	}
	likely.low, likely.high = ptr(-4.0), ptr(1.0)
	if _, body = likely.text(german, firstOption); !strings.Contains(body, "Schneerisiko 70 %") {
		t.Fatalf("cold: %q", body)
	}

	dry := reportDay{low: ptr(4.0), high: ptr(9.0), rainChance: ptr(5.0)}
	if _, body = dry.text(german, firstOption); !strings.Contains(body, "Bleibt aber trocken") {
		t.Fatalf("dry: %q", body)
	}
}

func TestReportTextCallsItAStormLikeTheApp(t *testing.T) {
	for gust, want := range map[float64]string{59: "", 62: " Kräftige Böen bis 62 km/h", 65: " Sturmböen bis 65 km/h"} {
		_, body := reportDay{low: ptr(4.0), high: ptr(9.0), rainChance: ptr(5.0), maxGust: gust}.text(german, firstOption)
		if want == "" && strings.Contains(body, "Böen") || !strings.Contains(body, want) {
			t.Errorf("%.0f km/h: %q", gust, body)
		}
	}
}

type fakeDayConsensus struct {
	day   DayConsensus
	err   error
	calls *[]string
}

func (f fakeDayConsensus) DayConsensus(userID string, fav *models.Favorite, date string) (DayConsensus, error) {
	if f.calls != nil {
		*f.calls = append(*f.calls, userID+"|"+date)
	}
	return f.day, f.err
}

func TestReportUsesTheConsensusValues(t *testing.T) {
	fav := &models.Favorite{ID: "f1", Name: "Freiburg", Latitude: 48.0, Longitude: 7.85, Timezone: "Europe/Berlin"}
	today := favoriteToday(fav)
	rt := &fakeRoundTripper{handler: func(req *http.Request) (int, string, error) {
		if !strings.Contains(req.URL.RawQuery, "hourly=") {
			return 200, `{"daily":{"temperature_2m_max":[12],"temperature_2m_min":[7],"precipitation_probability_max":[10],"uv_index_max":[1]}}`, nil
		}
		return 200, fmt.Sprintf(`{"hourly":{"time":["%sT08:00","%sT14:00"],"temperature_2m":[7,12],"precipitation":[0,0],"weather_code":[3,3],"wind_gusts_10m":[10,null]},
			"daily":{"uv_index_max":[1],"sunshine_duration":[3600],"precipitation_probability_max":[10]}}`, today, today), nil
	}}
	n, _ := newTestNotifier(&fakePushStore{}, &fakeFavoriteStore{}, rt)

	p, err := n.buildTodayNarrative(german, "u1", fav)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(p.Body, "7 bis 12°C") {
		t.Fatalf("without consensus: %q", p.Body)
	}

	var calls []string
	n.SetDayConsensus(fakeDayConsensus{day: DayConsensus{High: ptr(8.2), Low: ptr(3.9), RainChance: ptr(64.0)}, calls: &calls})
	if p, err = n.buildTodayNarrative(german, "u1", fav); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(p.Body, "4 bis 8°C") || !strings.Contains(p.Body, "Regenrisiko 64 %") {
		t.Fatalf("with consensus: %q", p.Body)
	}
	if len(calls) != 1 || calls[0] != "u1|"+today {
		t.Fatalf("got calls %v", calls)
	}
	if p, err = n.buildTodaySummary(german, "u1", fav); err != nil {
		t.Fatal(err)
	}
	if p.Body != "Freiburg: Max 8°C / Min 4°C · Regenrisiko: 64% · UV: 1" {
		t.Fatalf("summary: %q", p.Body)
	}

	n.SetDayConsensus(fakeDayConsensus{err: errors.New("down")})
	if p, err = n.buildTodayNarrative(german, "u1", fav); err != nil || !strings.Contains(p.Body, "7 bis 12°C") {
		t.Fatalf("a missing consensus must not stop the report: %q, %v", p.Body, err)
	}
}

func TestReportsAreShortlyPrepared(t *testing.T) {
	loc, _ := time.LoadLocation("Europe/Berlin")
	fs := &fakeFavoriteStore{favs: map[string]*models.Favorite{
		"u1": {ID: "f1", Name: "Berlin", Latitude: 52.52, Longitude: 13.40, Timezone: "Europe/Berlin"},
	}}
	// Two devices, the place is loaded once.
	subs := []models.PushSubscription{
		{ID: "s1", UserID: "u1", Endpoint: "e1", TimeZone: "Europe/Berlin"},
		{ID: "s2", UserID: "u1", Endpoint: "e2", TimeZone: "Europe/Berlin"},
	}
	prepared := func(reportIn time.Duration, enabled bool) int {
		now := time.Now().In(loc)
		if at := now.Add(reportIn); at.Day() != now.Day() {
			t.Skip("too close to midnight")
		}
		p := models.DefaultPushPreferences("u1")
		p.ReportEnabled = enabled
		p.ReportTime = now.Add(reportIn).Format("15:04")
		var calls []string
		n, _ := newTestNotifier(&fakePushStore{}, fs, &fakeRoundTripper{})
		n.SetDayConsensus(fakeDayConsensus{calls: &calls})
		n.prepareReports(subs, n.newTickFavorites(subs), map[string]models.PushPreferences{"u1": p})
		return len(calls)
	}
	if got := prepared(3*time.Minute, true); got != 1 {
		t.Fatalf("three minutes before the report: %d loads, want 1", got)
	}
	if got := prepared(30*time.Minute, true); got != 0 {
		t.Fatalf("half an hour before the report: %d loads, want 0", got)
	}
	if got := prepared(3*time.Minute, false); got != 0 {
		t.Fatalf("report switched off: %d loads, want 0", got)
	}
}

func TestWidgetServiceGivesTheDayConsensus(t *testing.T) {
	s := newWidgetTestService(t, &widgetAPI{}, nil, nil, nil)
	got, err := s.DayConsensus("a", berlin, "2026-11-01")
	if err != nil {
		t.Fatal(err)
	}
	if *got.High != 13.2 || *got.Low != 4.2 || *got.RainChance != 48 {
		t.Fatalf("got %v, %v, %v", *got.High, *got.Low, *got.RainChance)
	}
	if _, err := s.DayConsensus("a", berlin, "2026-12-24"); err == nil {
		t.Fatal("a day outside the forecast needs an error")
	}
}
