package api

import (
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"

	"github.com/gin-contrib/cors"
	"github.com/gin-gonic/gin"
)

func TestAllowedOrigins(t *testing.T) {
	got := AllowedOrigins(" https://a.example , ,https://localhost")
	if want := []string{"https://a.example", "https://localhost", "capacitor://localhost"}; !reflect.DeepEqual(got, want) {
		t.Errorf("got %v, want %v", got, want)
	}

	// cors panics about schemes it does not know, so this also is the start of the server
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(cors.New(cors.Config{AllowOrigins: got, CustomSchemas: []string{IOSAppScheme}, AllowMethods: []string{"GET"}, AllowCredentials: true}))
	r.GET("/", func(c *gin.Context) { c.Status(http.StatusOK) })
	for origin, allowed := range map[string]bool{"capacitor://localhost": true, "https://localhost": true, "https://a.example": true, "capacitor://evil": false, "http://localhost": false, "https://localhost.evil.example": false} {
		req := httptest.NewRequest(http.MethodGet, "http://api.example/", nil)
		req.Header.Set("Origin", origin)
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		if ok := w.Header().Get("Access-Control-Allow-Origin") == origin; ok != allowed {
			t.Errorf("%s: allowed %v", origin, ok)
		}
	}
}
