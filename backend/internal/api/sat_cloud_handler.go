package api

import (
	"math"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/services"
)

// SatCloudHandler serves the satellite cloud overlay for the radar map.
type SatCloudHandler struct {
	svc *services.SatCloudService
}

// NewSatCloudHandler creates the handler.
func NewSatCloudHandler(svc *services.SatCloudService) *SatCloudHandler {
	return &SatCloudHandler{svc: svc}
}

// steeringMaxKmh caps the model wind accepted from the client.
const steeringMaxKmh = 300

// GetCloudMap GET /api/weather/clouds/map?lat=&lon=[&heading=&kmh=]
func (h *SatCloudHandler) GetCloudMap(c *gin.Context) {
	lat, lon, ok := queryLatLon(c)
	if !ok {
		return
	}

	result := h.svc.GetCloudMap(lat, lon, querySteering(c))
	c.Header("Cache-Control", "public, max-age=300")
	c.JSON(http.StatusOK, result)
}

// querySteering reads the optional model wind ?heading=&kmh= (heading = where
// it blows towards). Missing or invalid values mean none: the satellite drift alone counts.
func querySteering(c *gin.Context) *services.CloudSteering {
	heading, err := strconv.ParseFloat(c.Query("heading"), 64)
	if err != nil || !(heading >= 0 && heading <= 360) {
		return nil
	}
	kmh, err := strconv.ParseFloat(c.Query("kmh"), 64)
	if err != nil || !(kmh > 0 && kmh <= steeringMaxKmh) {
		return nil
	}
	return &services.CloudSteering{HeadingDeg: math.Mod(heading, 360), SpeedKmh: kmh}
}
