package services

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"fulmio/backend/internal/models"
)

func TestOpenMeteoForecastURL_encodesTimezone(t *testing.T) {
	fav := &models.Favorite{
		Latitude:  48.1351,
		Longitude: 11.582,
		Timezone:  "Europe/Berlin",
	}
	u := openMeteoForecastURL(fav, "temperature_2m", "uv_index_max", 1)
	if !strings.Contains(u, "timezone=Europe%2FBerlin") && !strings.Contains(u, "timezone=Europe/Berlin") {
		t.Fatalf("expected encoded timezone in URL, got %q", u)
	}
}

func TestBuildTodayNarrative_returnsBody(t *testing.T) {
	if testing.Short() {
		t.Skip("skipping Open-Meteo integration in short mode")
	}
	n := &PushNotifier{}
	fav := &models.Favorite{
		Name:      "München",
		Latitude:  48.1351,
		Longitude: 11.582,
		Timezone:  "Europe/Berlin",
	}
	p, err := n.buildTodayNarrative(german, "u1", fav)
	if err != nil {
		t.Fatalf("buildTodayNarrative: %v", err)
	}
	if strings.TrimSpace(p.Body) == "" {
		t.Fatalf("expected non-empty body, title=%q", p.Title)
	}
}

func TestBuildTodaySummary_returnsBody(t *testing.T) {
	if testing.Short() {
		t.Skip("skipping Open-Meteo integration in short mode")
	}
	n := &PushNotifier{}
	fav := &models.Favorite{
		Name:      "München",
		Latitude:  48.1351,
		Longitude: 11.582,
		Timezone:  "Europe/Berlin",
	}
	p, err := n.buildTodaySummary(german, "u1", fav)
	if err != nil {
		t.Fatalf("buildTodaySummary: %v", err)
	}
	if strings.TrimSpace(p.Body) == "" {
		t.Fatal("expected non-empty summary body")
	}
	if !strings.Contains(p.Body, "Max") {
		t.Fatalf("expected temperature in body, got %q", p.Body)
	}
}

func TestBuildPayloadForUser_noFavorite(t *testing.T) {
	n := &PushNotifier{}
	p := n.buildPayloadForUser(german, "user-1", nil)
	if p.Body != genericWeatherPayload(german).Body {
		t.Fatalf("expected generic payload, got %q", p.Body)
	}
}

func konradTestCell(overrides func(*KonradCellAssessment)) KonradCellAssessment {
	c := KonradCellAssessment{
		KonradCell: KonradCell{ID: "21"},
		DistanceKm: 30,
	}
	if overrides != nil {
		overrides(&c)
	}
	return c
}

func TestFindPushRelevantCell(t *testing.T) {
	if _, ok := findPushRelevantCell(nil, false); ok {
		t.Fatal("no cells must not trigger")
	}

	// Benign cell right overhead: no severe signals -> no push.
	benign := konradTestCell(func(c *KonradCellAssessment) { c.Overhead = true })
	if _, ok := findPushRelevantCell([]KonradCellAssessment{benign}, false); ok {
		t.Fatal("cell without severe signals must not trigger")
	}

	// Overhead with hail -> trigger.
	hail := konradTestCell(func(c *KonradCellAssessment) {
		c.Overhead = true
		c.Hail = true
	})
	if got, ok := findPushRelevantCell([]KonradCellAssessment{benign, hail}, false); !ok || got.ID != "21" || !got.Hail {
		t.Fatalf("expected hail cell, got %+v ok=%v", got, ok)
	}

	// Approaching within the window with lightning -> trigger.
	near := konradTestCell(func(c *KonradCellAssessment) {
		c.Approaching = true
		c.EtaMinutes = 20
		c.ClosestApproachKm = 6
		c.LightningRate = 4
	})
	if _, ok := findPushRelevantCell([]KonradCellAssessment{near}, false); !ok {
		t.Fatal("approaching lightning cell should trigger")
	}

	// Same cell but too late/too far -> no trigger.
	far := konradTestCell(func(c *KonradCellAssessment) {
		c.Approaching = true
		c.EtaMinutes = 45
		c.ClosestApproachKm = 6
		c.LightningRate = 4
	})
	if _, ok := findPushRelevantCell([]KonradCellAssessment{far}, false); ok {
		t.Fatal("cell beyond ETA window must not trigger")
	}
	miss := konradTestCell(func(c *KonradCellAssessment) {
		c.Approaching = true
		c.EtaMinutes = 20
		c.ClosestApproachKm = 15
		c.LightningRate = 4
	})
	if _, ok := findPushRelevantCell([]KonradCellAssessment{miss}, false); ok {
		t.Fatal("cell missing the point must not trigger")
	}
}

