package services

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"

	"fulmio/backend/internal/i18n"
	"fulmio/backend/internal/models"
)

type fakeWidgetFavorites struct{ fav *models.Favorite }

func (f fakeWidgetFavorites) GetPrimaryFavorite(string) (*models.Favorite, error) { return f.fav, nil }

func TestWidgetNeedsAFavorite(t *testing.T) {
	s := NewWidgetService(fakeWidgetFavorites{}, nil, nil, nil, nil, nil)
	got, err := s.ForUser("u")
	if err != nil || got.Place != "Kein Standardort" {
		t.Fatalf("got %+v, %v", got, err)
	}
}

func TestWidgetSummary(t *testing.T) {
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		fmt.Fprint(w, `{"current": {"temperature_2m": 9.6, "weather_code": 3},
			"daily": {"temperature_2m_max": [12.4], "temperature_2m_min": [4.6], "precipitation_probability_max": [70]}}`)
	}))
	defer srv.Close()

	fav := &models.Favorite{Name: "Hamburg", Latitude: 53.5, Longitude: 10}
	s := NewWidgetService(fakeWidgetFavorites{fav: fav}, nil, nil, NewWeatherWarningsService(), nil, nil)
	s.forecastURL = srv.URL
	s.ensembleURL = srv.URL
	s.warnings.atomURL = srv.URL + "/feed"

	got, err := s.ForUser("u")
	if err != nil {
		t.Fatal(err)
	}
	if got.Place != "Hamburg" || *got.Temperature != 9.6 || got.Summary != "bedeckt · 5 bis 12° · Regen 70 %" {
		t.Fatalf("got %+v", got)
	}

	before := hits.Load()
	if _, err := s.ForUser("u"); err != nil {
		t.Fatal(err)
	}
	if hits.Load() != before {
		t.Fatalf("the summary must be cached, got %d more requests", hits.Load()-before)
	}
}

type fakeWidgetLanguage string

func (language fakeWidgetLanguage) GetUserByID(string) (*models.User, error) {
	return &models.User{Language: string(language)}, nil
}

func TestWidgetSpeaksTheLanguageOfTheAccount(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `{"current": {"temperature_2m": 9.6, "weather_code": 3},
			"daily": {"temperature_2m_max": [12.4], "temperature_2m_min": [4.6], "precipitation_probability_max": [70]}}`)
	}))
	defer srv.Close()
	s := NewWidgetService(fakeWidgetFavorites{fav: &models.Favorite{Name: "Hamburg", Latitude: 53.5, Longitude: 10}}, nil, nil, NewWeatherWarningsService(), nil, nil)
	s.forecastURL, s.ensembleURL, s.warnings.atomURL = srv.URL, srv.URL, srv.URL+"/feed"

	// One after the other from the same cache
	for language, want := range map[string]string{"en": "overcast · 5 to 12° · Rain 70%", "de": "bedeckt · 5 bis 12° · Regen 70 %"} {
		s.users = fakeWidgetLanguage(language)
		if got, err := s.ForUser("u"); err != nil || got.Summary != want {
			t.Errorf("%s: got %q, %v", language, got.Summary, err)
		}
	}

	dwd := WeatherWarning{Event: "SCHWERES GEWITTER mit ORKANBÖEN"}
	if got := widgetWarning(i18n.In("en"), dwd); got != "severe thunderstorms" {
		t.Errorf("warning of the DWD in English: %q", got)
	}
	if got := widgetWarning(i18n.In("de"), dwd); got != dwd.Event {
		t.Errorf("warning of the DWD in German: %q", got)
	}
}

