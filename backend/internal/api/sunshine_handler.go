package api

import (
	"net/http"
	"time"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/services"
)

// SunshineHandler serves the sunshine product (satellite + calibrated model mix).
type SunshineHandler struct {
	svc *services.SunshineService
	// fresh counts the places a network makes the server ask Open-Meteo for.
	// What it has in memory costs nothing and does not count.
	fresh *ipRateLimiter
}

// sunFreshPerHour is far more than the places anybody looks at in an hour.
const sunFreshPerHour = 40

// NewSunshineHandler creates the handler.
func NewSunshineHandler(svc *services.SunshineService) *SunshineHandler {
	return &SunshineHandler{svc: svc, fresh: newIPRateLimiter(sunFreshPerHour, time.Hour)}
}

// GetSunshine GET /api/weather/sunshine?lat=&lon=
func (h *SunshineHandler) GetSunshine(c *gin.Context) {
	lat, lon, ok := queryLatLon(c)
	if !ok {
		return
	}
	if !h.svc.Known(lat, lon) && !h.fresh.allow(clientNetwork(c.ClientIP()), time.Now()) {
		TurnAway(c, http.StatusTooManyRequests, "too_often", "Das war gerade sehr oft. Bitte später noch einmal.")
		return
	}
	result := h.svc.GetSunshine(lat, lon)
	if result.Available {
		c.Header("Cache-Control", "public, max-age=300")
	}
	c.JSON(http.StatusOK, result)
}
