package api

import (
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
	"fulmio/backend/internal/services"
)

// The OpenRouter account of a server (see models/crew_server_ai.go). Only its
// owner sees and changes it. The key goes in here and never comes out again.

// serverOwner answers for everybody who is not the owner.
func (h *CrewHandler) serverOwner(c *gin.Context) (*models.User, bool) {
	role, ok := h.serverRole(c)
	if !ok {
		return nil, false
	}
	if role != models.CrewRoleOwner {
		c.JSON(http.StatusForbidden, gin.H{"error": "Das stellt der Besitzer des Servers ein"})
		return nil, false
	}
	return crewUser(c)
}

// ServerAI says how the agents of a server are paid for. `offered` is false
// while the superadmin does not allow accounts of their own.
// GET /api/crew/servers/:id/ai
func (h *CrewHandler) ServerAI(c *gin.Context) {
	if _, ok := h.serverOwner(c); !ok {
		return
	}
	settings, err := h.repo.Settings()
	if err != nil {
		crewFail(c, err)
		return
	}
	presets, err := h.presets(c.Param("id"))
	if err != nil {
		crewFail(c, err)
		return
	}
	answer := gin.H{"offered": h.vault != nil && settings.OwnKeys, "own": nil, "presets": presets}
	own, _, err := h.repo.ServerAI(c.Param("id"))
	switch {
	case err == nil:
		answer["own"] = own
	case !errors.Is(err, repository.ErrCrewNoAccount):
		crewFail(c, err)
		return
	}
	c.JSON(http.StatusOK, answer)
}

// presets names the model behind each of them on a server right now, the
// weakest first.
func (h *CrewHandler) presets(serverID string) ([]crewPresetView, error) {
	list, err := h.repo.ModelsOn(serverID)
	if err != nil {
		return nil, err
	}
	return presetsOf(list), nil
}

func presetsOf(list []models.CrewModel) []crewPresetView {
	found := models.CrewPresetModels(list, models.CrewDay(time.Now()))
	views := []crewPresetView{}
	for _, id := range models.CrewPresets {
		if model, ok := found[id]; ok {
			views = append(views, crewPresetView{ID: id, Model: viewModel(model)})
		}
	}
	return views
}

// crewServerAIView is what everybody on a server with an account of its own may
// know: what its agents usually work with, what there is to choose from for a
// channel, and whether members may bring their agents along.
type crewServerAIView struct {
	Usual  *crewModelView  `json:"usual"`
	Models []crewModelView `json:"models"`
	Guests bool            `json:"guests"`
}

func (h *CrewHandler) serverAIViews(servers []models.CrewServer) (map[string]crewServerAIView, error) {
	views := map[string]crewServerAIView{}
	for _, server := range servers {
		if server.AIOwner == "" {
			continue
		}
		list, err := h.repo.ServerModels(server.ID)
		if err != nil {
			return nil, err
		}
		view := crewServerAIView{Models: []crewModelView{}, Guests: server.AIGuests}
		for _, m := range list {
			if m.UserChoice {
				view.Models = append(view.Models, viewModel(m))
			}
		}
		for _, preset := range presetsOf(list) {
			if preset.ID == server.AIPreset {
				view.Usual = &preset.Model
			}
		}
		views[server.ID] = view
	}
	return views, nil
}

type crewPresetView struct {
	ID    string        `json:"id"`
	Model crewModelView `json:"model"`
}

