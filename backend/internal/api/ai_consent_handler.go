package api

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
)

type AIConsentHandler struct {
	repo *repository.AIConsentRepository
	crew *CrewHandler
}

func NewAIConsentHandler(repo *repository.AIConsentRepository, crew *CrewHandler) *AIConsentHandler {
	return &AIConsentHandler{repo: repo, crew: crew}
}

func consentUser(c *gin.Context) (*models.User, bool) {
	value, _ := c.Get("user")
	user, ok := value.(*models.User)
	if !ok || user == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Nicht angemeldet"})
		return nil, false
	}
	return user, true
}

// List: GET /api/ai/consent
func (h *AIConsentHandler) List(c *gin.Context) {
	user, ok := consentUser(c)
	if !ok {
		return
	}
	given, err := h.repo.Of(user.ID)
	if err != nil {
		internalError(c, err, "Deine Einwilligungen lassen sich gerade nicht laden.")
		return
	}
	c.JSON(http.StatusOK, gin.H{"given": given})
}

// Give takes the version of the text somebody has read. An older app shows an
// older text, a yes to that one does not count.
// PUT /api/ai/consent/:service
func (h *AIConsentHandler) Give(c *gin.Context) {
	user, ok := consentUser(c)
	if !ok {
		return
	}
	var input struct {
		Version int `json:"version"`
	}
	service := c.Param("service")
	wanted := models.AIConsentVersion(service)
	if err := c.ShouldBindJSON(&input); err != nil || wanted == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Die Anfrage ist unvollständig"})
		return
	}
	if input.Version != wanted {
		refuse(c, http.StatusConflict, "consent_changed", "Der Text hat sich geändert. Lade die App neu und lies ihn noch einmal.")
		return
	}
	h.done(c, user, service, true, h.repo.Give(user.ID, service, input.Version))
}

// Withdraw: DELETE /api/ai/consent/:service
func (h *AIConsentHandler) Withdraw(c *gin.Context) {
	if user, ok := consentUser(c); ok {
		h.done(c, user, c.Param("service"), false, h.repo.Withdraw(user.ID, c.Param("service")))
	}
}

func (h *AIConsentHandler) done(c *gin.Context, user *models.User, service string, on bool, err error) {
	if err != nil {
		internalError(c, err, "Das ließ sich nicht speichern. Bitte noch einmal.")
		return
	}
	if service == models.AIServiceCrew {
		h.crew.consentChanged(user.ID, on)
	}
	h.List(c)
}

// consentChanged tells the devices of somebody. Answers to them that are under
// way end with a no.
func (h *CrewHandler) consentChanged(userID string, on bool) {
	if !on {
		h.engine.StopFor(userID)
	}
	h.hub.ToUsers([]string{userID}, crewEvent{Type: "sync"})
}
