package middleware

import (
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/api"
	"fulmio/backend/internal/repository"
	"fulmio/backend/internal/safe"
)

// activityTracker throttles last_activity updates to max 1 per minute per user
type activityTracker struct {
	mu       sync.RWMutex
	lastSeen map[string]time.Time
}

var tracker = &activityTracker{
	lastSeen: make(map[string]time.Time),
}

func (t *activityTracker) shouldUpdate(userID string) bool {
	t.mu.RLock()
	last, ok := t.lastSeen[userID]
	t.mu.RUnlock()

	if !ok || time.Since(last) > time.Minute {
		t.mu.Lock()
		t.lastSeen[userID] = time.Now()
		t.mu.Unlock()
		return true
	}
	return false
}

// AuthMiddleware creates a middleware for JWT authentication
func AuthMiddleware(authHandler *api.AuthHandler, userRepo *repository.UserRepository) gin.HandlerFunc {
	return func(c *gin.Context) {
		// Get the Authorization header
		authHeader := c.GetHeader("Authorization")
		if authHeader == "" {
			c.JSON(http.StatusUnauthorized, gin.H{
				"error": "Authorization header required",
			})
			c.Abort()
			return
		}

		// Check if it starts with "Bearer "
		if !strings.HasPrefix(authHeader, "Bearer ") {
			c.JSON(http.StatusUnauthorized, gin.H{
				"error": "Invalid authorization header format",
			})
			c.Abort()
			return
		}

		// Extract the token
		tokenString := strings.TrimPrefix(authHeader, "Bearer ")

		// Validate the token
		claims, err := authHandler.ValidateToken(tokenString)
		if err != nil {
			c.JSON(http.StatusUnauthorized, gin.H{
				"error": "Invalid or expired token",
			})
			c.Abort()
			return
		}

		// Get the user from database to ensure they still exist
		user, err := userRepo.GetUserByID(claims.UserID)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{
				"error": "Database error",
			})
			c.Abort()
			return
		}

		if user == nil {
			c.JSON(http.StatusUnauthorized, gin.H{
				"error": "User not found",
			})
			c.Abort()
			return
		}

		// Check token_version to enforce revocation
		if claims.TokenVersion != user.TokenVersion {
			c.JSON(http.StatusUnauthorized, gin.H{
				"error": "Token revoked",
			})
			c.Abort()
			return
		}

		// Set user in context for use in handlers
		c.Set("user", user)
		c.Set("user_id", user.ID)

		// Update last_activity (throttled to max 1x per minute)
		if tracker.shouldUpdate(user.ID) {
			safe.Go("update last activity", func() { userRepo.UpdateLastActivity(user.ID) })
		}

		// Continue to the next handler
		c.Next()
	}
}

// OptionalAuthMiddleware creates a middleware that sets user context if token is provided but doesn't require it
func OptionalAuthMiddleware(authHandler *api.AuthHandler, userRepo *repository.UserRepository) gin.HandlerFunc {
	return func(c *gin.Context) {
		// Get the Authorization header
		authHeader := c.GetHeader("Authorization")
		if authHeader == "" {
			// No auth header, continue without setting user context
			c.Next()
			return
		}

		// Check if it starts with "Bearer "
		if !strings.HasPrefix(authHeader, "Bearer ") {
			// Invalid format, continue without setting user context
			c.Next()
			return
		}

		// Extract the token
		tokenString := strings.TrimPrefix(authHeader, "Bearer ")

		// Validate the token
		claims, err := authHandler.ValidateToken(tokenString)
		if err != nil {
			// Invalid token, continue without setting user context
			c.Next()
			return
		}

		// Get the user from database
		user, err := userRepo.GetUserByID(claims.UserID)
		if err != nil || user == nil {
			// User not found, continue without setting user context
			c.Next()
			return
		}

		// Check token_version; if mismatched, do not set user context
		if claims.TokenVersion != user.TokenVersion {
			c.Next()
			return
		}

		// Set user in context
		c.Set("user", user)
		c.Set("user_id", user.ID)

		// Update last_activity (throttled to max 1x per minute)
		if tracker.shouldUpdate(user.ID) {
			safe.Go("update last activity", func() { userRepo.UpdateLastActivity(user.ID) })
		}

		// Continue to the next handler
		c.Next()
	}
}
