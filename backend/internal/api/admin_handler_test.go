package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/models"
)

// What an admin gets wrong is said before the database is asked, in the language of the account.
func TestAdminUserFormSaysWhatIsWrong(t *testing.T) {
	gin.SetMode(gin.TestMode)
	h := NewAdminHandler(nil, nil)
	const german, english = "de", "en"
	cases := []struct {
		name, language, body, want string
		send                       gin.HandlerFunc
	}{
		{"short name", german, `{"username":"ab","password":"long enough"}`, "Benutzername muss mindestens 3 Zeichen lang sein", h.CreateUser},
		{"short password", german, `{"username":"anna","password":"1234567"}`, "Passwort muss mindestens 8 Zeichen lang sein", h.CreateUser},
		{"short password", english, `{"username":"anna","password":"1234567"}`, "The password has to have at least 8 characters", h.CreateUser},
		{"no password", german, `{"username":"anna"}`, "Passwort muss mindestens 8 Zeichen lang sein", h.CreateUser},
		{"new short name", german, `{"username":"ab"}`, "Benutzername muss mindestens 3 Zeichen lang sein", h.UpdateUser},
		{"new short password", english, `{"password":"1234567"}`, "The password has to have at least 8 characters", h.UpdateUser},
		{"nothing at all", german, `{}`, "Ungültige Anfrage", h.UpdateUser},
	}
	for _, tc := range cases {
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest(http.MethodPost, "/api/admin/users", strings.NewReader(tc.body))
		c.Set("user", &models.User{IsAdmin: true, Language: tc.language})
		tc.send(c)
		var got struct{ Error, Lang string }
		if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
			t.Fatal(err)
		}
		if w.Code != http.StatusBadRequest || got.Error != tc.want || got.Lang != tc.language {
			t.Errorf("%s (%s): got %d %+v, want %q", tc.name, tc.language, w.Code, got, tc.want)
		}
	}
}

func TestAdminRoutesTurnOthersAway(t *testing.T) {
	gin.SetMode(gin.TestMode)
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest(http.MethodGet, "/api/admin/users", nil)
	c.Set("user", &models.User{Language: "en"})
	NewAdminHandler(nil, nil).GetUsers(c)
	if w.Code != http.StatusForbidden || !strings.Contains(w.Body.String(), "You need admin rights for this") {
		t.Errorf("got %d %s", w.Code, w.Body.String())
	}
}
