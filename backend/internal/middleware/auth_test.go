package middleware

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/api"
)

// Every module can get these answers, and the app has the sentence for the code.
func TestAuthMiddlewareNamesWhatIsWrong(t *testing.T) {
	gin.SetMode(gin.TestMode)
	t.Setenv("JWT_SECRET", strings.Repeat("only for this test ", 3))
	r := gin.New()
	r.Use(AuthMiddleware(api.NewAuthHandler(nil), nil))
	r.GET("/", func(c *gin.Context) { t.Error("got through") })
	for _, header := range []string{"", "Basic abc", "Bearer nonsense"} {
		w := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/", nil)
		if header != "" {
			req.Header.Set("Authorization", header)
		}
		r.ServeHTTP(w, req)
		var got struct{ Code string }
		if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
			t.Fatal(err)
		}
		if w.Code != http.StatusUnauthorized || got.Code != "session_over" {
			t.Errorf("%q: got %d %s", header, w.Code, w.Body.String())
		}
	}
}
