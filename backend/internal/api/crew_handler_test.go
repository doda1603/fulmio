package api

import (
	"database/sql"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
)

func TestCrewNeedsTheModule(t *testing.T) {
	gin.SetMode(gin.TestMode)
	models.SetSuperadmin("chef")
	defer models.SetSuperadmin("")
	crew := models.ModulePermissions{Crew: true}
	h := &CrewHandler{}
	call := func(user *models.User, handler gin.HandlerFunc) int {
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest(http.MethodGet, "/", nil)
		if user != nil {
			c.Set("user", user)
		}
		handler(c)
		return w.Code
	}
	if code := call(nil, h.State); code != http.StatusUnauthorized {
		t.Errorf("without login: %d", code)
	}
	if code := call(&models.User{ID: "1", EnabledModules: crew}, h.State); code != http.StatusForbidden {
		t.Errorf("without the module: %d", code)
	}
	admin := &models.User{ID: "2", Username: "anna", IsAdmin: true, ModulePermissions: crew, EnabledModules: crew}
	for name, handler := range map[string]gin.HandlerFunc{
		"image": h.AdminImage, "file": h.AdminFile, "storage": h.AdminStorage, "check": h.AdminCheckStorage, "reports": h.AdminReports, "settle report": h.AdminSettleReport, "words": h.AdminWords, "set words": h.AdminSetWords,
		"delete message": h.AdminDeleteMessage, "spend": h.AdminSpend, "setup": h.AdminSetup,
	} {
		if code := call(admin, handler); code != http.StatusForbidden {
			t.Errorf("a plain admin gets in (%s): %d", name, code)
		}
	}
}

func TestCrewAudience(t *testing.T) {
	members := []repository.CrewReader{{UserID: "old"}, {UserID: "new", VisibleFrom: 50}, {UserID: "late", VisibleFrom: 101}}
	message := models.CrewMessage{ID: 100, Reply: &models.CrewReply{ID: 20, Body: "geheim"}}
	full, noQuote, bare := crewAudience(message, members)
	if !reflect.DeepEqual([][]string{full, noQuote, bare}, [][]string{{"old"}, {"new"}, {"late"}}) {
		t.Errorf("full %v, without quote %v, bare %v", full, noQuote, bare)
	}
	if short := withoutQuote(message); short.Reply != nil || !short.ReplyGone || message.Reply == nil {
		t.Error("the quote of an older message leaks, or is lost for everybody")
	}
}

func TestCrewMayView(t *testing.T) {
	access := models.CrewAccess{VisibleFrom: 50}
	sent := func(id int64) models.CrewImage {
		return models.CrewImage{UploaderID: "anna", MessageID: sql.NullInt64{Int64: id, Valid: true}}
	}
	draft := models.CrewImage{UploaderID: "anna"}
	if !crewMayView(sent(50), access, "ben") || crewMayView(sent(49), access, "ben") {
		t.Error("an image has to follow its message")
	}
	if !crewMayView(draft, access, "anna") || crewMayView(draft, access, "ben") {
		t.Error("an image that was not sent yet belongs to the uploader")
	}
}

func TestCrewSnippet(t *testing.T) {
	long := strings.Repeat("vorher ", 60) + "Müllabfuhr" + strings.Repeat(" nachher", 60)
	got := crewSnippet(long, "müllabfuhr", 120)
	if !strings.Contains(got, "Müllabfuhr") || !strings.HasPrefix(got, "…") || !strings.HasSuffix(got, "…") || len([]rune(got)) > 122 {
		t.Errorf("%q", got)
	}
	if got := crewSnippet("kurz\nund gut", "gut", 120); got != "kurz und gut" {
		t.Errorf("%q", got)
	}
}
