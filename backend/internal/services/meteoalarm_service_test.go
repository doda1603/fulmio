package services

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"fulmio/backend/internal/models"
)

const meteoalarmJSON = `{"warnings": [
	{"alert": {"identifier": "a", "msgType": "Alert", "info": [
		{"language": "it-IT", "event": "Temporali", "severity": "Moderate", "headline": "Allerta", "onset": "2026-10-30T10:00:00+01:00", "expires": "2026-10-31T10:00:00+01:00",
		 "parameter": [{"valueName": "awareness_level", "value": "3; orange; Severe"}], "area": [{"areaDesc": "Sardegna"}]},
		{"language": "en-GB", "event": "Thunderstorm", "severity": "Moderate", "headline": "Orange alert", "onset": "2026-10-30T10:00:00+01:00", "expires": "2026-10-31T10:00:00+01:00",
		 "parameter": [{"valueName": "awareness_level", "value": "3; orange; Severe"}], "area": [{"areaDesc": "Sardegna"}]}
	]}},
	{"alert": {"identifier": "b", "msgType": "Alert", "info": [
		{"language": "de-DE", "event": "Sturm", "severity": "Severe", "headline": "Sturmwarnung", "onset": "2026-10-30T10:00:00+01:00", "expires": "2026-10-31T10:00:00+01:00",
		 "parameter": [], "area": [{"areaDesc": "Sicilia"}]}
	]}},
	{"alert": {"identifier": "green", "msgType": "Alert", "info": [
		{"language": "en-GB", "event": "None", "severity": "Minor", "expires": "2026-10-31T10:00:00+01:00",
		 "parameter": [{"valueName": "awareness_level", "value": "1; green; Minor"}], "area": [{"areaDesc": "Sardegna"}]}
	]}},
	{"alert": {"identifier": "old", "msgType": "Alert", "info": [
		{"language": "en-GB", "event": "Fog", "severity": "Minor", "expires": "2026-10-29T10:00:00+01:00", "area": [{"areaDesc": "Sardegna"}]}
	]}},
	{"alert": {"identifier": "cancelled", "msgType": "Cancel", "info": [
		{"language": "en-GB", "event": "Wind", "severity": "Severe", "expires": "2026-10-31T10:00:00+01:00", "area": [{"areaDesc": "Sardegna"}]}
	]}},
	{"alert": {"identifier": "poly", "msgType": "Alert", "info": [
		{"language": "en-GB", "event": "Rain", "severity": "Moderate", "expires": "2026-10-31T10:00:00+01:00",
		 "area": [{"areaDesc": "Somewhere", "polygon": ["39.0,9.0 39.0,9.2 39.3,9.2 39.3,9.0"]}]}
	]}}
]}`

func testMeteoalarm(t *testing.T) (*MeteoalarmService, *int) {
	t.Helper()
	hits := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/reverse" {
			if r.URL.Query().Get("lat") == "45.5" {
				fmt.Fprint(w, `{"address": {"state": "Sicilia", "county": "Provincia di Prova"}}`)
				return
			}
			fmt.Fprint(w, `{"address": {}}`)
			return
		}
		hits++
		if !strings.HasSuffix(r.URL.Path, "feeds-italy") {
			t.Errorf("unexpected feed %s", r.URL.Path)
		}
		fmt.Fprint(w, meteoalarmJSON)
	}))
	t.Cleanup(srv.Close)
	s := NewMeteoalarmService()
	s.feedURL = srv.URL + "/feeds-"
	s.reverseURL = srv.URL + "/reverse"
	s.reverse = newGate(0, 0)
	s.now = func() time.Time { return time.Date(2026, 10, 30, 12, 0, 0, 0, time.UTC) }
	return s, &hits
}

func byID(warnings []WeatherWarning) map[string]WeatherWarning {
	out := make(map[string]WeatherWarning, len(warnings))
	for _, w := range warnings {
		out[w.ID] = w
	}
	return out
}

func TestMeteoalarmMatchesRegionByName(t *testing.T) {
	s, hits := testMeteoalarm(t)
	got, err := s.GetWarnings(AbroadPlace{Latitude: 40.7, Longitude: 8.5, Country: "Italien", Names: []string{"Alghero", "Sardegna"}})
	if err != nil {
		t.Fatal(err)
	}
	warnings := byID(got)
	if warnings["a"].Scope != AbroadScopeLocal {
		t.Fatalf("Sardegna must match: %+v", warnings["a"])
	}
	if warnings["b"].Scope != AbroadScopeCountry {
		t.Fatalf("Sicilia lies elsewhere: %+v", warnings["b"])
	}
	if got[0].ID != "a" {
		t.Fatalf("local warnings come first, got %s", got[0].ID)
	}

	if _, err := s.GetWarnings(AbroadPlace{Country: "IT"}); err != nil {
		t.Fatal(err)
	}
	if *hits != 1 {
		t.Fatalf("the feed must be cached per country, got %d requests", *hits)
	}
}

func TestMeteoalarmUsesLocalRegionNames(t *testing.T) {
	s, _ := testMeteoalarm(t)
	// The German name matches nothing, the region in the local language does.
	got, err := s.GetWarnings(AbroadPlace{Latitude: 45.46, Longitude: 9.18, Country: "Italien", Names: []string{"Mailand"}})
	if err != nil {
		t.Fatal(err)
	}
	if byID(got)["b"].Scope != AbroadScopeLocal {
		t.Fatalf("Sicilia from the reverse lookup must match: %+v", byID(got)["b"])
	}
}

