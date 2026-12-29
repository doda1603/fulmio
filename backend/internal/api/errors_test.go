package api

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestInternalErrorHidesDetails(t *testing.T) {
	gin.SetMode(gin.TestMode)
	secret := errors.New("Error 1146 (42S02): Table 'superapp.push_subscriptions' doesn't exist")
	cases := []struct {
		method, msg, want string
		status            int
		send              func(*gin.Context, error, string)
	}{
		{http.MethodGet, "", "Konnte nicht geladen werden", http.StatusInternalServerError, internalError},
		{http.MethodPost, "", "Konnte nicht gespeichert werden", http.StatusInternalServerError, internalError},
		{http.MethodPut, "Fehler beim Speichern", "Fehler beim Speichern", http.StatusInternalServerError, internalError},
		{http.MethodGet, "Wetterdaten gerade nicht verfügbar", "Wetterdaten gerade nicht verfügbar", http.StatusBadGateway, upstreamError},
	}
	for _, tc := range cases {
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest(tc.method, "/api/x", nil)
		tc.send(c, secret, tc.msg)
		body := w.Body.String()
		if w.Code != tc.status || !strings.Contains(body, tc.want) {
			t.Errorf("%s: got %d %s, want %d with %q", tc.method, w.Code, body, tc.status, tc.want)
		}
		if strings.Contains(body, "superapp") || strings.Contains(body, "1146") {
			t.Errorf("%s: response leaks the database error: %s", tc.method, body)
		}
	}
}
