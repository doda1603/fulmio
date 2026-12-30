package api

import (
	"database/sql"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/i18n"
	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
)

// FinancePlanHandler serves the Finanzplan. The plan arrives encrypted and
// leaves encrypted; the handler decides who may fetch and replace it.
type FinancePlanHandler struct {
	repo *repository.FinancePlanRepository
	now  func() time.Time
}

func NewFinancePlanHandler(repo *repository.FinancePlanRepository) *FinancePlanHandler {
	return &FinancePlanHandler{repo: repo, now: time.Now}
}

// requireUser also checks the module right: the plan is personal finance,
// so the route does not rely on the frontend guard alone.
func (h *FinancePlanHandler) requireUser(c *gin.Context) (*models.User, bool) {
	u, ok := c.Get("user")
	if !ok {
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return nil, false
	}
	user, ok := u.(*models.User)
	if !ok || user == nil {
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return nil, false
	}
	if !user.EffectiveModules().FinancePlan {
		fail(c, http.StatusForbidden, "Der Finanzplan ist für dieses Konto nicht freigeschaltet")
		return nil, false
	}
	return user, true
}

// failed answers when the server itself is the reason. The page puts what it was doing in front of the sentence.
func (h *FinancePlanHandler) failed(c *gin.Context, err error) {
	internalError(c, err, "Der Server hat gerade ein Problem.")
}

// GET /api/finance-plan → {plan} with the envelope, plan is null before the first save.
func (h *FinancePlanHandler) Get(c *gin.Context) {
	user, ok := h.requireUser(c)
	if !ok {
		return
	}
	plan, err := h.repo.ForUser(user.ID, h.now())
	if err != nil {
		h.failed(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"plan": plan, "user_id": user.ID})
}

// GET /api/finance-plan/version → {id, version}, polled to notice the other member's changes.
func (h *FinancePlanHandler) Version(c *gin.Context) {
	user, ok := h.requireUser(c)
	if !ok {
		return
	}
	id, version, err := h.repo.VersionForUser(user.ID)
	if err != nil {
		h.failed(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"id": id, "version": version})
}

// PUT /api/finance-plan {data, base_version, plan_id?, checkpoint?} → {id, version}; 409 {id, version} if
// someone was faster; 409 {plan_changed: true, id} if the user belongs to another plan (id) or none ("") by now.
func (h *FinancePlanHandler) Save(c *gin.Context) {
	user, ok := h.requireUser(c)
	if !ok {
		return
	}
	var req models.SaveFinancePlanRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	if req.Key != nil && !req.Key.Valid() {
		incomplete(c)
		return
	}
	id, version, err := h.repo.Save(user.ID, strings.TrimSpace(req.PlanID), req.Data, req.BaseVersion, req.Checkpoint, req.Key, h.now())
	switch {
	case errors.Is(err, repository.ErrKeysMoved):
		fail(c, http.StatusForbidden, "Dein Fulmio-Passwort hat sich geändert. Lade die Seite neu.")
	case err == nil:
		c.JSON(http.StatusOK, gin.H{"id": id, "version": version})
	case errors.Is(err, models.ErrFinancePlanMoved):
		c.JSON(http.StatusConflict, gin.H{"error": sayTo(c)("Du gehörst inzwischen zu einem anderen Finanzplan"), "plan_changed": true, "id": id})
	case errors.Is(err, models.ErrFinancePlanConflict):
		c.JSON(http.StatusConflict, gin.H{"error": sayTo(c)("Der Plan wurde inzwischen woanders gespeichert"), "id": id, "version": version})
	case errors.Is(err, models.ErrFinancePlanBadData):
		fail(c, http.StatusBadRequest, "Der Plan muss verschlüsselt gespeichert werden")
	case errors.Is(err, sql.ErrNoRows):
		fail(c, http.StatusNotFound, "Dein Finanzplan wurde nicht gefunden. Lade die Seite neu.")
	default:
		h.failed(c, err)
	}
}

