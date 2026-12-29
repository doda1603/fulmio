package api

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/services"
)

// DWDKonrad3DHandler serves DWD KONRAD3D thunderstorm cell queries.
type DWDKonrad3DHandler struct {
	svc *services.DWDKonrad3DService
}

// NewDWDKonrad3DHandler creates the handler.
func NewDWDKonrad3DHandler(svc *services.DWDKonrad3DService) *DWDKonrad3DHandler {
	return &DWDKonrad3DHandler{svc: svc}
}

// GetCells GET /api/weather/thunderstorm-cells?lat=&lon=
func (h *DWDKonrad3DHandler) GetCells(c *gin.Context) {
	lat, lon, ok := queryLatLon(c)
	if !ok {
		return
	}

	result := h.svc.GetCellsForPoint(lat, lon)
	c.Header("Cache-Control", "public, max-age=60")
	c.JSON(http.StatusOK, result)
}