func crewKeyFail(c *gin.Context, err error) {
	switch {
	case errors.Is(err, services.ErrCrewSignIn):
		c.JSON(http.StatusBadRequest, gin.H{"error": "Diese Anmeldung bei OpenRouter ist abgelaufen oder gehört zu einem anderen Konto. Bitte noch einmal verbinden."})
	case errors.Is(err, services.ErrLLMCodeSpent):
		c.JSON(http.StatusBadRequest, gin.H{"error": "OpenRouter nimmt diesen Code nicht an. Er gilt nur zehn Minuten und nur einmal. Bitte noch einmal verbinden."})
	case errors.Is(err, services.ErrLLMKeyUnknown):
		c.JSON(http.StatusBadRequest, gin.H{"error": "OpenRouter kennt diesen Schlüssel nicht. Ist er vollständig, abgelaufen oder gelöscht?"})
	case errors.Is(err, services.ErrLLMKeyMighty):
		c.JSON(http.StatusBadRequest, gin.H{"error": "Das ist ein Verwaltungsschlüssel, damit lassen sich keine Modelle fragen. Bitte einen gewöhnlichen API-Schlüssel nehmen."})
	default:
		upstreamError(c, err, "OpenRouter ist gerade nicht erreichbar. Bitte gleich noch einmal.")
	}
}

// ConnectServerAI takes a key, tries it and keeps it sealed.
// PUT /api/crew/servers/:id/ai/key
func (h *CrewHandler) ConnectServerAI(c *gin.Context) {
	user, ok := h.serverOwner(c)
	if !ok {
		return
	}
	var input struct {
		Key string `json:"key"`
	}
	if !crewBind(c, &input) {
		return
	}
	if !h.ownKeysOffered(c) {
		return
	}
	key, ok := models.CleanCrewKey(input.Key)
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Das sieht nicht nach einem Schlüssel von OpenRouter aus. Er beginnt mit sk-or-."})
		return
	}
	about, err := h.router.AboutKey(c.Request.Context(), key)
	if err != nil {
		crewKeyFail(c, err)
		return
	}
	if h.keepKey(c, c.Param("id"), user.ID, key) {
		c.JSON(http.StatusOK, gin.H{"key": about})
	}
}

func (h *CrewHandler) ownKeysOffered(c *gin.Context) bool {
	settings, err := h.repo.Settings()
	if err != nil {
		crewFail(c, err)
		return false
	}
	if h.vault == nil || !settings.OwnKeys {
		c.JSON(http.StatusConflict, gin.H{"error": "Eigene OpenRouter-Konten sind hier gerade nicht möglich"})
		return false
	}
	return true
}

// keepKey stores a key that works. The repository checks once more that the
// server belongs to them.
func (h *CrewHandler) keepKey(c *gin.Context, serverID, userID, key string) bool {
	sealed, err := h.vault.Seal(serverID, userID, key)
	if err == nil {
		err = h.repo.ConnectServerAI(serverID, userID, sealed, models.CrewKeyTail(key))
	}
	if err != nil {
		crewFail(c, err)
		return false
	}
	// What still runs was begun with the key before
	h.engine.StopServer(serverID)
	h.syncServer(serverID)
	return true
}

// BeginSignIn is the first half of connecting with a click. The page then leads
// to OpenRouter.
// POST /api/crew/servers/:id/ai/sign-in
func (h *CrewHandler) BeginSignIn(c *gin.Context) {
	user, ok := h.serverOwner(c)
	if !ok || !h.ownKeysOffered(c) {
		return
	}
	begun, err := h.vault.Begin(c.Param("id"), user.ID, time.Now())
	if err != nil {
		crewFail(c, err)
		return
	}
	c.JSON(http.StatusOK, begun)
}

// FinishSignIn takes what OpenRouter has sent back, or the code somebody has
// typed in. Which server it is for stands in the state.
// POST /api/crew/ai/sign-in
func (h *CrewHandler) FinishSignIn(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	var input struct {
		State string `json:"state"`
		Code  string `json:"code"`
	}
	if !crewBind(c, &input) || !h.ownKeysOffered(c) {
		return
	}
	id, verifier, err := h.vault.Finish(input.State, user.ID, time.Now())
	if err != nil {
		crewKeyFail(c, err)
		return
	}
	code := strings.TrimSpace(input.Code)
	if code == "" || len(code) > 500 {
		crewKeyFail(c, services.ErrLLMCodeSpent)
		return
	}
	// Before the code is spent: it would make a key that nobody keeps
	role, err := h.repo.ServerRole(id, user.ID)
	if err == nil && role != models.CrewRoleOwner {
		err = repository.ErrCrewNotFound
	}
	if err != nil {
		crewFail(c, err)
		return
	}
	key, err := h.router.KeyFor(c.Request.Context(), code, verifier)
	if err != nil {
		crewKeyFail(c, err)
		return
	}
	if h.keepKey(c, id, user.ID, key) {
		c.JSON(http.StatusOK, gin.H{"server_id": id})
	}
}