// GET /api/finance-plan/key → {plan_id, key}: the wrapped data key alone, for a new account key.
func (h *FinancePlanHandler) Key(c *gin.Context) {
	user, ok := h.requireUser(c)
	if !ok {
		return
	}
	id, key, err := h.repo.Key(user.ID)
	if err != nil {
		h.failed(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"plan_id": id, "key": key})
}

// keyDone answers for a change of the keys.
func (h *FinancePlanHandler) keyDone(c *gin.Context, err error) {
	switch {
	case err == nil:
		c.JSON(http.StatusOK, gin.H{"ok": true})
	case errors.Is(err, models.ErrFinancePlanMoved):
		fail(c, http.StatusConflict, "Du gehörst inzwischen zu einem anderen Finanzplan")
	case errors.Is(err, repository.ErrKeysMoved):
		fail(c, http.StatusForbidden, "Dein Fulmio-Passwort hat sich geändert. Lade die Seite neu.")
	default:
		h.failed(c, err)
	}
}

// PUT /api/finance-plan/key {plan_id, key}: from now on the Fulmio password of this member opens the plan.
func (h *FinancePlanHandler) PutKey(c *gin.Context) {
	user, ok := h.requireUser(c)
	if !ok {
		return
	}
	var req struct {
		PlanID string                    `json:"plan_id" binding:"required"`
		Key    *models.FinanceKeyRequest `json:"key" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil || !req.Key.Valid() {
		incomplete(c)
		return
	}
	h.keyDone(c, h.repo.PutKey(user.ID, req.PlanID, req.Key))
}

// PUT /api/finance-plan/pass {plan_id, key_id, proof, pass}: a code for the member who comes in next.
func (h *FinancePlanHandler) PutPass(c *gin.Context) {
	user, ok := h.requireUser(c)
	if !ok {
		return
	}
	var req struct {
		PlanID string              `json:"plan_id" binding:"required"`
		KeyID  string              `json:"key_id" binding:"required"`
		Proof  string              `json:"proof" binding:"required"`
		Pass   *models.FinancePass `json:"pass" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil || !req.Pass.Valid() {
		incomplete(c)
		return
	}
	h.keyDone(c, h.repo.PutPass(user.ID, req.PlanID, req.KeyID, req.Proof, req.Pass, h.now()))
}

// GET /api/finance-plan/versions → {versions: [{version, saved_at, saved_by, saved_by_name, replaced_at, bytes}]}
func (h *FinancePlanHandler) Versions(c *gin.Context) {
	user, ok := h.requireUser(c)
	if !ok {
		return
	}
	versions, err := h.repo.Versions(user.ID)
	if err != nil {
		h.failed(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"versions": versions})
}

// GET /api/finance-plan/versions/:version → {version, data}
func (h *FinancePlanHandler) VersionData(c *gin.Context) {
	user, ok := h.requireUser(c)
	if !ok {
		return
	}
	version, err := strconv.Atoi(c.Param("version"))
	if err != nil || version < 1 {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	data, err := h.repo.VersionData(user.ID, version)
	if errors.Is(err, sql.ErrNoRows) {
		fail(c, http.StatusNotFound, "Diesen früheren Stand gibt es nicht mehr")
		return
	}
	if err != nil {
		h.failed(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"version": version, "data": data})
}

// GET /api/finance-plan/reminder → {enabled, day, at}: the monthly push to close the month.
func (h *FinancePlanHandler) Reminder(c *gin.Context) {
	user, ok := h.requireUser(c)
	if !ok {
		return
	}
	rem, err := h.repo.Reminder(user.ID)
	if err != nil {
		internalError(c, err, "")
		return
	}
	c.JSON(http.StatusOK, rem)
}

// PUT /api/finance-plan/reminder {enabled, day, at} → the stored reminder.
func (h *FinancePlanHandler) SaveReminder(c *gin.Context) {
	user, ok := h.requireUser(c)
	if !ok {
		return
	}
	var req models.FinanceReminder
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	req.UserID = user.ID
	req.At = strings.TrimSpace(req.At)
	if err := req.Validate(); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	if err := h.repo.SaveReminder(req); err != nil {
		internalError(c, err, "")
		return
	}
	c.JSON(http.StatusOK, req)
}

// --- admin ----------------------------------------------------------------
// Admins decide who shares a plan. These endpoints never return the plan itself.

// financeFail answers for a change that did not work. Without failed it says that it could not be saved.
func financeFail(c *gin.Context, err error, notFound, failed string) {
	switch {
	case errors.Is(err, sql.ErrNoRows):
		fail(c, http.StatusNotFound, notFound)
	case errors.Is(err, models.ErrFinancePlanTaken):
		fail(c, http.StatusConflict, "Diese Person hat schon einen eigenen Finanzplan. Nimm sie dort zuerst heraus.")
	default:
		internalError(c, err, failed)
	}
}

// GET /api/admin/finance-plans
func (h *FinancePlanHandler) AdminList(c *gin.Context) {
	if !requireAdminSimple(c) {
		return
	}
	plans, err := h.repo.ListAll()
	if err != nil {
		internalError(c, err, "")
		return
	}
	c.JSON(http.StatusOK, gin.H{"plans": plans})
}

// POST /api/admin/finance-plans {name, icon, member_ids}
func (h *FinancePlanHandler) AdminCreate(c *gin.Context) {
	if !requireAdminSimple(c) {
		return
	}
	admin := c.MustGet("user").(*models.User)
	var req models.CreateFinancePlanRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	if req.Name = clip(req.Name, 100); req.Name == "" {
		fail(c, http.StatusBadRequest, "Der Plan braucht einen Namen")
		return
	}
	req.Icon = clip(req.Icon, 16)
	plan, err := h.repo.Create(admin.ID, &req)
	if err != nil {
		financeFail(c, err, "Benutzer nicht gefunden", "")
		return
	}
	c.JSON(http.StatusCreated, plan)
}

// PUT /api/admin/finance-plans/:id {name?, icon?}
func (h *FinancePlanHandler) AdminUpdate(c *gin.Context) {
	if !requireAdminSimple(c) {
		return
	}
	var req models.UpdateFinancePlanRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	if req.Name != nil {
		name := clip(*req.Name, 100)
		if name == "" {
			fail(c, http.StatusBadRequest, "Der Plan braucht einen Namen")
			return
		}
		req.Name = &name
	}
	if req.Icon != nil {
		icon := clip(*req.Icon, 16)
		req.Icon = &icon
	}
	plan, err := h.repo.Update(c.Param("id"), &req)
	if err != nil {
		financeFail(c, err, "Finanzplan nicht gefunden", "")
		return
	}
	c.JSON(http.StatusOK, plan)
}

// DELETE /api/admin/finance-plans/:id – removes the plan with its data and backups.
func (h *FinancePlanHandler) AdminDelete(c *gin.Context) {
	if !requireAdminSimple(c) {
		return
	}
	if err := h.repo.Delete(c.Param("id")); err != nil {
		financeFail(c, err, "Finanzplan nicht gefunden", i18n.Mark("Der Plan ließ sich nicht löschen"))
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// POST /api/admin/finance-plans/:id/members {user_id}
func (h *FinancePlanHandler) AdminAddMember(c *gin.Context) {
	if !requireAdminSimple(c) {
		return
	}
	var req models.AddFinancePlanMemberRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	plan, err := h.repo.AddMember(c.Param("id"), strings.TrimSpace(req.UserID))
	if err != nil {
		financeFail(c, err, "Finanzplan oder Benutzer nicht gefunden", "")
		return
	}
	c.JSON(http.StatusOK, plan)
}

// DELETE /api/admin/finance-plans/:id/members/:userId
func (h *FinancePlanHandler) AdminRemoveMember(c *gin.Context) {
	if !requireAdminSimple(c) {
		return
	}
	if err := h.repo.RemoveMember(c.Param("id"), c.Param("userId")); err != nil {
		financeFail(c, err, "Mitglied nicht gefunden", "")
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}
