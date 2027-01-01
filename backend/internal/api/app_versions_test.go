package api

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestAppVersions(t *testing.T) {
	const store = "https://play.google.com/store/apps/details?id=app.fulmio"
	for name, tc := range map[string]struct {
		env  map[string]string
		want string
	}{
		"nothing set": {nil, `{"android":{},"ios":{}}`},
		"each store has its own": {
			map[string]string{"APP_ANDROID_OLDEST": "10.49.0", "APP_ANDROID_NEWEST": " 10.52.1 ", "APP_ANDROID_STORE": store, "APP_IOS_NEWEST": "10.51.0"},
			`{"android":{"oldest":"10.49.0","newest":"10.52.1","store":"` + store + `"},"ios":{"newest":"10.51.0"}}`,
		},
		"the newest may be the oldest": {
			map[string]string{"APP_IOS_OLDEST": "10.50.0", "APP_IOS_NEWEST": "10.50.0"},
			`{"android":{},"ios":{"oldest":"10.50.0","newest":"10.50.0"}}`,
		},
		// Nobody could get past the update otherwise
		"an update nobody can get": {
			map[string]string{"APP_IOS_OLDEST": "10.60.0", "APP_IOS_NEWEST": "10.9.0", "APP_ANDROID_OLDEST": "10.50.0"},
			`{"android":{},"ios":{"newest":"10.9.0"}}`,
		},
		"not a version": {
			map[string]string{"APP_IOS_OLDEST": "10.50", "APP_IOS_NEWEST": "v10.50.0", "APP_ANDROID_NEWEST": "neueste"},
			`{"android":{},"ios":{}}`,
		},
	} {
		t.Run(name, func(t *testing.T) {
			gin.SetMode(gin.TestMode)
			r := gin.New()
			r.GET("/", AppVersions(func(key string) string { return tc.env[key] }, nil))
			w := httptest.NewRecorder()
			r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/", nil))
			if w.Code != http.StatusOK || w.Body.String() != tc.want {
				t.Errorf("got %d %s, want %s", w.Code, w.Body.String(), tc.want)
			}
		})
	}
}

func TestVersionBefore(t *testing.T) {
	for _, tc := range []struct {
		a, b string
		want bool
	}{{"10.9.0", "10.49.0", true}, {"10.49.0", "10.9.0", false}, {"10.49.0", "10.49.0", false}, {"10.49.9", "11.0.0", true}, {"10.49.1", "10.49.2", true}} {
		if got := versionBefore(tc.a, tc.b); got != tc.want {
			t.Errorf("%s before %s: got %v", tc.a, tc.b, got)
		}
	}
}

func TestWithoutAnAppOfItsOwn(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.GET("/app", AndroidApp(nil))
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/app", nil))
	if w.Code != http.StatusNotFound {
		t.Errorf("got %d", w.Code)
	}
}
