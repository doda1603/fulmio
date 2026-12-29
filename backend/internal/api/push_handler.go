package api

import (
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"net/http"
	"os"
	"time"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
	"fulmio/backend/internal/services"
)

type PushHandler struct {
	pushRepo *repository.PushRepository
	notifier *services.PushNotifier
}

func NewPushHandler(pushRepo *repository.PushRepository, notifier *services.PushNotifier) *PushHandler {
	return &PushHandler{pushRepo: pushRepo, notifier: notifier}
}

// GetPublicKey returns the VAPID public key for the client
func (h *PushHandler) GetPublicKey(c *gin.Context) {
	publicKey := os.Getenv("VAPID_PUBLIC_KEY")
	if publicKey == "" {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "VAPID public key not configured"})
		return
	}
	c.JSON(http.StatusOK, models.PublicKeyResponse{PublicKey: publicKey})
}

// Subscribe registers or updates a subscription for the current user
func (h *PushHandler) Subscribe(c *gin.Context) {
	userIDVal, exists := c.Get("user_id")
	if !exists {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Unauthorized"})
		return
	}
	userID := userIDVal.(string)

	var req models.SubscribeRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid payload"})
		return
	}
	if !req.Fits() {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid payload"})
		return
	}
	if !models.IsAllowedPushEndpoint(req.Endpoint) {
		refuse(c, http.StatusBadRequest, "push_service_unknown", "Unbekannter Push-Dienst")
		return
	}

	var expPtr *time.Time
	if req.Expiration != nil && *req.Expiration > 0 {
		t := time.UnixMilli(*req.Expiration)
		expPtr = &t
	}
	enabled := true
	if req.Enabled != nil {
		enabled = *req.Enabled
	}

	sub := &models.PushSubscription{
		UserID:     userID,
		Endpoint:   req.Endpoint,
		P256DH:     req.P256DH,
		Auth:       req.Auth,
		Expiration: expPtr,
		UserAgent:  req.UserAgent,
		TimeZone:   req.TimeZone,
		Enabled:    enabled,
	}
	if err := h.pushRepo.Upsert(sub); err != nil {
		internalError(c, err, "")
		return
	}
	c.JSON(http.StatusOK, gin.H{"status": "subscribed"})
}

// Unsubscribe removes a subscription for the current user by endpoint
func (h *PushHandler) Unsubscribe(c *gin.Context) {
	userIDVal, exists := c.Get("user_id")
	if !exists {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Unauthorized"})
		return
	}
	userID := userIDVal.(string)

	var payload struct {
		Endpoint string `json:"endpoint" binding:"required"`
	}
	if err := c.ShouldBindJSON(&payload); err != nil || payload.Endpoint == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Endpoint required"})
		return
	}
	if err := h.pushRepo.DeleteByEndpoint(userID, payload.Endpoint); err != nil {
		// Return 404 only if subscription does not exist; otherwise 500
		if err == sql.ErrNoRows {
			c.JSON(http.StatusNotFound, gin.H{"error": "Subscription not found"})
			return
		}
		internalError(c, err, "")
		return
	}
	c.JSON(http.StatusOK, gin.H{"status": "unsubscribed"})
}

// SwitchOffDevice silences another device of the current user
func (h *PushHandler) SwitchOffDevice(c *gin.Context) {
	if err := h.pushRepo.SwitchOff(c.GetString("user_id"), c.Param("id")); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			refuse(c, http.StatusNotFound, "device_gone", "Dieses Gerät ist nicht mehr angemeldet")
			return
		}
		internalError(c, err, "")
		return
	}
	c.JSON(http.StatusOK, gin.H{"status": "off"})
}

