package api

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/services"
)

// DWDPollenHandler serves DWD pollen data via the backend (avoids CORS issues).
type DWDPollenHandler struct {
	service *services.DWDPollenService
}

// NewDWDPollenHandler creates a new handler.
func NewDWDPollenHandler(service *services.DWDPollenService) *DWDPollenHandler {
	return &DWDPollenHandler{service: service}
}

// GetPollen returns DWD pollen forecast for given lat/lon query params.
// GET /api/dwd-pollen?lat=50.1&lon=8.7
func (h *DWDPollenHandler) GetPollen(c *gin.Context) {
	latStr := c.Query("lat")
	lonStr := c.Query("lon")
	if latStr == "" || lonStr == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "lat and lon query parameters required"})
		return
	}

	lat, ok := parseLat(latStr)
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid lat value"})
		return
	}
	lon, ok := parseLon(lonStr)
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid lon value"})
		return
	}

	result, err := h.service.GetPollenForCoords(lat, lon)
	if err != nil {
		internalError(c, err, "")
		return
	}

	if result == nil {
		// Not in Germany — return empty
		c.JSON(http.StatusOK, gin.H{"available": false, "message": "Location outside Germany"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"available": true, "data": result})
}