func TestWidgetHoursAndDays(t *testing.T) {
	var query url.Values
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/feed" && r.URL.Query().Has("hourly") {
			query = r.URL.Query()
		}
		fmt.Fprint(w, `{"current": {"temperature_2m": 9.6, "weather_code": 61, "is_day": 0},
			"hourly": {"time": ["2026-10-31T20:00", "2026-10-31T21:00"], "temperature_2m": [9.6, null],
				"weather_code": [61], "precipitation_probability": [80, 40], "is_day": [0, 1]},
			"daily": {"time": ["2026-10-31", "2026-11-01"], "weather_code": [61, 3],
				"temperature_2m_max": [12.4, 13], "temperature_2m_min": [4.6, 6], "precipitation_probability_max": [70, 10]}}`)
	}))
	defer srv.Close()

	s := NewWidgetService(fakeWidgetFavorites{fav: &models.Favorite{Name: "Hamburg", Latitude: 53.5, Longitude: 10}}, nil, nil, NewWeatherWarningsService(), nil, nil)
	s.forecastURL = srv.URL
	s.ensembleURL = srv.URL
	s.warnings.atomURL = srv.URL + "/feed"

	got, err := s.ForUser("u")
	if err != nil {
		t.Fatal(err)
	}
	if query.Get("forecast_hours") != "12" || query.Get("forecast_days") != "6" {
		t.Fatalf("got query %v", query)
	}
	if got.Code == nil || *got.Code != 61 || got.IsDay || got.Condition != "Regen" {
		t.Fatalf("got code %v, is_day %v, condition %q", got.Code, got.IsDay, got.Condition)
	}
	if *got.High != 12.4 || *got.Low != 4.6 || *got.RainChance != 70 {
		t.Fatalf("today must stay the first day, got %+v", got)
	}
	if len(got.Hours) != 2 || len(got.Days) != 2 {
		t.Fatalf("got %d hours and %d days", len(got.Hours), len(got.Days))
	}
	first, second := got.Hours[0], got.Hours[1]
	if first.Time != "2026-10-31T20:00" || *first.Temperature != 9.6 || *first.Code != 61 || *first.RainChance != 80 || first.IsDay {
		t.Fatalf("got first hour %+v", first)
	}
	if second.Temperature != nil || second.Code != nil || !second.IsDay {
		t.Fatalf("gaps must stay empty, got second hour %+v", second)
	}
	if day := got.Days[1]; day.Date != "2026-11-01" || *day.High != 13 || *day.Low != 6 || *day.Code != 3 || *day.RainChance != 10 {
		t.Fatalf("got day %+v", day)
	}
}

func TestWidgetListsAreNeverNull(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `{"current": {"temperature_2m": 9.6}, "daily": {}}`)
	}))
	defer srv.Close()

	s := NewWidgetService(fakeWidgetFavorites{fav: &models.Favorite{Name: "Hamburg", Latitude: 53.5, Longitude: 10}}, nil, nil, NewWeatherWarningsService(), nil, nil)
	s.forecastURL = srv.URL
	s.ensembleURL = srv.URL
	s.warnings.atomURL = srv.URL + "/feed"

	got, err := s.ForUser("u")
	if err != nil {
		t.Fatal(err)
	}
	body, err := json.Marshal(got)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(body), `"hours":[]`) || !strings.Contains(string(body), `"days":[]`) {
		t.Fatalf("got %s", body)
	}
}

func TestWidgetSummaryWithMissingValues(t *testing.T) {
	if got := widgetSummary(i18n.In("de"), WidgetData{}); got != "" {
		t.Fatalf("got %q", got)
	}
}

type perUserFavorites map[string]*models.Favorite

func (f perUserFavorites) GetPrimaryFavorite(userID string) (*models.Favorite, error) {
	return f[userID], nil
}

func TestWidgetCacheKeepsNamesApart(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `{"current": {"temperature_2m": 9.6}, "daily": {}}`)
	}))
	defer srv.Close()

	nickname := "Bei Oma"
	s := NewWidgetService(perUserFavorites{
		"a": {Name: "Berlin", Nickname: &nickname, Latitude: 52.5, Longitude: 13.4},
		"b": {Name: "Berlin", Latitude: 52.5, Longitude: 13.4},
	}, nil, nil, NewWeatherWarningsService(), nil, nil)
	s.forecastURL = srv.URL
	s.ensembleURL = srv.URL
	s.warnings.atomURL = srv.URL + "/feed"

	first, err := s.ForUser("a")
	if err != nil {
		t.Fatal(err)
	}
	second, err := s.ForUser("b")
	if err != nil {
		t.Fatal(err)
	}
	if first.Place != "Bei Oma" || second.Place != "Berlin" {
		t.Fatalf("got %q and %q", first.Place, second.Place)
	}
}
