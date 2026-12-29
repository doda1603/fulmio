package middleware

import (
	"strings"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/repository"
	"fulmio/backend/internal/safe"
)

// AnalyticsMiddleware tracks unique visitors per day in the background
func AnalyticsMiddleware(repo *repository.AnalyticsRepository) gin.HandlerFunc {
	return func(c *gin.Context) {
		// Only track page-level requests, not every API call
		// We track all requests but deduplicate by IP+date in the repo
		// Same address the rate limits use (see api.ConfigureClientIP): the
		// headers alone could be set by the client.
		ip := c.ClientIP()
		if ip != "" && ip != "127.0.0.1" && ip != "::1" {
			// Cloudflare says the country itself, nobody has to be asked for it
			country := c.GetHeader("CF-IPCountry")
			safe.Go("track visit", func() { repo.TrackVisit(ip, country) })
		}
		c.Next()
	}
}

// moduleMap maps API path prefixes to human-readable module names
var moduleMap = []struct {
	prefix string
	module string
}{
	{"/api/weather", "Wetter"},
	{"/api/courses", "Kurse"},
	{"/api/shopping-list", "Einkaufsliste"},
	{"/api/shopping-lists", "Einkaufsliste"},
	{"/api/finance-plan", "Finanzplan"},
	{"/api/crew", "Crew"},
	{"/api/forex", "Forex"},
	{"/api/dwd-pollen", "Pollen"},
	{"/api/bathymetry", "Wetter"},
	{"/api/favorites", "Wetter"},
	{"/api/dashboard", "Dashboard"},
	{"/api/push", "Push"},
}

// ModuleTrackingMiddleware records API usage per authenticated user + module
func ModuleTrackingMiddleware(repo *repository.AnalyticsRepository) gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Next()

		// only track after handler ran so user context is set by auth middleware
		userID, exists := c.Get("user_id")
		if !exists {
			return
		}
		uid, ok := userID.(string)
		if !ok || uid == "" {
			return
		}

		path := c.Request.URL.Path
		for _, m := range moduleMap {
			if strings.HasPrefix(path, m.prefix) {
				module := m.module
				safe.Go("track module usage", func() { repo.TrackModuleUsage(uid, module) })
				return
			}
		}
	}
}