// TestDevice sends a message to the device that asks
func (h *PushHandler) TestDevice(c *gin.Context) {
	var req struct {
		Endpoint string `json:"endpoint" binding:"required"`
		Mark     string `json:"mark" binding:"required,max=64"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Ungültige Anfrage"})
		return
	}
	result, err := h.notifier.SendDeviceTest(c.GetString("user_id"), req.Endpoint, req.Mark)
	if err != nil {
		internalError(c, err, "")
		return
	}
	c.JSON(http.StatusOK, result)
}

// PutQuietHours changes the hours in which nothing rings
func (h *PushHandler) PutQuietHours(c *gin.Context) {
	var quiet models.QuietHours
	if err := c.ShouldBindJSON(&quiet); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Ungültige Anfrage"})
		return
	}
	if err := quiet.Validate(); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if err := h.pushRepo.SaveQuietHours(c.GetString("user_id"), quiet.Enabled, quiet.Start, quiet.End); err != nil {
		internalError(c, err, "")
		return
	}
	c.JSON(http.StatusOK, quiet)
}

// Status returns current subscriptions for the user
func (h *PushHandler) Status(c *gin.Context) {
	userIDVal, exists := c.Get("user_id")
	if !exists {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Unauthorized"})
		return
	}
	userID := userIDVal.(string)
	subs, err := h.pushRepo.GetByUser(userID)
	if err != nil {
		internalError(c, err, "")
		return
	}
	c.JSON(http.StatusOK, gin.H{"count": len(subs), "subscriptions": subs})
}

// GetPreferences returns the notification settings of the current user
func (h *PushHandler) GetPreferences(c *gin.Context) {
	userIDVal, exists := c.Get("user_id")
	if !exists {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Unauthorized"})
		return
	}
	prefs, err := h.pushRepo.GetPreferences(userIDVal.(string))
	if err != nil {
		internalError(c, err, "")
		return
	}
	c.JSON(http.StatusOK, prefs)
}

// PutPreferences changes the notification settings of the current user. What
// the body does not name stays: the quiet hours have a place of their own.
func (h *PushHandler) PutPreferences(c *gin.Context) {
	userIDVal, exists := c.Get("user_id")
	if !exists {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Unauthorized"})
		return
	}
	prefs, err := h.pushRepo.GetPreferences(userIDVal.(string))
	if err != nil {
		internalError(c, err, "")
		return
	}
	if err := c.ShouldBindJSON(&prefs); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid payload"})
		return
	}
	if err := prefs.Validate(); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	prefs.UserID = userIDVal.(string)
	if err := h.pushRepo.SavePreferences(&prefs); err != nil {
		internalError(c, err, "")
		return
	}
	prefs.Stored = true
	c.JSON(http.StatusOK, prefs)
}

// GetWidgetToken reports whether the current user has a widget access
func (h *PushHandler) GetWidgetToken(c *gin.Context) {
	userIDVal, exists := c.Get("user_id")
	if !exists {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Unauthorized"})
		return
	}
	has, err := h.pushRepo.HasWidgetToken(userIDVal.(string))
	if err != nil {
		internalError(c, err, "")
		return
	}
	c.JSON(http.StatusOK, gin.H{"exists": has})
}

// CreateWidgetToken replaces the user's widget access and returns the token once
func (h *PushHandler) CreateWidgetToken(c *gin.Context) {
	userIDVal, exists := c.Get("user_id")
	if !exists {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Unauthorized"})
		return
	}
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Could not create token"})
		return
	}
	token := hex.EncodeToString(raw)
	if err := h.pushRepo.SaveWidgetToken(userIDVal.(string), hashWidgetToken(token)); err != nil {
		internalError(c, err, "")
		return
	}
	c.JSON(http.StatusOK, gin.H{"token": token})
}

// DeleteWidgetToken removes the user's widget access
func (h *PushHandler) DeleteWidgetToken(c *gin.Context) {
	userIDVal, exists := c.Get("user_id")
	if !exists {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Unauthorized"})
		return
	}
	if err := h.pushRepo.DeleteWidgetToken(userIDVal.(string)); err != nil {
		internalError(c, err, "")
		return
	}
	c.JSON(http.StatusOK, gin.H{"status": "deleted"})
}

func hashWidgetToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// SendNow triggers an immediate push with today's weather for the current user
func (h *PushHandler) SendNow(c *gin.Context) {
	userIDVal, exists := c.Get("user_id")
	if !exists {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Unauthorized"})
		return
	}
	userID := userIDVal.(string)
	if h.notifier == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Notifier not configured"})
		return
	}
	if err := h.notifier.SendNow(userID); err != nil {
		internalError(c, err, "")
		return
	}
	c.JSON(http.StatusOK, gin.H{"status": "sent"})
}
