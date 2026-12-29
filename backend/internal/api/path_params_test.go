package api

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestRejectEmptyParams(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(RejectEmptyParams())
	reached := ""
	r.POST("/channels/:id/skills/:skill", func(c *gin.Context) { reached = c.Param("id") + "|" + c.Param("skill") })
	r.GET("/state", func(c *gin.Context) { reached = "state" })

	for path, want := range map[string]int{
		"/channels/a/skills/b": http.StatusOK, "/channels//skills/b": http.StatusNotFound, "/channels/%2Fskills/b": http.StatusNotFound,
		"/channels/%20/skills/b": http.StatusNotFound, "/channels/a/skills/%09": http.StatusNotFound, "/channels/a%20b/skills/c": http.StatusOK,
	} {
		reached = ""
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(http.MethodPost, path, nil))
		if w.Code != want || (want != http.StatusOK && reached != "") {
			t.Errorf("%s: %d, reached %q, want %d", path, w.Code, reached, want)
		}
	}
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/state", nil))
	if w.Code != http.StatusOK || reached != "state" {
		t.Errorf("a path without parameters: %d", w.Code)
	}
}
