package api

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestGetPlace(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.GET("/place", GetPlace)
	for query, want := range map[string]struct {
		code int
		body string
	}{
		"lat=48.137&lon=11.575&lang=de": {http.StatusOK, `{"country_code":"DE","name":"München","region":"Bayern"}`},
		"lat=48.137&lon=11.575&lang=en": {http.StatusOK, `{"country_code":"DE","name":"Munich","region":"Bavaria"}`},
		"lat=48.137&lon=11.575":         {http.StatusOK, `{"country_code":"DE","name":"München","region":"Bayern"}`},
		"lat=40&lon=-40&lang=de":        {http.StatusOK, `{}`},
		"lat=91&lon=0":                  {http.StatusBadRequest, `{"error":"invalid lat"}`},
		"lat=NaN&lon=0":                 {http.StatusBadRequest, `{"error":"invalid lat"}`},
		"lat=48":                        {http.StatusBadRequest, `{"error":"invalid lon"}`},
	} {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/place?"+query, nil))
		if w.Code != want.code || w.Body.String() != want.body {
			t.Errorf("%s: got %d %s, want %d %s", query, w.Code, w.Body.String(), want.code, want.body)
		}
	}
}
