package services

import (
	"context"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"sync"
	"testing"
	"time"
)

// fakeRoundTripper serves canned responses per URL and records requests.
type fakeRoundTripper struct {
	mu       sync.Mutex
	handler  func(req *http.Request) (int, string, error)
	requests []string
}

func (f *fakeRoundTripper) RoundTrip(req *http.Request) (*http.Response, error) {
	f.mu.Lock()
	f.requests = append(f.requests, req.URL.String())
	f.mu.Unlock()
	status, body, err := f.handler(req)
	if err != nil {
		return nil, err
	}
	return &http.Response{
		StatusCode: status,
		Body:       io.NopCloser(strings.NewReader(body)),
		Header:     make(http.Header),
		Request:    req,
	}, nil
}

func (f *fakeRoundTripper) count(prefix string) int {
	f.mu.Lock()
	defer f.mu.Unlock()
	n := 0
	for _, r := range f.requests {
		if strings.HasPrefix(r, prefix) {
			n++
		}
	}
	return n
}

const capBase = "https://www.dwd.de/DWD/warnungen/cap-feed/de/"

func atomFeedXML(links ...string) string {
	var b strings.Builder
	b.WriteString(`<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom">`)
	for i, l := range links {
		fmt.Fprintf(&b, `<entry><title>Warnung %d</title><link rel="alternate" type="application/cap+xml" href="%s"/></entry>`, i, l)
	}
	b.WriteString(`</feed>`)
	return b.String()
}

func simpleCAP(id, lat, lon string) string {
	return `<alert xmlns="urn:oasis:names:tc:emergency:cap:1.2"><identifier>` + id + `</identifier>
<info><language>de-DE</language><event>FROST</event><headline>Warnung ` + id + `</headline>
<onset>2026-10-04T10:00:00+02:00</onset><expires>2026-10-05T10:00:00+02:00</expires>
<area><polygon>` + polygonAround(lat, lon) + `</polygon></area></info></alert>`
}

// polygonAround builds a small square around the integer-degree point (lat, lon).
func polygonAround(lat, lon string) string {
	return fmt.Sprintf("%s.0,%s.0 %s.0,%s.9 %s.9,%s.9 %s.9,%s.0 %s.0,%s.0",
		lat, lon, lat, lon, lat, lon, lat, lon, lat, lon)
}

var warningsTestNow = time.Date(2026, 10, 4, 12, 0, 0, 0, time.UTC)

func newTestWarningsService(handler func(req *http.Request) (int, string, error)) (*WeatherWarningsService, *fakeRoundTripper, *time.Time) {
	ft := &fakeRoundTripper{handler: handler}
	s := NewWeatherWarningsService()
	s.client.Transport = ft
	now := warningsTestNow
	s.now = func() time.Time { return now }
	return s, ft, &now
}

