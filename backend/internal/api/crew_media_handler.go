package api

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/models"
)

// How good voice, camera and screen may get. Running conversations hear of it
// with the sync and change what they send at once.

func crewMediaInput(c *gin.Context) (models.CrewMedia, bool) {
	var media models.CrewMedia
	if !crewBind(c, &media) {
		return media, false
	}
	if !media.Valid() {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Unbekannte Einstellung"})
		return media, false
	}
	return media, true
}

// PUT /api/crew/servers/:id/media
func (h *CrewHandler) SetServerMedia(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	media, ok := crewMediaInput(c)
	if !ok {
		return
	}
	h.serverDone(c, h.repo.SetServerMedia(c.Param("id"), user.ID, media))
}

// PUT /api/crew/channels/:id/media
func (h *CrewHandler) SetChannelMedia(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	media, ok := crewMediaInput(c)
	if !ok {
		return
	}
	if err := h.repo.SetChannelMedia(c.Param("id"), user.ID, media); err != nil {
		crewFail(c, err)
		return
	}
	h.sync(c.Param("id"))
	c.JSON(http.StatusOK, gin.H{"ok": true})
}