func TestFormatKonradCellBody(t *testing.T) {
	overhead := konradTestCell(func(c *KonradCellAssessment) {
		c.Overhead = true
		c.Hail = true
	})
	if got := formatKonradCellBody(german, overhead, "München"); got != "Gewitterzelle direkt über München. Hagel möglich." {
		t.Fatalf("got %q", got)
	}

	approaching := konradTestCell(func(c *KonradCellAssessment) {
		c.Approaching = true
		c.EtaMinutes = 18
		c.HeavyRain = true
	})
	if got := formatKonradCellBody(german, approaching, ""); got != "Gewitterzelle erreicht deinen Ort in ca. 18 Minuten. Starkregen möglich." {
		t.Fatalf("got %q", got)
	}

	plain := konradTestCell(func(c *KonradCellAssessment) {
		c.Approaching = true
		c.EtaMinutes = 5
	})
	if got := formatKonradCellBody(german, plain, "Berlin"); got != "Gewitterzelle erreicht Berlin in ca. 5 Minuten." {
		t.Fatalf("got %q", got)
	}
}

type fakePushStore struct {
	subs           []models.PushSubscription
	getEnabledCall int
	prefs          map[string]models.PushPreferences // overrides the defaults
	saved          []models.PushAlertSent
	gone           []string
}

func (f *fakePushStore) DeleteGone(endpoint string) error {
	f.gone = append(f.gone, endpoint)
	return nil
}

func (f *fakePushStore) GetByUser(userID string) ([]models.PushSubscription, error) {
	var out []models.PushSubscription
	for _, s := range f.subs {
		if s.UserID == userID {
			out = append(out, s)
		}
	}
	return out, nil
}

func (f *fakePushStore) GetEnabled() ([]models.PushSubscription, error) {
	f.getEnabledCall++
	return f.subs, nil
}

func (f *fakePushStore) UpdateLastSent(id string, ts time.Time) error { return nil }

func (f *fakePushStore) GetPreferencesForUsers(userIDs []string) (map[string]models.PushPreferences, error) {
	out := make(map[string]models.PushPreferences, len(userIDs))
	for _, id := range userIDs {
		out[id] = models.DefaultPushPreferences(id)
		if p, ok := f.prefs[id]; ok {
			out[id] = p
		}
	}
	return out, nil
}

func (f *fakePushStore) GetAlertsSent([]string, time.Time) (map[string]map[string]models.PushAlertSent, error) {
	return nil, nil
}

func (f *fakePushStore) SaveAlertSent(alert models.PushAlertSent) error {
	f.saved = append(f.saved, alert)
	return nil
}

func (f *fakePushStore) PruneAlertsSent(time.Time) error { return nil }

type fakeFavoriteStore struct {
	favs        map[string]*models.Favorite
	batchCalls  int
	batchIDs    []string
	singleCalls int
}

func (f *fakeFavoriteStore) GetPrimaryFavorite(userID string) (*models.Favorite, error) {
	f.singleCalls++
	return f.favs[userID], nil
}

func (f *fakeFavoriteStore) GetPrimaryFavorites(userIDs []string) (map[string]*models.Favorite, error) {
	f.batchCalls++
	f.batchIDs = append([]string(nil), userIDs...)
	out := make(map[string]*models.Favorite)
	for _, id := range userIDs {
		if fav, ok := f.favs[id]; ok {
			out[id] = fav
		}
	}
	return out, nil
}

type sentPush struct {
	endpoint string
	payload  NotificationPayload
}

func newTestNotifier(ps *fakePushStore, fs *fakeFavoriteStore, rt *fakeRoundTripper) (*PushNotifier, *[]sentPush) {
	sent := &[]sentPush{}
	n := &PushNotifier{
		pushRepo:     ps,
		favoriteRepo: fs,
		imminentSent: make(map[string]time.Time),
		cellSent:     make(map[string]time.Time),
		precipCache:  make(map[string]*precipForecast),
		httpClient:   &http.Client{Transport: rt},
		sendFn: func(endpoint, p256dh, auth string, payload NotificationPayload) error {
			*sent = append(*sent, sentPush{endpoint: endpoint, payload: payload})
			return nil
		},
	}
	return n, sent
}

