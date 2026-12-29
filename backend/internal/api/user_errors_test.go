package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	_ "github.com/go-sql-driver/mysql"
	"github.com/jmoiron/sqlx"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
)

// Without a database everything fails that asks it. Somebody then reads a sentence in their own
// language, and nothing about the database.
func TestCoursesAndFinancePlanSpeakTheLanguageOfTheAccount(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db, err := sqlx.Open("mysql", "nobody@tcp(127.0.0.1:1)/nothing")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	courses := NewCoursesHandler(repository.NewCoursesRepository(db), nil)
	plans := NewFinancePlanHandler(repository.NewFinancePlanRepository(db))

	cases := []struct {
		name, body      string
		status          int
		german, english string
		send            gin.HandlerFunc
	}{
		{"load saved coins", "", 500, "Deine Favoriten sind gerade nicht zu bekommen. Bitte später noch einmal.", "Your favourites are not available right now. Please try again later.", courses.ListSelections},
		{"remove a coin", "", 500, "Der Coin ließ sich nicht entfernen. Bitte später noch einmal.", "The coin could not be removed. Please try again later.", courses.DeleteSelection},
		{"save no coin", `{}`, 400, "Ungültige Anfrage", "Invalid request", courses.AddSelection},
		{"load the plan", "", 500, "Der Server hat gerade ein Problem.", "The server is having a problem right now.", plans.Get},
		{"load earlier versions", "", 500, "Der Server hat gerade ein Problem.", "The server is having a problem right now.", plans.Versions},
		{"save no plan", `no json`, 400, "Ungültige Anfrage", "Invalid request", plans.Save},
	}
	for _, tc := range cases {
		for language, want := range map[string]string{"de": tc.german, "en": tc.english} {
			method := http.MethodPost
			if tc.body == "" {
				method = http.MethodGet
			}
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			c.Request = httptest.NewRequest(method, "/api/x", strings.NewReader(tc.body))
			c.Params = gin.Params{{Key: "coinID", Value: "90"}}
			c.Set("user_id", "u")
			user := &models.User{ID: "u", Language: language}
			user.ModulePermissions.FinancePlan, user.EnabledModules.FinancePlan = true, true
			c.Set("user", user)
			tc.send(c)

			var got struct{ Error, Lang string }
			if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
				t.Fatalf("%s: %v in %s", tc.name, err, w.Body.String())
			}
			if w.Code != tc.status || got.Lang != language || got.Error != want {
				t.Errorf("%s (%s): got %d %+v, want %q", tc.name, language, w.Code, got, want)
			}
			if strings.Contains(w.Body.String(), "127.0.0.1") {
				t.Errorf("%s: says something about the database: %s", tc.name, w.Body.String())
			}
		}
	}
}
