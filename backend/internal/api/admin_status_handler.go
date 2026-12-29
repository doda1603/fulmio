package api

import (
	"math"
	"net/http"
	"runtime"
	"runtime/debug"
	"time"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
	"fulmio/backend/internal/services"
)

type AdminStatusHandler struct {
	userRepo   *repository.UserRepository
	weatherSvc *services.WeatherService
	startedAt  time.Time
}

// POST /api/admin/status/weather/refresh-now
func (h *AdminStatusHandler) RefreshWeatherNow(c *gin.Context) {
	if !requireAdminForStatus(c) {
		return
	}
	if h.weatherSvc == nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "weather service unavailable"})
		return
	}
	// Weather cache is in-memory and auto-refreshes on request - nothing to manually refresh
	entries, oldestAge := h.weatherSvc.GetCacheStats()
	c.JSON(http.StatusOK, gin.H{
		"ok":                           true,
		"message":                      "Weather uses in-memory cache with auto-refresh",
		"weather_cache_entries":        entries,
		"weather_cache_oldest_seconds": int(oldestAge.Seconds()),
	})
}

// POST /api/admin/status/weather/clear-cache
func (h *AdminStatusHandler) ClearWeatherCache(c *gin.Context) {
	if !requireAdminForStatus(c) {
		return
	}
	if h.weatherSvc == nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "weather service unavailable"})
		return
	}
	h.weatherSvc.ClearCache()
	c.JSON(http.StatusOK, gin.H{"ok": true, "message": "Weather cache cleared"})
}

func NewAdminStatusHandler(userRepo *repository.UserRepository, weatherSvc *services.WeatherService) *AdminStatusHandler {
	return &AdminStatusHandler{userRepo: userRepo, weatherSvc: weatherSvc, startedAt: time.Now()}
}

func requireAdminForStatus(c *gin.Context) bool {
	u, ok := c.Get("user")
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "not authenticated"})
		return false
	}
	user, ok := u.(*models.User)
	if !ok || user == nil || !user.IsAdmin {
		c.JSON(http.StatusForbidden, gin.H{"error": "admin required"})
		return false
	}
	return true
}

// GET /api/admin/status
func (h *AdminStatusHandler) Status(c *gin.Context) {
	if !requireAdminForStatus(c) {
		return
	}
	pingStart := time.Now()
	if err := h.userRepo.Ping(); err != nil {
		c.JSON(http.StatusOK, gin.H{
			"database": "error",
			"details":  err.Error(),
			"runtime":  runtimeStats(h.startedAt),
		})
		return
	}
	resp := gin.H{
		"database":         "ok",
		"database_ping_ms": time.Since(pingStart).Milliseconds(),
		"runtime":          runtimeStats(h.startedAt),
	}
	// Weather cache stats
	if h.weatherSvc != nil {
		entries, oldestAge := h.weatherSvc.GetCacheStats()
		resp["weather_cache_entries"] = entries
		resp["weather_cache_ttl_minutes"] = 10
		resp["weather_cache_oldest_seconds"] = int(oldestAge.Seconds())
	}
	// User stats
	if h.userRepo != nil {
		if count, err := h.userRepo.GetUserCount(); err == nil {
			resp["user_count"] = count
		}
	}
	c.JSON(http.StatusOK, resp)
}

const bytesPerMB = 1024 * 1024

func toMB(bytes uint64) float64 {
	return math.Round(float64(bytes)/bytesPerMB*10) / 10
}

// runtimeStats describes this process. The server has little RAM, so the heap
// against the Go memory limit is the number worth watching.
func runtimeStats(startedAt time.Time) gin.H {
	var mem runtime.MemStats
	runtime.ReadMemStats(&mem)
	stats := gin.H{
		"heap_mb":        toMB(mem.HeapAlloc),
		"sys_mb":         toMB(mem.Sys),
		"goroutines":     runtime.NumGoroutine(),
		"uptime_seconds": int(time.Since(startedAt).Seconds()),
		"go_version":     runtime.Version(),
	}
	// A negative value only reads the limit; without a limit it is MaxInt64
	if limit := debug.SetMemoryLimit(-1); limit != math.MaxInt64 {
		stats["memory_limit_mb"] = toMB(uint64(limit))
	}
	return stats
}
