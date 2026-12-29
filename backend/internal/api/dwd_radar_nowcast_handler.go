package api

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/services"
)

// DWDRadarNowcastHandler serves DWD RV point nowcasts.
type DWDRadarNowcastHandler struct {
	svc      *services.DWDRadarNowcastService
	hymecSvc *services.DWDHymecNGService
}

// NewDWDRadarNowcastHandler creates the handler. hymecSvc may be nil; without
// it the response carries no precipType.
func NewDWDRadarNowcastHandler(svc *services.DWDRadarNowcastService, hymecSvc *services.DWDHymecNGService) *DWDRadarNowcastHandler {
	return &DWDRadarNowcastHandler{svc: svc, hymecSvc: hymecSvc}
}

// GetNowcast GET /api/weather/nowcast?lat=&lon=
func (h *DWDRadarNowcastHandler) GetNowcast(c *gin.Context) {
	lat, lon, ok := queryLatLon(c)
	if !ok {
		return
	}

	result := h.svc.GetNowcast(lat, lon)
	if h.hymecSvc != nil && services.NowcastCovers(lat, lon) {
		if pt, ok := h.hymecSvc.GetPrecipType(lat, lon); ok {
			result.PrecipType = pt
		}
	}
	c.Header("Cache-Control", "public, max-age=60")
	c.JSON(http.StatusOK, result)
}

// GetNowcastMap GET /api/weather/nowcast/map?lat=&lon=
func (h *DWDRadarNowcastHandler) GetNowcastMap(c *gin.Context) {
	lat, lon, ok := queryLatLon(c)
	if !ok {
		return
	}

	result := h.svc.GetNowcastMap(lat, lon)
	c.Header("Cache-Control", "public, max-age=60")
	c.JSON(http.StatusOK, result)
}