func TestMeteoalarmSurvivesFailedRegionLookup(t *testing.T) {
	s, _ := testMeteoalarm(t)
	s.reverseURL = "http://127.0.0.1:1/reverse"
	got, err := s.GetWarnings(AbroadPlace{Latitude: 40.7, Longitude: 8.5, Country: "Italy", Names: []string{"Sardegna"}})
	if err != nil || byID(got)["a"].Scope != AbroadScopeLocal {
		t.Fatalf("got %+v, %v", got, err)
	}
}

func TestMeteoalarmSkipsGreenExpiredAndCancelled(t *testing.T) {
	s, _ := testMeteoalarm(t)
	got, err := s.GetWarnings(AbroadPlace{Country: "Italy"})
	if err != nil {
		t.Fatal(err)
	}
	warnings := byID(got)
	for _, id := range []string{"green", "old", "cancelled"} {
		if _, ok := warnings[id]; ok {
			t.Errorf("warning %q must be skipped", id)
		}
	}
}

func TestMeteoalarmPrefersGermanThenEnglish(t *testing.T) {
	s, _ := testMeteoalarm(t)
	got, _ := s.GetWarnings(AbroadPlace{Country: "Italy"})
	warnings := byID(got)
	if warnings["a"].Headline != "Orange alert" || warnings["b"].Headline != "Sturmwarnung" {
		t.Fatalf("got %q and %q", warnings["a"].Headline, warnings["b"].Headline)
	}
}

func TestMeteoalarmMatchesPolygons(t *testing.T) {
	s, _ := testMeteoalarm(t)
	got, _ := s.GetWarnings(AbroadPlace{Latitude: 39.2, Longitude: 9.1, Country: "Italy"})
	if byID(got)["poly"].Scope != AbroadScopeLocal {
		t.Fatalf("point inside the polygon must match: %+v", byID(got)["poly"])
	}
}

func TestMeteoalarmUnknownCountry(t *testing.T) {
	s, hits := testMeteoalarm(t)
	for _, country := range []string{"Deutschland", "Germany", "", "Japan"} {
		got, err := s.GetWarnings(AbroadPlace{Country: country})
		if err != nil || len(got) != 0 {
			t.Fatalf("%q: got %v, %v", country, got, err)
		}
	}
	if *hits != 0 {
		t.Fatalf("no feed for these countries, got %d requests", *hits)
	}
}

func TestAreaMatches(t *testing.T) {
	norm := func(names ...string) []string {
		out := make([]string, len(names))
		for i, n := range names {
			out[i] = normalizeAreaName(n)
		}
		return out
	}
	cases := []struct {
		areas, names []string
		want         bool
	}{
		{norm("Kitzbühel"), norm("Politischer Bezirk Kitzbühel"), true},
		{norm("Corse-du-Sud"), norm("Corse du Sud"), true},
		{norm("Var"), norm("Var"), true},
		{norm("Provincia di Lecce"), norm("Lecco"), false},
		{norm("Haute-Corse"), norm("Haute Savoie"), false},
		{norm("Savoie"), norm("Haute-Savoie"), false},
		{norm("Loire"), norm("Loire-Atlantique"), false},
		{norm("Costa - Ampurdán"), norm("Ampurdán"), false},
	}
	for _, c := range cases {
		if got := areaMatches(c.areas, c.names); got != c.want {
			t.Errorf("%v vs %v: got %v", c.areas, c.names, got)
		}
	}
}

func TestFavoriteAbroad(t *testing.T) {
	code := "IT"
	admin := "Sardegna"
	if place, ok := favoriteAbroad(&models.Favorite{Name: "Alghero", CountryCode: &code, Admin1Name: &admin}); !ok || len(place.Names) != 2 {
		t.Fatalf("got %+v, %v", place, ok)
	}
	de := "DE"
	if _, ok := favoriteAbroad(&models.Favorite{Name: "Köln", CountryCode: &de}); ok {
		t.Fatal("Germany stays with the DWD")
	}
}

func TestMeteoalarmSpeaksEnglishIfItCan(t *testing.T) {
	infos := []meteoalarmInfo{{Language: "en-GB", Event: "Storm", Headline: "Storm warning"}, {Language: "de-DE", Event: "Sturm", Headline: "Sturmwarnung"}}
	picked, _ := pickMeteoalarmInfo(infos)
	w := WeatherWarning{Event: picked.Event, Headline: picked.Headline, english: englishText(infos, picked)}
	if got := w.In("de"); got.Headline != "Sturmwarnung" {
		t.Errorf("German: %q", got.Headline)
	}
	if got := w.In("en"); got.Headline != "Storm warning" || got.Event != "Storm" {
		t.Errorf("English: %+v", got)
	}
	// Without English it stays as it is
	if got := (WeatherWarning{Headline: "Sturmwarnung", english: englishText(infos[1:], infos[1])}).In("en"); got.Headline != "Sturmwarnung" {
		t.Errorf("only German: %q", got.Headline)
	}
}

// The app sends the names Intl.DisplayNames has for a country, in the language of the account.
func TestMeteoalarmKnowsTheNamesOfTheApp(t *testing.T) {
	for name, want := range map[string]string{"Österreich": "austria", "Tschechien": "czechia", "Republik Moldau": "moldova", "Bosnia & Herzegovina": "bosnia-herzegovina", "Norway": "norway"} {
		if got, ok := meteoalarmFeedName(name); !ok || got != want {
			t.Errorf("%s: got %q %v, want %q", name, got, ok, want)
		}
	}
}
