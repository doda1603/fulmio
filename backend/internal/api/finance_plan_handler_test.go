package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/models"
)

// The plan routes check the module right themselves; without it they must not
// reach the repository (nil here, it would panic).
func TestFinancePlanRoutesNeedModuleAndAdmin(t *testing.T) {
	gin.SetMode(gin.TestMode)
	h := NewFinancePlanHandler(nil)

	withUser := func(user *models.User) gin.HandlerFunc {
		return func(c *gin.Context) {
			c.Set("user", user)
			c.Set("user_id", user.ID)
		}
	}
	noModule := &models.User{ID: "u1", ModulePermissions: models.ModulePermissions{Weather: true}, EnabledModules: models.DefaultModulePermissions()}
	member := &models.User{ID: "u2", ModulePermissions: models.ModulePermissions{FinancePlan: true}, EnabledModules: models.DefaultModulePermissions()}

	cases := []struct {
		name   string
		user   *models.User
		method string
		path   string
		route  string
		handle gin.HandlerFunc
		want   int
	}{
		{"get without module", noModule, http.MethodGet, "/api/finance-plan", "/api/finance-plan", h.Get, http.StatusForbidden},
		{"save without module", noModule, http.MethodPut, "/api/finance-plan", "/api/finance-plan", h.Save, http.StatusForbidden},
		{"version without module", noModule, http.MethodGet, "/api/finance-plan/version", "/api/finance-plan/version", h.Version, http.StatusForbidden},
		{"versions without module", noModule, http.MethodGet, "/api/finance-plan/versions", "/api/finance-plan/versions", h.Versions, http.StatusForbidden},
		{"version without module", noModule, http.MethodGet, "/api/finance-plan/versions/3", "/api/finance-plan/versions/:version", h.VersionData, http.StatusForbidden},
		{"bad version", member, http.MethodGet, "/api/finance-plan/versions/gestern", "/api/finance-plan/versions/:version", h.VersionData, http.StatusBadRequest},
		{"version zero", member, http.MethodGet, "/api/finance-plan/versions/0", "/api/finance-plan/versions/:version", h.VersionData, http.StatusBadRequest},
		{"reminder without module", noModule, http.MethodGet, "/api/finance-plan/reminder", "/api/finance-plan/reminder", h.Reminder, http.StatusForbidden},
		{"save reminder without module", noModule, http.MethodPut, "/api/finance-plan/reminder", "/api/finance-plan/reminder", h.SaveReminder, http.StatusForbidden},
		{"reminder without body", member, http.MethodPut, "/api/finance-plan/reminder", "/api/finance-plan/reminder", h.SaveReminder, http.StatusBadRequest},
		{"admin list as member", member, http.MethodGet, "/api/admin/finance-plans", "/api/admin/finance-plans", h.AdminList, http.StatusForbidden},
		{"admin delete as member", member, http.MethodDelete, "/api/admin/finance-plans/x", "/api/admin/finance-plans/:id", h.AdminDelete, http.StatusForbidden},
	}
	for _, tc := range cases {
		r := gin.New()
		r.Handle(tc.method, tc.route, withUser(tc.user), tc.handle)
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(tc.method, tc.path, nil))
		if w.Code != tc.want {
			t.Errorf("%s: status %d, want %d (%s)", tc.name, w.Code, tc.want, w.Body.String())
		}
	}
}

// A reminder on a day not every month has is refused before the repository.
func TestFinanceReminderRefusesBadDay(t *testing.T) {
	gin.SetMode(gin.TestMode)
	h := NewFinancePlanHandler(nil)
	member := &models.User{ID: "u2", ModulePermissions: models.ModulePermissions{FinancePlan: true}, EnabledModules: models.DefaultModulePermissions()}
	r := gin.New()
	r.PUT("/api/finance-plan/reminder", func(c *gin.Context) { c.Set("user", member) }, h.SaveReminder)
	for _, body := range []string{`{"enabled":true,"day":31,"at":"09:00"}`, `{"enabled":true,"day":1,"at":"9 Uhr"}`} {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(http.MethodPut, "/api/finance-plan/reminder", strings.NewReader(body)))
		if w.Code != http.StatusBadRequest {
			t.Errorf("%s: status %d, want 400", body, w.Code)
		}
	}
}
