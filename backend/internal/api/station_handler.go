package api

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/services"
)

// StationHandler serves station measurements and the model check against them.
type StationHandler struct {
	stations     *services.StationService
	calibrations *services.CalibrationService
}

// NewStationHandler creates the handler.
func NewStationHandler(stations *services.StationService, calibrations *services.CalibrationService) *StationHandler {
	return &StationHandler{stations: stations, calibrations: calibrations}
}

// GetStation GET /api/weather/station?lat=&lon=
func (h *StationHandler) GetStation(c *gin.Context) {
	lat, lon, ok := queryLatLon(c)
	if !ok {
		return
	}
	result := h.stations.GetCurrent(lat, lon)
	if result.Available {
		c.Header("Cache-Control", "public, max-age=300")
	}
	c.JSON(http.StatusOK, result)
}

// GetCalibration GET /api/weather/calibration?lat=&lon=
func (h *StationHandler) GetCalibration(c *gin.Context) {
	lat, lon, ok := queryLatLon(c)
	if !ok {
		return
	}
	result := h.calibrations.Get(lat, lon)
	if result.Available {
		c.Header("Cache-Control", "public, max-age=3600")
	}
	c.JSON(http.StatusOK, result)
}
