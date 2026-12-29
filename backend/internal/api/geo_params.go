package api

import (
	"math"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
)

// parseLat parses a latitude; NaN, Inf and values outside ±90 are invalid.
func parseLat(raw string) (float64, bool) {
	return parseCoord(raw, 90)
}

// parseLon parses a longitude; NaN, Inf and values outside ±180 are invalid.
func parseLon(raw string) (float64, bool) {
	return parseCoord(raw, 180)
}

func parseCoord(raw string, limit float64) (float64, bool) {
	v, err := strconv.ParseFloat(strings.TrimSpace(raw), 64)
	if err != nil || math.IsNaN(v) || math.IsInf(v, 0) || v < -limit || v > limit {
		return 0, false
	}
	return v, true
}

// queryLatLon reads ?lat=&lon= and answers 400 "invalid lat"/"invalid lon" on bad input.
func queryLatLon(c *gin.Context) (lat, lon float64, ok bool) {
	lat, ok = parseLat(c.Query("lat"))
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid lat"})
		return 0, 0, false
	}
	lon, ok = parseLon(c.Query("lon"))
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid lon"})
		return 0, 0, false
	}
	return lat, lon, true
}

// ipRateLimitMaxClients caps the tracked IPs; a full map is reset.
const ipRateLimitMaxClients = 10000

// ipRateLimiter is a fixed-window request limit per client IP.
type ipRateLimiter struct {
	limit      int
	window     time.Duration
	maxClients int

	mu      sync.Mutex
	clients map[string]*ipRateWindow
}

type ipRateWindow struct {
	start time.Time
	count int
}

func newIPRateLimiter(limit int, window time.Duration) *ipRateLimiter {
	return &ipRateLimiter{limit: limit, window: window, maxClients: ipRateLimitMaxClients, clients: make(map[string]*ipRateWindow)}
}

// IPRateLimitPerMinute allows at most limit requests per minute and client IP, else 429.
func IPRateLimitPerMinute(limit int) gin.HandlerFunc {
	return ipRateLimit(limit, time.Minute)
}

func ipRateLimit(limit int, window time.Duration) gin.HandlerFunc {
	l := newIPRateLimiter(limit, window)
	return func(c *gin.Context) {
		if !l.allow(clientNetwork(c.ClientIP()), time.Now()) {
			c.Header("Retry-After", strconv.Itoa(int(window.Seconds())))
			TurnAway(c, http.StatusTooManyRequests, "too_often", "Das war gerade sehr oft. Bitte später noch einmal.")
			return
		}
		c.Next()
	}
}

// UserRateLimitPerMinute allows at most limit requests per minute and logged-in
// user, else 429. Goes behind AuthMiddleware, which sets user_id.
func UserRateLimitPerMinute(limit int) gin.HandlerFunc {
	return UserRateLimit(limit, time.Minute, "Das war gerade sehr oft. Bitte später noch einmal.")
}

// UserRateLimit allows at most limit requests per window and logged-in user,
// else 429 with message. One returned handler is one budget: use the same
// handler on several routes to share it. code as in refuse, where the app has a text for it.
func UserRateLimit(limit int, window time.Duration, message string, code ...string) gin.HandlerFunc {
	l := newIPRateLimiter(limit, window)
	return func(c *gin.Context) {
		if !l.allow(c.GetString("user_id"), time.Now()) {
			c.Header("Retry-After", strconv.Itoa(int(window.Seconds())))
			answer := saidBy(c, sayTo(c)(message))
			if len(code) > 0 {
				answer["code"] = code[0]
			}
			c.AbortWithStatusJSON(http.StatusTooManyRequests, answer)
			return
		}
		c.Next()
	}
}

func (l *ipRateLimiter) allow(ip string, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()

	w, ok := l.clients[ip]
	if !ok && len(l.clients) >= l.maxClients {
		for k, old := range l.clients {
			if now.Sub(old.start) >= l.window {
				delete(l.clients, k)
			}
		}
		if len(l.clients) >= l.maxClients {
			l.clients = make(map[string]*ipRateWindow)
		}
	}
	if !ok || now.Sub(w.start) >= l.window {
		l.clients[ip] = &ipRateWindow{start: now, count: 1}
		return true
	}
	if w.count >= l.limit {
		return false
	}
	w.count++
	return true
}
