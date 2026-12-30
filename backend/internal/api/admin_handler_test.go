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
		{"half a password", german, `{"username":"anna","login":{"salt":"AAAA"}}`, "Die Anfrage ist unvollständig", h.CreateUser},
		{"half a password", english, `{"username":"anna","login":{"salt":"AAAA"}}`, "The request is incomplete", h.CreateUser},
		{"new short name", german, `{"username":"ab"}`, "Benutzername muss mindestens 3 Zeichen lang sein", h.UpdateUser},
		{"half a new password", english, `{"login":{}}`, "The request is incomplete", h.UpdateUser},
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

// A page from before December 30, 2026 sends the password itself. It must not be stored: nobody could sign in with it.
func TestAdminPasswordsOfOldPages(t *testing.T) {
	gin.SetMode(gin.TestMode)
	h := NewAdminHandler(nil, nil)
	for _, send := range []gin.HandlerFunc{h.CreateUser, h.UpdateUser} {
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest(http.MethodPost, "/api/admin/users", strings.NewReader(`{"username":"anna","password":"lang genug"}`))
		c.Set("user", &models.User{IsAdmin: true})
		if send(c); w.Code != http.StatusBadRequest || !strings.Contains(w.Body.String(), "app_too_old") {
			t.Errorf("got %d %s", w.Code, w.Body.String())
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