// ServerKey asks OpenRouter how the key is doing.
// GET /api/crew/servers/:id/ai/key
func (h *CrewHandler) ServerKey(c *gin.Context) {
	if _, ok := h.serverOwner(c); !ok {
		return
	}
	own, sealed, err := h.repo.ServerAI(c.Param("id"))
	if err != nil {
		crewFail(c, err)
		return
	}
	key, err := h.vault.Open(own.ServerID, own.OwnerID, sealed)
	if err != nil {
		c.JSON(http.StatusConflict, gin.H{"error": services.CrewProblem(services.ErrCrewKeyBroken)})
		return
	}
	about, err := h.router.AboutKey(c.Request.Context(), key)
	if err != nil {
		crewKeyFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"key": about})
}

// PUT /api/crew/servers/:id/ai
func (h *CrewHandler) SaveServerLimits(c *gin.Context) {
	user, ok := h.serverOwner(c)
	if !ok {
		return
	}
	id := c.Param("id")
	own, _, err := h.repo.ServerAI(id)
	if err != nil {
		crewFail(c, err)
		return
	}
	// What is not named stays as it is
	limits := own.CrewServerLimits
	if !crewBind(c, &limits) {
		return
	}
	if !limits.Valid() {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Bitte die Zahlen prüfen: Budgets von 0 bis 100 $, Nachrichten bis 1.000"})
		return
	}
	if err := h.repo.SaveServerLimits(id, user.ID, limits); err != nil {
		crewFail(c, err)
		return
	}
	if limits.Paused {
		h.engine.StopServer(id)
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// DELETE /api/crew/servers/:id/ai
func (h *CrewHandler) DisconnectServerAI(c *gin.Context) {
	user, ok := h.serverOwner(c)
	if !ok {
		return
	}
	id := c.Param("id")
	if err := h.repo.DisconnectServerAI(id, user.ID); err != nil {
		crewFail(c, err)
		return
	}
	h.engine.AccountChecked(id)
	h.syncServer(id)
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// GET /api/crew/servers/:id/ai/spend?days=1|7|30
func (h *CrewHandler) ServerSpend(c *gin.Context) {
	user, ok := h.serverOwner(c)
	if !ok {
		return
	}
	days := min(max(int(crewNumber(c, "days")), 1), 365)
	since := models.CrewDay(time.Now().AddDate(0, 0, 1-days))
	answer := gin.H{"days": days}
	for _, by := range []string{"agent", "payer", "channel", "day"} {
		list, err := h.repo.ServerSpend(c.Param("id"), user.ID, by, since)
		if err != nil {
			crewFail(c, err)
			return
		}
		answer[by] = list
	}
	c.JSON(http.StatusOK, answer)
}

// AllowOwnKey is the consent of a private channel, see KeyMayRead.
// PUT /api/crew/channels/:id/own-key
func (h *CrewHandler) AllowOwnKey(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	var input struct {
		Allow bool `json:"allow"`
	}
	if !crewBind(c, &input) {
		return
	}
	id := c.Param("id")
	if err := h.repo.AllowOwnKey(id, user.ID, input.Allow); err != nil {
		crewFail(c, err)
		return
	}
	if !input.Allow {
		h.engine.Stop(id, "")
	}
	h.sync(id)
	c.JSON(http.StatusOK, gin.H{"ok": true})
}
