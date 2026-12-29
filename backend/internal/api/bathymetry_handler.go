package api

import (
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/services"
)

// BathymetryHandler serves water depth lookups.
type BathymetryHandler struct {
	service *services.BathymetryService
}

// NewBathymetryHandler creates a new handler.
func NewBathymetryHandler(service *services.BathymetryService) *BathymetryHandler {
	return &BathymetryHandler{service: service}
}

// GetBathymetry returns depth info for lat/lon.
// GET /api/bathymetry?lat=53.5&lon=10.0
func (h *BathymetryHandler) GetBathymetry(c *gin.Context) {
	latStr := c.Query("lat")
	lonStr := c.Query("lon")
	if latStr == "" || lonStr == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "lat and lon query parameters required"})
		return
	}

	lat, err := strconv.ParseFloat(latStr, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid lat value"})
		return
	}
	lon, err := strconv.ParseFloat(lonStr, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid lon value"})
		return
	}

	result := h.service.GetDepth(c.Request.Context(), lat, lon)
	c.JSON(http.StatusOK, result)
}