// openMeteoUnixJSON builds an hourly unixtime response with rain at rainAt (if non-zero).
func openMeteoUnixJSON(start time.Time, hours int, rainAt time.Time, offsetSeconds int) string {
	var times, prec, prob []string
	for i := 0; i < hours; i++ {
		t := start.Add(time.Duration(i) * time.Hour)
		times = append(times, fmt.Sprint(t.Unix()))
		p := "0"
		if !rainAt.IsZero() && t.Equal(rainAt) {
			p = "1.2"
		}
		prec = append(prec, p)
		prob = append(prob, "10")
	}
	return fmt.Sprintf(`{"utc_offset_seconds":%d,"hourly":{"time":[%s],"precipitation":[%s],"precipitation_probability":[%s]}}`,
		offsetSeconds, strings.Join(times, ","), strings.Join(prec, ","), strings.Join(prob, ","))
}

func TestRunTick_loadsSubscriptionsAndFavoritesOnce(t *testing.T) {
	sentToday := time.Now()
	ps := &fakePushStore{subs: []models.PushSubscription{
		{ID: "s1", UserID: "u1", Endpoint: "e1", TimeZone: "Europe/Berlin", LastSent: &sentToday},
		{ID: "s2", UserID: "u1", Endpoint: "e2", TimeZone: "Europe/Berlin", LastSent: &sentToday},
		{ID: "s3", UserID: "u2", Endpoint: "e3", TimeZone: "Europe/Berlin", LastSent: &sentToday},
	}}
	fs := &fakeFavoriteStore{favs: map[string]*models.Favorite{
		"u1": {ID: "f1", Name: "Berlin", Latitude: 52.52, Longitude: 13.40, Timezone: "Europe/Berlin"},
		"u2": {ID: "f2", Name: "Rom", Latitude: 41.90, Longitude: 12.50, Timezone: "Europe/Rome"},
	}}
	rt := &fakeRoundTripper{handler: func(req *http.Request) (int, string, error) {
		return 200, openMeteoUnixJSON(time.Now().Truncate(time.Hour).Add(-2*time.Hour), 24, time.Time{}, 7200), nil
	}}
	n, sent := newTestNotifier(ps, fs, rt)

	if err := n.runTick(); err != nil {
		t.Fatal(err)
	}
	if ps.getEnabledCall != 1 {
		t.Fatalf("GetEnabled calls = %d, want 1", ps.getEnabledCall)
	}
	if fs.batchCalls != 1 || fs.singleCalls != 0 {
		t.Fatalf("favorite loads: batch=%d single=%d, want 1/0", fs.batchCalls, fs.singleCalls)
	}
	if strings.Join(fs.batchIDs, ",") != "u1,u2" {
		t.Fatalf("batch user IDs = %v, want distinct [u1 u2]", fs.batchIDs)
	}
	if len(*sent) != 0 {
		t.Fatalf("no rain in window, expected no push, got %+v", *sent)
	}

	// Second tick: again one subscription load, fallback served from cache.
	if err := n.runTick(); err != nil {
		t.Fatal(err)
	}
	if ps.getEnabledCall != 2 || fs.batchCalls != 2 {
		t.Fatalf("second tick: GetEnabled=%d batch=%d, want 2/2", ps.getEnabledCall, fs.batchCalls)
	}
	if got := rt.count("https://api.open-meteo.com/"); got != 2 {
		t.Fatalf("Open-Meteo requests after two ticks = %d, want 2 (one per location)", got)
	}
}

