package api

import (
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/services"
)

// WeatherWarningsHandler serves official weather warnings.
type WeatherWarningsHandler struct {
	svc        *services.WeatherWarningsService
	meteoalarm *services.MeteoalarmService
}

// NewWeatherWarningsHandler creates a handler.
func NewWeatherWarningsHandler(svc *services.WeatherWarningsService, meteoalarm *services.MeteoalarmService) *WeatherWarningsHandler {
	return &WeatherWarningsHandler{svc: svc, meteoalarm: meteoalarm}
}

// warningsNearMaxKm caps the map query to a sensible surrounding.
const warningsNearMaxKm = 500

// GetWarnings GET /api/weather/warnings?lat=&lon=  or ?all=true
// With &near=<km> it returns the warnings around the point instead of at it.
func (h *WeatherWarningsHandler) GetWarnings(c *gin.Context) {
	if c.Query("all") == "true" {
		warnings, err := h.svc.GetAllWarnings(c.Request.Context())
		if err != nil {
			upstreamError(c, err, "Warnungen gerade nicht verfügbar")
			return
		}
		c.Header("Cache-Control", "public, max-age=300")
		c.JSON(http.StatusOK, gin.H{"warnings": warnings})
		return
	}

	lat, lon, ok := queryLatLon(c)
	if !ok {
		return
	}
	var warnings []services.WeatherWarning
	var err error
	if near := c.Query("near"); near != "" {
		km, parseErr := strconv.ParseFloat(near, 64)
		if parseErr != nil || km <= 0 || km > warningsNearMaxKm {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid near"})
			return
		}
		warnings, err = h.svc.GetWarningsNear(c.Request.Context(), lat, lon, km)
	} else {
		warnings, err = h.svc.GetWarningsForPoint(c.Request.Context(), lat, lon)
	}
	if err != nil {
		upstreamError(c, err, "Warnungen gerade nicht verfügbar")
		return
	}
	// Without an account the app says which language it shows
	for i, w := range warnings {
		warnings[i] = w.In(c.DefaultQuery("lang", models.DefaultLanguage))
	}
	c.Header("Cache-Control", "public, max-age=300")
	c.JSON(http.StatusOK, gin.H{"warnings": warnings})
}

// GetAbroadWarnings GET /api/weather/warnings/abroad?lat=&lon=&country=&region=&name=&lang=
func (h *WeatherWarningsHandler) GetAbroadWarnings(c *gin.Context) {
	lat, lon, ok := queryLatLon(c)
	if !ok {
		return
	}
	warnings, err := h.meteoalarm.GetWarnings(services.AbroadPlace{
		Latitude:  lat,
		Longitude: lon,
		Country:   c.Query("country"),
		Names:     []string{c.Query("name"), c.Query("region")},
	})
	if err != nil {
		upstreamError(c, err, "Warnungen gerade nicht verfügbar")
		return
	}
	// Without an account the app says which language it shows
	for i, w := range warnings {
		warnings[i] = w.In(c.DefaultQuery("lang", models.DefaultLanguage))
	}
	c.Header("Cache-Control", "public, max-age=300")
	c.JSON(http.StatusOK, gin.H{"warnings": warnings})
}
