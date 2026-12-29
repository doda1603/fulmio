package api

import (
	"encoding/json"
	"io"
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
func TestOlderModulesSpeakTheLanguageOfTheAccount(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db, err := sqlx.Open("mysql", "nobody@tcp(127.0.0.1:1)/nothing")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	courses := NewCoursesHandler(repository.NewCoursesRepository(db), nil)
	plans := NewFinancePlanHandler(repository.NewFinancePlanRepository(db))
	places := NewFavoritesHandler(repository.NewFavoriteRepository(db))
	rates := NewForexUserHandler(repository.NewForexRepository(db))
	shopping := NewShoppingListHandler(repository.NewShoppingListRepository(db))
	account := &AuthHandler{userRepo: repository.NewUserRepository(db)}
	weights := NewConsensusWeightsHandler(repository.NewConsensusWeightsRepository(db))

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
		{"save a place", `{"location":{"name":"Berlin","latitude":52.5,"longitude":13.4}}`, 500, "Der Ort ließ sich nicht merken. Bitte später noch einmal.", "The place could not be saved. Please try again later.", places.CreateFavorite},
		{"save no place", `no json`, 400, "Ungültige Anfrage", "Invalid request", places.CreateFavorite},
		{"remove a place", "", 500, "Der Ort ließ sich nicht entfernen. Bitte später noch einmal.", "The place could not be removed. Please try again later.", places.DeleteFavorite},
		{"another default place", "", 500, "Der Standard-Ort ließ sich nicht ändern. Bitte später noch einmal.", "The default place could not be changed. Please try again later.", places.SetDefaultFavorite},
		{"load the pair", "", 500, "Konnte nicht geladen werden. Bitte später noch einmal.", "Could not be loaded. Please try again later.", rates.GetSelection},
		{"save no pair", `{}`, 400, "Ungültige Anfrage", "Invalid request", rates.UpsertSelection},
		{"load the shopping list", "", 500, "Die Einkaufsliste ist gerade nicht zu bekommen. Bitte später noch einmal.", "The shopping list is not available right now. Please try again later.", shopping.GetLists},
		{"an item without a name", `{"name":" "}`, 400, "Der Artikel braucht einen Namen", "The item needs a name", shopping.CreateItem},
		{"a list without a name", `{"name":" "}`, 400, "Die Liste braucht einen Namen", "The list needs a name", shopping.CreateList},
		{"share a list", "", 500, "Der Einladungslink ließ sich nicht erstellen. Bitte später noch einmal.", "The invitation link could not be created. Please try again later.", shopping.GenerateShareCode},
		{"save the weather model", `{"model":"icon_d2"}`, 500, "Das Wettermodell ließ sich nicht speichern. Bitte später noch einmal.", "The weather model could not be saved. Please try again later.", account.UpdateWeatherModel},
		{"save an unknown model", `{"model":"tea leaves"}`, 400, "Ungültige Anfrage", "Invalid request", account.UpdateWeatherModel},
		{"save the modules", `{}`, 500, "Die Module ließen sich nicht speichern. Bitte später noch einmal.", "The modules could not be saved. Please try again later.", account.UpdateEnabledModules},
		{"save weights of 90 percent", `{"lat":50,"lon":10,"segments":[{"from":1,"to":14,"weights":{"auto":90,"ecmwf":0,"gfs":0}}]}`, 400, "Diese Gewichtung geht nicht", "This weighting is not possible", weights.Put},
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
			c.Params = gin.Params{{Key: "coinID", Value: "90"}, {Key: "id", Value: "f1"}, {Key: "listId", Value: "l1"}}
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

type answers func(*http.Request) (*http.Response, error)

func (f answers) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

// What the source of the exchange rates says about an error is English and for programs.
func TestForexKeepsTheWordsOfTheSourceToItself(t *testing.T) {
	gin.SetMode(gin.TestMode)
	for _, tc := range []struct {
		status, want int
		body, said   string
	}{
		{404, 404, `{"message":"not found"}`, "Für dieses Währungspaar gibt es keinen Kurs."},
		{422, 404, `{"message":"bad currency pair"}`, "Für dieses Währungspaar gibt es keinen Kurs."},
		{200, 404, `{"base":"EUR","rates":{}}`, "Für dieses Währungspaar gibt es keinen Kurs."},
		{429, 502, `{"message":"slow down"}`, "Die Wechselkurse sind gerade nicht zu bekommen. Bitte später noch einmal."},
		{500, 502, `<html>oops</html>`, "Die Wechselkurse sind gerade nicht zu bekommen. Bitte später noch einmal."},
	} {
		h := NewForexHandler()
		h.client.Transport = answers(func(*http.Request) (*http.Response, error) {
			return &http.Response{StatusCode: tc.status, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(tc.body))}, nil
		})
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest(http.MethodGet, "/api/forex/live?pairs=EURUSD", nil)
		h.GetLive(c)
		var got struct{ Error string }
		if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
			t.Fatalf("%d: %v in %s", tc.status, err, w.Body.String())
		}
		if w.Code != tc.want || got.Error != tc.said {
			t.Errorf("%d from the source: got %d %+v", tc.status, w.Code, got)
		}
	}
}
