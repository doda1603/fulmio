package api

import (
	"log"
	"net/http"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/repository"
)

// AnalyticsHandler serves visitor analytics for the admin panel
type AnalyticsHandler struct {
	repo *repository.AnalyticsRepository
}

// NewAnalyticsHandler creates a new AnalyticsHandler
func NewAnalyticsHandler(repo *repository.AnalyticsRepository) *AnalyticsHandler {
	return &AnalyticsHandler{repo: repo}
}

// GetVisitorStats returns visitor stats grouped by country for a given period
// GET /api/admin/analytics/visitors?period=today|yesterday|7days
func (h *AnalyticsHandler) GetVisitorStats(c *gin.Context) {
	if !requireAdminSimple(c) {
		return
	}

	period := c.DefaultQuery("period", "today")
	stats, err := h.repo.GetVisitorStats(period)
	if err != nil {
		internalError(c, err, "failed to load visitor stats")
		return
	}

	c.JSON(http.StatusOK, stats)
}

// GetModuleUsage returns module usage stats per user and totals
// GET /api/admin/analytics/modules?period=today|yesterday|7days|30days
func (h *AnalyticsHandler) GetModuleUsage(c *gin.Context) {
	if !requireAdminSimple(c) {
		return
	}

	period := c.DefaultQuery("period", "7days")
	stats, err := h.repo.GetModuleUsageStats(period)
	if err != nil {
		log.Printf("[analytics] GetModuleUsage error: %v", err)
		internalError(c, err, "failed to load module usage")
		return
	}

	c.JSON(http.StatusOK, stats)
}
