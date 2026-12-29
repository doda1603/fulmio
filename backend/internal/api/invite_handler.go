package api

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"log"
	"net/http"
	"strings"
	"time"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
	"github.com/gin-gonic/gin"
)

const (
	inviteInvalidMessage = "Einladungslink ist ungültig oder abgelaufen"

	rateWindowInvite = 15 * time.Minute
	rateMaxInvite    = 30 // max invite lookups per IP per window
)

var inviteRateStore = newRateStore()

type InviteHandler struct {
	inviteRepo *repository.InviteRepository
}

func NewInviteHandler(inviteRepo *repository.InviteRepository) *InviteHandler {
	return &InviteHandler{inviteRepo: inviteRepo}
}

// SetInviteRepository enables invite-based registration in Register()
func (h *AuthHandler) SetInviteRepository(inviteRepo *repository.InviteRepository) {
	h.inviteRepo = inviteRepo
}

// generateInviteToken returns 32 random bytes as base64url without padding
func generateInviteToken() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

// hashInviteToken returns the SHA-256 hex hash stored in the database
func hashInviteToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// POST /api/admin/invites
func (h *InviteHandler) CreateInvite(c *gin.Context) {
	if !requireAdminSimple(c) {
		return
	}
	var body struct {
		Label             string                   `json:"label"`
		ModulePermissions models.ModulePermissions `json:"module_permissions"`
		MaxUses           *int                     `json:"max_uses"`
		ExpiresInDays     *int                     `json:"expires_in_days"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Ungültiges Anfrageformat"})
		return
	}

	label := strings.TrimSpace(body.Label)
	if len([]rune(label)) > 100 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Bezeichnung darf höchstens 100 Zeichen lang sein"})
		return
	}

	perms := body.ModulePermissions
	if len(perms.ModuleKeys()) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Mindestens ein Modul auswählen"})
		return
	}

	maxUses := 1
	if body.MaxUses != nil {
		maxUses = *body.MaxUses
	}
	if maxUses < 1 || maxUses > 100 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Maximale Nutzungen muss zwischen 1 und 100 liegen"})
		return
	}

	expiresInDays := 7
	if body.ExpiresInDays != nil {
		expiresInDays = *body.ExpiresInDays
	}
	if expiresInDays < 0 || expiresInDays > 90 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Gültigkeit muss 0 (unbegrenzt) oder 1–90 Tage sein"})
		return
	}

	createdBy := ""
	if u, ok := c.Get("user"); ok {
		if user, ok := u.(*models.User); ok && user != nil {
			createdBy = user.ID
		}
	}

	token, err := generateInviteToken()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Token konnte nicht erstellt werden"})
		return
	}

	invite, err := h.inviteRepo.Create(hashInviteToken(token), label, perms, maxUses, expiresInDays, createdBy)
	if err != nil || invite == nil {
		log.Printf("[Invite] failed to create invite: %v", err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Einladung konnte nicht erstellt werden"})
		return
	}

	log.Printf("[Invite] invite created: id=%s by=%s modules=%v", invite.ID, createdBy, perms.ModuleKeys())
	c.JSON(http.StatusCreated, gin.H{"invite": invite, "token": token})
}

// GET /api/admin/invites
func (h *InviteHandler) ListInvites(c *gin.Context) {
	if !requireAdminSimple(c) {
		return
	}
	invites, err := h.inviteRepo.List()
	if err != nil {
		log.Printf("[Invite] failed to list invites: %v", err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "database error"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"invites": invites})
}

// DELETE /api/admin/invites/:id
func (h *InviteHandler) RevokeInvite(c *gin.Context) {
	if !requireAdminSimple(c) {
		return
	}
	id := c.Param("id")
	if id == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "missing id"})
		return
	}
	found, err := h.inviteRepo.Revoke(id)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Einladung konnte nicht widerrufen werden"})
		return
	}
	if !found {
		c.JSON(http.StatusNotFound, gin.H{"error": "Einladung nicht gefunden"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// GET /api/auth/invite/:token (public)
func (h *InviteHandler) GetInvite(c *gin.Context) {
	if !checkRateLimit(&inviteRateStore, clientNetwork(c.ClientIP()), rateMaxInvite, rateWindowInvite) {
		c.JSON(http.StatusTooManyRequests, gin.H{"error": "Zu viele Anfragen. Bitte später erneut versuchen."})
		return
	}
	token := strings.TrimSpace(c.Param("token"))
	if token == "" {
		refuse(c, http.StatusNotFound, "invite_invalid", inviteInvalidMessage)
		return
	}
	invite, err := h.inviteRepo.GetValidByTokenHash(hashInviteToken(token))
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Datenbankfehler"})
		return
	}
	if invite == nil {
		refuse(c, http.StatusNotFound, "invite_invalid", inviteInvalidMessage)
		return
	}
	c.JSON(http.StatusOK, gin.H{"valid": true, "modules": invite.ModulePermissions.ModuleKeys()})
}