func TestWarnings_multipleAreasAndPolygons(t *testing.T) {
	fixture, err := os.ReadFile("testdata/dwd_cap_multi_area.xml")
	if err != nil {
		t.Fatal(err)
	}
	capURL := capBase + "sturm.xml"
	s, _, _ := newTestWarningsService(func(req *http.Request) (int, string, error) {
		switch req.URL.String() {
		case dwdCAPAtomURL:
			return 200, atomFeedXML(capURL), nil
		case capURL:
			return 200, string(fixture), nil
		}
		return 404, "", nil
	})
	ctx := context.Background()

	all, err := s.GetAllWarnings(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(all) != 1 {
		t.Fatalf("expected 1 warning (one per alert, not per language), got %d", len(all))
	}
	w := all[0]
	if w.Headline != "Amtliche WARNUNG vor STURMBÖEN" || w.Event != "STURMBÖEN" {
		t.Fatalf("expected German info block, got %q / %q", w.Headline, w.Event)
	}
	if len(w.Polygons) != 3 {
		t.Fatalf("expected 3 polygons from 2 areas, got %d", len(w.Polygons))
	}
	if got := w.Polygons[2][0]; got[0] != 11.40 || got[1] != 48.00 {
		t.Fatalf("polygon points must be [lon, lat], got %v", got)
	}

	cases := []struct {
		name     string
		lat, lon float64
		want     int
	}{
		{"München (zweite Area)", 48.137, 11.575, 1},
		{"zweites Polygon der ersten Area", 54.0, 10.75, 1},
		{"erstes Polygon der ersten Area", 53.55, 10.0, 1},
		{"Berlin (außerhalb)", 52.52, 13.40, 0},
	}
	for _, c := range cases {
		got, err := s.GetWarningsForPoint(ctx, c.lat, c.lon)
		if err != nil {
			t.Fatal(err)
		}
		if len(got) != c.want {
			t.Errorf("%s: got %d warnings, want %d", c.name, len(got), c.want)
		}
	}
}

// testdata/dwd_cap_real_20261004.xml is an unmodified real CAP file (NEBEL,
// Stadt Memmingen + Kreis Oberallgäu, 8 language blocks, de-DE first).
// Source: Deutscher Wetterdienst (GeoNutzV), taken from
// https://opendata.dwd.de/weather/alerts/cap/DISTRICT_DWD_STAT/Z_CAP_C_EDZW_20261004054912_PVW_STATUS_PREMIUMDWD_DISTRICT_MUL.zip
// (entry 2.49.0.0.276.0.DWD.PVW.1791093000000.baf8f667-3d55-458e-b5b4-04eb0e969b9a.MUL.xml),
// retrieved 2026-10-04T19:11:20Z (UTC). Kreis Oberallgäu excludes the enclave
// Stadt Kempten via geocode EXCLUDE_POLYGON; Kempten itself is not warned.
func TestWarnings_realDWDCAP(t *testing.T) {
	fixture, err := os.ReadFile("testdata/dwd_cap_real_20261004.xml")
	if err != nil {
		t.Fatal(err)
	}
	capURL := capBase + "nebel.xml"
	s, _, now := newTestWarningsService(func(req *http.Request) (int, string, error) {
		switch req.URL.String() {
		case dwdCAPAtomURL:
			return 200, atomFeedXML(capURL), nil
		case capURL:
			return 200, string(fixture), nil
		}
		return 404, "", nil
	})
	// Valid 03:00–07:00 UTC.
	*now = time.Date(2026, 10, 4, 6, 0, 0, 0, time.UTC)
	ctx := context.Background()

	all, err := s.GetAllWarnings(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(all) != 1 {
		t.Fatalf("expected 1 warning (one per alert, not per language), got %d", len(all))
	}
	w := all[0]
	if w.Event != "NEBEL" || w.Headline != "Amtliche WARNUNG vor NEBEL" {
		t.Fatalf("expected de-DE info block, got %q / %q", w.Event, w.Headline)
	}
	if len(w.areas) != 2 || len(w.Polygons) != 2 {
		t.Fatalf("expected 2 areas with 1 polygon each, got %d areas, %d polygons", len(w.areas), len(w.Polygons))
	}
	if n := len(w.areas[1].excludes); n != 1 {
		t.Fatalf("expected 1 EXCLUDE_POLYGON for Kreis Oberallgäu, got %d", n)
	}
	// DWD writes "lat,lon"; first point of Stadt Memmingen is 48.044934,10.212476.
	if got := w.Polygons[0][0]; got[0] != 10.212476 || got[1] != 48.044934 {
		t.Fatalf("polygon points must be [lon, lat], got %v", got)
	}
	if n := len(w.Polygons[0]); n != 34 {
		t.Fatalf("expected 34 points in Memmingen polygon, got %d", n)
	}

	type pt struct {
		name     string
		lat, lon float64
		want     int
	}
	cases := []pt{
		{"Kempten (Enklave, ausgeschlossen)", 47.7267, 10.3139, 0},
		{"Oberstdorf (Kreis Oberallgäu)", 47.409, 10.279, 1},
		{"Berlin (weit außerhalb)", 52.52, 13.40, 0},
	}
	for i, poly := range w.Polygons {
		var lat, lon float64
		for _, p := range poly {
			lon += p[0]
			lat += p[1]
		}
		n := float64(len(poly))
		cases = append(cases, pt{fmt.Sprintf("Schwerpunkt Polygon %d", i+1), lat / n, lon / n, 1})
	}
	for _, c := range cases {
		got, err := s.GetWarningsForPoint(ctx, c.lat, c.lon)
		if err != nil {
			t.Fatal(err)
		}
		if len(got) != c.want {
			t.Errorf("%s (%.4f, %.4f): got %d warnings, want %d", c.name, c.lat, c.lon, len(got), c.want)
		}
	}
}

func TestWarnings_partialFailureKeepsOldEntries(t *testing.T) {
	urlA, urlB := capBase+"a.xml", capBase+"b.xml"
	failB := false
	s, _, now := newTestWarningsService(func(req *http.Request) (int, string, error) {
		switch req.URL.String() {
		case dwdCAPAtomURL:
			return 200, atomFeedXML(urlA, urlB), nil
		case urlA:
			return 200, simpleCAP("A", "50", "8"), nil
		case urlB:
			if failB {
				return 0, "", errors.New("connection reset")
			}
			return 200, simpleCAP("B", "52", "13"), nil
		}
		return 404, "", nil
	})
	ctx := context.Background()

	if all, err := s.GetAllWarnings(ctx); err != nil || len(all) != 2 {
		t.Fatalf("initial load: %d warnings, err=%v", len(all), err)
	}

	failB = true
	*now = now.Add(10 * time.Minute)
	all, err := s.GetAllWarnings(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(all) != 2 {
		t.Fatalf("expected old entry of failed CAP to be kept, got %d warnings", len(all))
	}
	got, _ := s.GetWarningsForPoint(ctx, 52.5, 13.4)
	if len(got) != 1 || got[0].ID != "B" {
		t.Fatalf("expected kept warning B for point, got %+v", got)
	}
}

func TestWarnings_totalFailureServesCache(t *testing.T) {
	urlA := capBase + "a.xml"
	mode := "ok"
	s, _, now := newTestWarningsService(func(req *http.Request) (int, string, error) {
		if req.URL.String() == dwdCAPAtomURL {
			if mode == "atom-down" {
				return 502, "bad gateway", nil
			}
			return 200, atomFeedXML(urlA), nil
		}
		if mode == "cap-down" {
			return 500, "", nil
		}
		return 200, simpleCAP("A", "50", "8"), nil
	})
	ctx := context.Background()

	if all, err := s.GetAllWarnings(ctx); err != nil || len(all) != 1 {
		t.Fatalf("initial load: %d warnings, err=%v", len(all), err)
	}

	for _, m := range []string{"atom-down", "cap-down"} {
		mode = m
		*now = now.Add(10 * time.Minute)
		all, err := s.GetAllWarnings(ctx)
		if err != nil {
			t.Fatalf("%s: expected cached state without error, got %v", m, err)
		}
		if len(all) != 1 || all[0].ID != "A" {
			t.Fatalf("%s: expected cached warning A, got %+v", m, all)
		}
	}
}

func TestWarnings_totalFailureWithoutCacheIsErrorAndNotCached(t *testing.T) {
	urlA := capBase + "a.xml"
	capDown := true
	s, _, _ := newTestWarningsService(func(req *http.Request) (int, string, error) {
		if req.URL.String() == dwdCAPAtomURL {
			return 200, atomFeedXML(urlA), nil
		}
		if capDown {
			return 503, "", nil
		}
		return 200, simpleCAP("A", "50", "8"), nil
	})
	ctx := context.Background()

	if _, err := s.GetAllWarnings(ctx); err == nil {
		t.Fatal("expected error when everything fails and nothing is cached")
	}
	// The failure must not have been cached as "no warnings".
	capDown = false
	all, err := s.GetAllWarnings(ctx)
	if err != nil || len(all) != 1 {
		t.Fatalf("expected fresh load after failure, got %d warnings, err=%v", len(all), err)
	}
}

func TestWarnings_skipsForeignHosts(t *testing.T) {
	good := capBase + "ok.xml"
	foreign := []string{
		"http://www.dwd.de/DWD/warnungen/cap-feed/de/plain.xml",
		"https://evil.example/cap.xml",
		"https://dwd.de.evil.example/cap.xml",
		"https://notdwd.de/cap.xml",
	}
	s, ft, _ := newTestWarningsService(func(req *http.Request) (int, string, error) {
		switch req.URL.String() {
		case dwdCAPAtomURL:
			return 200, atomFeedXML(append(foreign, good)...), nil
		case good:
			return 200, simpleCAP("OK", "50", "8"), nil
		}
		return 200, simpleCAP("FOREIGN", "50", "8"), nil
	})

	all, err := s.GetAllWarnings(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(all) != 1 || all[0].ID != "OK" {
		t.Fatalf("expected only the dwd.de warning, got %+v", all)
	}
	for _, f := range foreign {
		if ft.count(f) != 0 {
			t.Errorf("foreign CAP link was requested: %s", f)
		}
	}
	if !isDWDCAPURL("https://dwd.de/x.xml") || !isDWDCAPURL("https://opendata.dwd.de/x.xml") {
		t.Error("dwd.de and subdomains must be allowed")
	}
}

func TestWarnings_concurrentCallersShareOneRefresh(t *testing.T) {
	urlA := capBase + "a.xml"
	s, ft, _ := newTestWarningsService(func(req *http.Request) (int, string, error) {
		if req.URL.String() == dwdCAPAtomURL {
			time.Sleep(50 * time.Millisecond)
			return 200, atomFeedXML(urlA), nil
		}
		return 200, simpleCAP("A", "50", "8"), nil
	})

	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, err := s.GetAllWarnings(context.Background()); err != nil {
				t.Error(err)
			}
		}()
	}
	wg.Wait()
	if n := ft.count(dwdCAPAtomURL); n != 1 {
		t.Fatalf("expected one atom fetch, got %d", n)
	}
}

func TestNearbyBoxIntersects(t *testing.T) {
	box := nearbyBox(53.55, 10.0, 100) // Hamburg, about ±0.9° lat
	inside := [][]float64{{10.1, 53.6}, {10.2, 53.6}, {10.2, 53.7}}
	overlapping := [][]float64{{10.0, 54.3}, {10.0, 55.0}, {11.0, 55.0}}
	far := [][]float64{{11.5, 48.1}, {11.6, 48.1}, {11.6, 48.2}}

	if !box.intersects(inside) || !box.intersects(overlapping) {
		t.Fatal("nearby polygons must match")
	}
	if box.intersects(far) || box.intersects(nil) {
		t.Fatal("far and empty polygons must not match")
	}
}

func TestPickCAPGroup(t *testing.T) {
	raw := `<alert><identifier>x</identifier><info><language>de-DE</language><event>STURMBÖEN</event>
		<eventCode><valueName>II</valueName><value>52</value></eventCode>
		<eventCode><valueName>GROUP</valueName><value>WIND</value></eventCode></info></alert>`
	var alert capAlert
	if err := xml.Unmarshal([]byte(raw), &alert); err != nil {
		t.Fatal(err)
	}
	codes := alert.Info[0].EventCode
	if len(codes) != 2 || codes[1].ValueName != "GROUP" || codes[1].Value != "WIND" {
		t.Fatalf("event codes not parsed: %+v", codes)
	}
}