func TestImminentRainFallback_throttledPerLocation(t *testing.T) {
	now := time.Date(2026, 10, 4, 12, 0, 0, 0, time.UTC)
	rt := &fakeRoundTripper{handler: func(req *http.Request) (int, string, error) {
		return 200, openMeteoUnixJSON(now.Add(-12*time.Hour), 36, time.Time{}, 7200), nil
	}}
	n, sent := newTestNotifier(&fakePushStore{}, &fakeFavoriteStore{}, rt)
	fav := &models.Favorite{ID: "f1", Name: "Berlin", Latitude: 52.52, Longitude: 13.40, Timezone: "Europe/Berlin"}
	sameSpot := &models.Favorite{ID: "f2", Name: "Zuhause", Latitude: 52.52, Longitude: 13.40, Timezone: "Europe/Berlin"}
	sub := models.PushSubscription{ID: "s1", UserID: "u1", Endpoint: "e1"}

	for _, offset := range []time.Duration{0, time.Minute, 5 * time.Minute, 14 * time.Minute} {
		n.tryImminentRainFromOpenMeteo([]models.PushSubscription{sub}, fav, now.Add(offset))
		n.tryImminentRainFromOpenMeteo([]models.PushSubscription{sub}, sameSpot, now.Add(offset))
	}
	if got := rt.count("https://api.open-meteo.com/"); got != 1 {
		t.Fatalf("requests within 15 min = %d, want 1", got)
	}
	n.tryImminentRainFromOpenMeteo([]models.PushSubscription{sub}, fav, now.Add(15*time.Minute))
	if got := rt.count("https://api.open-meteo.com/"); got != 2 {
		t.Fatalf("requests after 15 min = %d, want 2", got)
	}

	// A failing fetch is throttled as well and keeps the previous data.
	rt.handler = func(req *http.Request) (int, string, error) { return 503, "", nil }
	for _, offset := range []time.Duration{31 * time.Minute, 32 * time.Minute, 40 * time.Minute} {
		n.tryImminentRainFromOpenMeteo([]models.PushSubscription{sub}, fav, now.Add(offset))
	}
	if got := rt.count("https://api.open-meteo.com/"); got != 3 {
		t.Fatalf("requests with failing API = %d, want 3", got)
	}
	if len(*sent) != 0 {
		t.Fatalf("expected no push, got %+v", *sent)
	}
}

func TestImminentRainFallback_usesFavoriteTimezone(t *testing.T) {
	// Device in Tokyo, favorite in New York (UTC-4 in October).
	ny, err := time.LoadLocation("America/New_York")
	if err != nil {
		t.Skip("tzdata not available")
	}
	tokyo, err := time.LoadLocation("Asia/Tokyo")
	if err != nil {
		t.Skip("tzdata not available")
	}
	rainAt := time.Date(2026, 10, 4, 9, 0, 0, 0, ny) // 13:00 UTC
	now := rainAt.Add(-40 * time.Minute).In(tokyo)
	rt := &fakeRoundTripper{handler: func(req *http.Request) (int, string, error) {
		return 200, openMeteoUnixJSON(time.Date(2026, 10, 4, 0, 0, 0, 0, ny), 24, rainAt, -4*3600), nil
	}}
	n, sent := newTestNotifier(&fakePushStore{}, &fakeFavoriteStore{}, rt)
	fav := &models.Favorite{ID: "f1", Name: "New York", Latitude: 40.71, Longitude: -74.01, Timezone: "America/New_York"}
	sub := models.PushSubscription{ID: "s1", UserID: "u1", Endpoint: "e1", TimeZone: "Asia/Tokyo"}

	n.tryImminentRainFromOpenMeteo([]models.PushSubscription{sub}, fav, now)

	if len(rt.requests) != 1 || !strings.Contains(rt.requests[0], "timeformat=unixtime") ||
		!strings.Contains(rt.requests[0], "timezone=America%2FNew_York") {
		t.Fatalf("unexpected request %v", rt.requests)
	}
	if len(*sent) != 1 {
		t.Fatalf("expected exactly one push, got %d", len(*sent))
	}
	if want := "Gegen 09:00 Uhr an New York — Schirm einpacken."; (*sent)[0].payload.Body != want {
		t.Fatalf("body = %q, want %q", (*sent)[0].payload.Body, want)
	}

	// Cooldown: the next check must not send again.
	favs := &tickFavorites{n: n, loaded: true, favs: map[string]*models.Favorite{"u1": fav}}
	n.tryImminentRainForUser([]models.PushSubscription{sub}, favs)
	if len(*sent) != 1 {
		t.Fatalf("expected no duplicate push, got %d", len(*sent))
	}
}

