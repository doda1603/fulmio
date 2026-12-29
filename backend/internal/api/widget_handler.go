package api

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/repository"
	"fulmio/backend/internal/services"
)

// WidgetHandler serves the homescreen widget.
type WidgetHandler struct {
	pushRepo *repository.PushRepository
	svc      *services.WidgetService
}

// NewWidgetHandler creates the handler.
func NewWidgetHandler(pushRepo *repository.PushRepository, svc *services.WidgetService) *WidgetHandler {
	return &WidgetHandler{pushRepo: pushRepo, svc: svc}
}

// tokenUser resolves the X-Widget-Token header, or answers and returns "".
func (h *WidgetHandler) tokenUser(c *gin.Context) string {
	token := c.GetHeader("X-Widget-Token")
	if token == "" {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Unauthorized"})
		return ""
	}
	userID, err := h.pushRepo.GetWidgetTokenUser(hashWidgetToken(token))
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Could not check token"})
		return ""
	}
	if userID == "" {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Unauthorized"})
	}
	return userID
}

// Get GET /api/widget with the X-Widget-Token header
func (h *WidgetHandler) Get(c *gin.Context) {
	userID := h.tokenUser(c)
	if userID == "" {
		return
	}
	data, err := h.svc.ForUser(userID)
	if err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": "Weather not available"})
		return
	}
	c.JSON(http.StatusOK, data)
}
