package services

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func stationServer(t *testing.T, status int, body string, hits *int) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		*hits++
		if r.URL.Query().Get("max_dist") == "" {
			t.Errorf("request without distance limit: %s", r.URL)
		}
		w.WriteHeader(status)
		fmt.Fprint(w, body)
	}))
	t.Cleanup(srv.Close)
	return srv
}

func testStationService(url string, now time.Time) *StationService {
	s := NewStationService()
	s.currentURL = url
	s.historyURL = url
	s.now = func() time.Time { return now }
	return s
}

const stationCurrentJSON = `{
	"weather": {"timestamp": "2026-10-30T19:30:00+00:00", "condition": "dry", "temperature": 9.6,
		"relative_humidity": 100, "wind_speed_10": 10.4, "wind_gust_speed_10": 15.8, "pressure_msl": 1033.3},
	"sources": [{"id": 1, "station_name": "Hamburg-Fuhlsbuettel", "height": 10.6, "distance": 9295, "lat": 53.63, "lon": 9.99}]
}`

func TestStationCurrent(t *testing.T) {
	now := time.Date(2026, 10, 30, 20, 0, 0, 0, time.UTC)
	hits := 0
	s := testStationService(stationServer(t, http.StatusOK, stationCurrentJSON, &hits).URL, now)

	got := s.GetCurrent(53.55, 10.0)
	if !got.Available || got.Station == nil || got.Station.Name != "Hamburg-Fuhlsbuettel" {
		t.Fatalf("got %+v", got)
	}
	if got.Station.DistanceKm != 9.3 || *got.Temperature != 9.6 || *got.WindGust != 15.8 {
		t.Fatalf("got station %+v, temperature %v", got.Station, *got.Temperature)
	}
	if got.DewPoint != nil {
		t.Fatal("a missing reading must stay nil")
	}

	s.GetCurrent(53.55, 10.0)
	if hits != 1 {
		t.Fatalf("second call must come from the cache, got %d requests", hits)
	}
}

func TestStationCurrentStaleReading(t *testing.T) {
	hits := 0
	now := time.Date(2026, 10, 31, 8, 0, 0, 0, time.UTC)
	s := testStationService(stationServer(t, http.StatusOK, stationCurrentJSON, &hits).URL, now)
	if got := s.GetCurrent(53.55, 10.0); got.Available {
		t.Fatalf("an old reading must not count as current: %+v", got)
	}
}

func TestStationCurrentNoStation(t *testing.T) {
	hits := 0
	s := testStationService(stationServer(t, http.StatusNotFound, `{"title":"No sources"}`, &hits).URL, time.Now())
	if got := s.GetCurrent(70.0, -30.0); got.Available || got.Message == "" {
		t.Fatalf("got %+v", got)
	}
}

func TestStationCurrentUpstreamError(t *testing.T) {
	hits := 0
	s := testStationService(stationServer(t, http.StatusInternalServerError, `oops`, &hits).URL, time.Now())
	if got := s.GetCurrent(53.55, 10.0); got.Available {
		t.Fatalf("got %+v", got)
	}
}

func TestStationHistoryKeepsNearestStationOnly(t *testing.T) {
	hits := 0
	body := `{
		"weather": [
			{"timestamp": "2026-10-01T00:00:00+00:00", "source_id": 7, "temperature": 10.0, "precipitation": 0.2},
			{"timestamp": "2026-10-01T01:00:00+00:00", "source_id": 9, "temperature": 30.0, "precipitation": 5.0}
		],
		"sources": [{"id": 7, "station_name": "A", "lat": 53.6, "lon": 10.0}, {"id": 9, "station_name": "B"}]
	}`
	s := testStationService(stationServer(t, http.StatusOK, body, &hits).URL, time.Now())

	hours, source, err := s.fetchHistory(53.5, 10.0, time.Now().Add(-48*time.Hour), time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if source == nil || source.StationName != "A" || len(hours) != 1 || *hours[0].Temperature != 10 {
		t.Fatalf("source %+v hours %+v", source, hours)
	}
}