func TestRainPushRespectsPreferences(t *testing.T) {
	loc, _ := time.LoadLocation("Europe/Berlin")
	now := time.Now().In(loc)
	rainAt := now.Truncate(time.Hour).Add(time.Hour)
	if d := rainAt.Sub(now).Minutes(); d < 25 || d > 55 {
		rainAt = now.Add(40 * time.Minute)
	}

	rainTick := func(t *testing.T, prefs models.PushPreferences) int {
		t.Helper()
		ps := &fakePushStore{
			subs:  []models.PushSubscription{{ID: "s1", UserID: "u1", Endpoint: "e1", TimeZone: "Europe/Berlin"}},
			prefs: map[string]models.PushPreferences{"u1": prefs},
		}
		fs := &fakeFavoriteStore{favs: map[string]*models.Favorite{
			"u1": {ID: "f1", Name: "Berlin", Latitude: 52.52, Longitude: 13.40, Timezone: "Europe/Berlin"},
		}}
		rt := &fakeRoundTripper{handler: func(req *http.Request) (int, string, error) {
			return 200, fmt.Sprintf(`{"utc_offset_seconds":3600,"hourly":{"time":[%d],"precipitation":[2],"precipitation_probability":[90]}}`, rainAt.Unix()), nil
		}}
		n, sent := newTestNotifier(ps, fs, rt)
		if err := n.runTick(); err != nil {
			t.Fatal(err)
		}
		rain := 0
		for _, s := range *sent {
			if strings.Contains(s.payload.Title, "Niederschlag") {
				rain++
			}
		}
		return rain
	}

	if got := rainTick(t, models.DefaultPushPreferences("u1")); got != 1 {
		t.Fatalf("defaults: %d rain pushes, want 1", got)
	}

	off := models.DefaultPushPreferences("u1")
	off.RainEnabled = false
	if got := rainTick(t, off); got != 0 {
		t.Fatalf("rain disabled: %d rain pushes, want 0", got)
	}

	quiet := models.DefaultPushPreferences("u1")
	quiet.QuietEnabled = true
	quiet.QuietStart = now.Add(-time.Hour).Format("15:04")
	quiet.QuietEnd = now.Add(time.Hour).Format("15:04")
	if got := rainTick(t, quiet); got != 0 {
		t.Fatalf("quiet hours: %d rain pushes, want 0", got)
	}
}

func TestFindPushRelevantCellDuringQuietHours(t *testing.T) {
	lightning := konradTestCell(func(c *KonradCellAssessment) {
		c.ID = "blitz"
		c.Overhead = true
		c.LightningRate = 4
	})
	hail := konradTestCell(func(c *KonradCellAssessment) {
		c.ID = "hagel"
		c.Approaching = true
		c.EtaMinutes = 20
		c.ClosestApproachKm = 5
		c.Hail = true
	})
	if got, ok := findPushRelevantCell([]KonradCellAssessment{lightning, hail}, true); !ok || got.ID != "hagel" {
		t.Fatalf("hail behind a harmless cell must get through, got %+v, %v", got, ok)
	}
	if _, ok := findPushRelevantCell([]KonradCellAssessment{lightning}, true); ok {
		t.Fatal("lightning alone stays silent during quiet hours")
	}
}

func TestRainPushReachesEveryDevice(t *testing.T) {
	loc, _ := time.LoadLocation("Europe/Berlin")
	rainAt := time.Now().In(loc).Add(40 * time.Minute)
	ps := &fakePushStore{subs: []models.PushSubscription{
		{ID: "s1", UserID: "u1", Endpoint: "phone", TimeZone: "Europe/Berlin"},
		{ID: "s2", UserID: "u1", Endpoint: "tablet", TimeZone: "Europe/Berlin"},
	}}
	fs := &fakeFavoriteStore{favs: map[string]*models.Favorite{
		"u1": {ID: "f1", Name: "Berlin", Latitude: 52.52, Longitude: 13.40, Timezone: "Europe/Berlin"},
	}}
	rt := &fakeRoundTripper{handler: func(req *http.Request) (int, string, error) {
		return 200, fmt.Sprintf(`{"utc_offset_seconds":3600,"hourly":{"time":[%d],"precipitation":[2],"precipitation_probability":[90]}}`, rainAt.Unix()), nil
	}}
	n, sent := newTestNotifier(ps, fs, rt)
	if err := n.runTick(); err != nil {
		t.Fatal(err)
	}
	endpoints := map[string]bool{}
	for _, s := range *sent {
		if strings.Contains(s.payload.Title, "Niederschlag") {
			endpoints[s.endpoint] = true
		}
	}
	if !endpoints["phone"] || !endpoints["tablet"] {
		t.Fatalf("both devices must get the push, got %v", endpoints)
	}

	*sent = nil
	if err := n.runTick(); err != nil {
		t.Fatal(err)
	}
	if len(*sent) != 0 {
		t.Fatalf("the throttle must hold after the first round, got %+v", *sent)
	}
}
