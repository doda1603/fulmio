package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/services"
)

func TestDWDEndpoints_invalidCoordinates(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	nowcast := NewDWDRadarNowcastHandler(services.NewDWDRadarNowcastService(), nil)
	r.GET("/nowcast", nowcast.GetNowcast)
	r.GET("/nowcast/map", nowcast.GetNowcastMap)
	r.GET("/clouds/map", NewSatCloudHandler(services.NewSatCloudService()).GetCloudMap)
	r.GET("/cells", NewDWDKonrad3DHandler(services.NewDWDKonrad3DService()).GetCells)
	r.GET("/warnings", NewWeatherWarningsHandler(nil, nil).GetWarnings)
	r.GET("/pollen", NewDWDPollenHandler(nil).GetPollen)

	cases := []struct{ query, want string }{
		{"lat=abc&lon=10", "invalid lat"},
		{"lat=NaN&lon=10", "invalid lat"},
		{"lat=Inf&lon=10", "invalid lat"},
		{"lat=91&lon=10", "invalid lat"},
		{"lat=-90.5&lon=10", "invalid lat"},
		{"lon=10", "invalid lat"},
		{"lat=50&lon=nan", "invalid lon"},
		{"lat=50&lon=-Inf", "invalid lon"},
		{"lat=50&lon=180.1", "invalid lon"},
		{"lat=50", "invalid lon"},
	}
	for _, path := range []string{"/nowcast", "/nowcast/map", "/clouds/map", "/cells", "/warnings", "/pollen"} {
		for _, tc := range cases {
			w := httptest.NewRecorder()
			r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, path+"?"+tc.query, nil))
			if w.Code != http.StatusBadRequest {
				t.Fatalf("%s?%s: status %d, want 400", path, tc.query, w.Code)
			}
			if path == "/pollen" {
				continue // own messages ("invalid lat value", "... required")
			}
			var body map[string]string
			_ = json.Unmarshal(w.Body.Bytes(), &body)
			if body["error"] != tc.want {
				t.Fatalf("%s?%s: error %q, want %q", path, tc.query, body["error"], tc.want)
			}
		}
	}
}

func TestParseCoord_valid(t *testing.T) {
	if v, ok := parseLat(" 52.52 "); !ok || v != 52.52 {
		t.Fatalf("parseLat = %v, %v", v, ok)
	}
	if v, ok := parseLon("-180"); !ok || v != -180 {
		t.Fatalf("parseLon = %v, %v", v, ok)
	}
}

func TestIPRateLimit(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.GET("/map", IPRateLimitPerMinute(30), func(c *gin.Context) { c.Status(http.StatusOK) })

	do := func(ip string) int {
		req := httptest.NewRequest(http.MethodGet, "/map", nil)
		req.RemoteAddr = ip + ":1234"
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		return w.Code
	}
	for i := 0; i < 30; i++ {
		if code := do("10.0.0.1"); code != http.StatusOK {
			t.Fatalf("request %d: status %d", i+1, code)
		}
	}
	if code := do("10.0.0.1"); code != http.StatusTooManyRequests {
		t.Fatalf("31st request: status %d, want 429", code)
	}
	if code := do("10.0.0.2"); code != http.StatusOK {
		t.Fatalf("other IP: status %d, want 200", code)
	}
}

func TestIPRateLimiter_maxClients(t *testing.T) {
	l := &ipRateLimiter{limit: 30, window: time.Minute, maxClients: 100, clients: make(map[string]*ipRateWindow)}
	now := time.Now()
	for i := 0; i < 1000; i++ {
		if !l.allow(fmt.Sprintf("10.0.%d.%d", i/256, i%256), now) {
			t.Fatalf("new IP %d rejected", i)
		}
		if n := len(l.clients); n > 100 {
			t.Fatalf("clients = %d, max 100", n)
		}
	}

	// Expired windows are dropped first; live ones survive while there is room.
	l.clients = make(map[string]*ipRateWindow)
	for i := 0; i < 50; i++ {
		l.allow(fmt.Sprintf("old-%d", i), now.Add(-2*time.Minute))
	}
	for i := 0; i < 50; i++ {
		l.allow(fmt.Sprintf("live-%d", i), now)
	}
	l.allow("new", now)
	if _, ok := l.clients["live-0"]; !ok || len(l.clients) != 51 {
		t.Fatalf("after sweep: %d clients, live-0 kept=%v", len(l.clients), ok)
	}
}
