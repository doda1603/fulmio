package api

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

// One request over all years took 220 MB, a few at once the whole server.
func TestPeriodParams(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.GET("/", func(c *gin.Context) {
		if _, _, ok := periodParams(c); ok {
			c.Status(http.StatusOK)
		}
	})
	for query, want := range map[string]int{
		"": http.StatusOK, "?start=2020-01-01&end=2026-12-31": http.StatusOK, "?start=1950-01-01&end=2049-12-31": http.StatusOK,
		"?start=0001-01-01&end=9999-12-31": http.StatusBadRequest, "?start=1900-01-01&end=2026-12-31": http.StatusBadRequest, "?start=x&end=y": http.StatusOK,
	} {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/"+query, nil))
		if w.Code != want {
			t.Errorf("%q: %d, want %d", query, w.Code, want)
		}
	}
}
