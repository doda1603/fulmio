package api

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
	"golang.org/x/crypto/bcrypt"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
)

type AuthHandler struct {
	userRepo   *repository.UserRepository
	inviteRepo *repository.InviteRepository
	jwtSecret  []byte
}

// UpdateWeatherModel updates the authenticated user's preferred weather model
func (h *AuthHandler) UpdateWeatherModel(c *gin.Context) {
	userInterface, exists := c.Get("user")
	if !exists {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "User not authenticated"})
		return
	}

	user, ok := userInterface.(*models.User)
	if !ok || user == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Invalid user data"})
		return
	}

	var body struct {
		Model string `json:"model"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request body"})
		return
	}
	model := strings.TrimSpace(body.Model)
	if model == "" {
		model = "best_match"
	}

	// basic allowlist; align with frontend values
	allowed := map[string]bool{
		"ecmwf_ifs":            true,
		"ecmwf_aifs025_single": true,
		"gfs_seamless":         true,
		"icon_seamless":        true,
		"icon_d2":              true,
		"metno_nordic":         true,
		"metno_seamless":       true,
		"knmi_seamless":        true,
		"dmi_seamless":         true,
		"meteofrance_seamless": true,
		"ukmo_seamless":        true,
		"best_match":           true,
	}
	if !allowed[model] {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid weather model"})
		return
	}

	if err := h.userRepo.SetWeatherModel(user.ID, model); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to update weather model"})
		return
	}

	updatedUser, err := h.userRepo.GetUserByID(user.ID)
	if err != nil || updatedUser == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to load updated user"})
		return
	}

	updatedAuthUser := models.AuthUser{
		ID:       updatedUser.ID,
		Username: updatedUser.Username,
		IsAdmin:  updatedUser.IsAdmin,

		SharesDefaultList:    updatedUser.SharesDefaultList,
		ThemePreference:      updatedUser.ThemePreference,
		Language:             updatedUser.Language,
		WeatherModel:         updatedUser.WeatherModel,
		WeatherViewMode:      updatedUser.WeatherViewMode,
		UseGpsDefault:        updatedUser.UseGpsDefault,
		DashboardWidgetOrder: updatedUser.DashboardWidgetOrder,
		ModulePermissions:    updatedUser.ModulePermissions,
		EnabledModules:       updatedUser.EnabledModules,
		EffectiveModules:     updatedUser.EffectiveModules(),
	}
	if updatedUser.LastActivity.Valid {
		t := updatedUser.LastActivity.Time
		updatedAuthUser.LastActivity = &t
	}

	c.JSON(http.StatusOK, gin.H{"user": updatedAuthUser})
}

// UpdateWeatherViewMode updates the authenticated user's weather view mode (compact/standard/detail)
func (h *AuthHandler) UpdateWeatherViewMode(c *gin.Context) {
	userInterface, exists := c.Get("user")
	if !exists {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "User not authenticated"})
		return
	}

	user, ok := userInterface.(*models.User)
	if !ok || user == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Invalid user data"})
		return
	}

	var body struct {
		ViewMode string `json:"view_mode"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request body"})
		return
	}
	mode := strings.TrimSpace(body.ViewMode)
	if mode == "" {
		mode = "standard"
	}

	switch mode {
	case "compact", "standard", "detail":
	default:
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid weather view mode value"})
		return
	}

	if err := h.userRepo.SetWeatherViewMode(user.ID, mode); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to update weather view mode"})
		return
	}

	updatedUser, err := h.userRepo.GetUserByID(user.ID)
	if err != nil || updatedUser == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to load updated user"})
		return
	}

	updatedAuthUser := models.AuthUser{
		ID:                   updatedUser.ID,
		Username:             updatedUser.Username,
		IsAdmin:              updatedUser.IsAdmin,
		SharesDefaultList:    updatedUser.SharesDefaultList,
		ThemePreference:      updatedUser.ThemePreference,
		Language:             updatedUser.Language,
		WeatherModel:         updatedUser.WeatherModel,
		WeatherViewMode:      updatedUser.WeatherViewMode,
		UseGpsDefault:        updatedUser.UseGpsDefault,
		DashboardWidgetOrder: updatedUser.DashboardWidgetOrder,
		ModulePermissions:    updatedUser.ModulePermissions,
		EnabledModules:       updatedUser.EnabledModules,
		EffectiveModules:     updatedUser.EffectiveModules(),
	}
	if updatedUser.LastActivity.Valid {
		t := updatedUser.LastActivity.Time
		updatedAuthUser.LastActivity = &t
	}

	c.JSON(http.StatusOK, gin.H{"user": updatedAuthUser})
}

// publicSecret knows the values that stood in the examples.
func publicSecret(secret string) bool {
	for _, example := range []string{"your_jwt_secret", "your_secure_jwt_secret", "your-super-secret-jwt-key"} {
		if strings.HasPrefix(secret, example) {
			return true
		}
	}
	return false
}

func NewAuthHandler(userRepo *repository.UserRepository) *AuthHandler {
	jwtSecret := os.Getenv("JWT_SECRET")
	if jwtSecret == "" {
		log.Fatal("FATAL: JWT_SECRET environment variable is not set. Refusing to start with insecure default.")
	}
	// Whoever knows the secret can sign in as anybody, and the examples are public
	if publicSecret(jwtSecret) {
		log.Fatal("FATAL: JWT_SECRET is one of the examples from the repository. Make your own: openssl rand -base64 64")
	}
	if len(jwtSecret) < 32 {
		log.Print("[WARN] JWT_SECRET is short, it can be guessed from any token. Make a new one: openssl rand -base64 64")
	}

	return &AuthHandler{
		userRepo:  userRepo,
		jwtSecret: []byte(jwtSecret),
	}
}

// Claims represents the JWT claims
type Claims struct {
	UserID       string `json:"user_id"`
	Username     string `json:"username"`
	TokenVersion int    `json:"token_version"`
	jwt.RegisteredClaims
}

// Login handles user login
func (h *AuthHandler) Login(c *gin.Context) {
	if !checkLoginRateLimit(c.ClientIP()) {
		refuse(c, http.StatusTooManyRequests, "too_many_logins", "Zu viele Anmeldeversuche. Bitte später erneut versuchen.")
		return
	}

	var loginReq models.LoginRequest
	if err := c.ShouldBindJSON(&loginReq); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"error":   "Invalid request format",
			"details": err.Error(),
		})
		return
	}

	// Get user by username
	user, err := h.userRepo.GetUserByUsername(loginReq.Username)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"error": "Database error",
		})
		return
	}

	if user == nil {
		_ = bcrypt.CompareHashAndPassword(nobodysHash(), []byte(loginReq.Password))
		refuse(c, http.StatusUnauthorized, "wrong_login", "Benutzername oder Passwort stimmt nicht.")
		return
	}
	if !checkAccountRateLimit(user.ID) {
		refuse(c, http.StatusTooManyRequests, "too_many_logins_account", "Zu viele Anmeldeversuche für dieses Konto. Bitte warte eine Stunde oder setz das Passwort mit deinem Wiederherstellungscode zurück.")
		return
	}

	// Validate password
	if !h.userRepo.ValidatePassword(user, loginReq.Password) {
		refuse(c, http.StatusUnauthorized, "wrong_login", "Benutzername oder Passwort stimmt nicht.")
		return
	}
	accountRateStore.forget(user.ID)

	// Generate JWT token
	token, err := h.generateToken(user)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"error": "Failed to generate token",
		})
		return
	}

	// Return success response
	c.JSON(http.StatusOK, models.LoginResponse{
		Token: token,
		User:  *user,
	})
}

// GetCurrentUser returns the current authenticated user
func (h *AuthHandler) GetCurrentUser(c *gin.Context) {
	// Get user from context (set by auth middleware)
	userInterface, exists := c.Get("user")
	if !exists {
		c.JSON(http.StatusUnauthorized, gin.H{
			"error": "User not authenticated",
		})
		return
	}

	user, ok := userInterface.(*models.User)
	if !ok {
		c.JSON(http.StatusInternalServerError, gin.H{
			"error": "Invalid user data",
		})
		return
	}

	// Return user without password
	authUser := models.AuthUser{
		ID:       user.ID,
		Username: user.Username,
		IsAdmin:  user.IsAdmin,

		SharesDefaultList:    user.SharesDefaultList,
		ThemePreference:      user.ThemePreference,
		Language:             user.Language,
		WeatherModel:         user.WeatherModel,
		WeatherViewMode:      user.WeatherViewMode,
		UseGpsDefault:        user.UseGpsDefault,
		DashboardWidgetOrder: user.DashboardWidgetOrder,
		ModulePermissions:    user.ModulePermissions,
		EnabledModules:       user.EnabledModules,
		EffectiveModules:     user.EffectiveModules(),
	}
	if user.LastActivity.Valid {
		t := user.LastActivity.Time
		authUser.LastActivity = &t
	}

	c.JSON(http.StatusOK, authUser)
}

// UpdateLanguage stores the language somebody has chosen in the settings. PUT /api/auth/language
func (h *AuthHandler) UpdateLanguage(c *gin.Context) {
	var body struct {
		Language string `json:"language"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || !models.IsLanguage(body.Language) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Unbekannte Sprache"})
		return
	}
	if err := h.userRepo.SetLanguage(c.GetString("user_id"), body.Language); err != nil {
		internalError(c, err, "")
		return
	}
	c.JSON(http.StatusOK, gin.H{"language": body.Language})
}

// UpdateThemePreference updates the authenticated user's theme preference
func (h *AuthHandler) UpdateThemePreference(c *gin.Context) {
	userInterface, exists := c.Get("user")
	if !exists {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "User not authenticated"})
		return
	}

	user, ok := userInterface.(*models.User)
	if !ok || user == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Invalid user data"})
		return
	}

	var body struct {
		Theme string `json:"theme"`
	}

	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request body"})
		return
	}

	theme := strings.ToLower(strings.TrimSpace(body.Theme))
	if theme == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Theme is required"})
		return
	}

	switch theme {
	case "light", "dark", "system":
		// valid
	default:
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid theme value"})
		return
	}

	if err := h.userRepo.SetThemePreference(user.ID, theme); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to update theme preference"})
		return
	}

	updatedUser, err := h.userRepo.GetUserByID(user.ID)
	if err != nil || updatedUser == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to load updated user"})
		return
	}

	updatedAuthUser := models.AuthUser{
		ID:       updatedUser.ID,
		Username: updatedUser.Username,
		IsAdmin:  updatedUser.IsAdmin,

		SharesDefaultList:    updatedUser.SharesDefaultList,
		ThemePreference:      updatedUser.ThemePreference,
		Language:             updatedUser.Language,
		WeatherModel:         updatedUser.WeatherModel,
		WeatherViewMode:      updatedUser.WeatherViewMode,
		UseGpsDefault:        updatedUser.UseGpsDefault,
		DashboardWidgetOrder: updatedUser.DashboardWidgetOrder,
		ModulePermissions:    updatedUser.ModulePermissions,
		EnabledModules:       updatedUser.EnabledModules,
		EffectiveModules:     updatedUser.EffectiveModules(),
	}
	if updatedUser.LastActivity.Valid {
		t := updatedUser.LastActivity.Time
		updatedAuthUser.LastActivity = &t
	}

	c.JSON(http.StatusOK, gin.H{"user": updatedAuthUser})
}

// Logout handles user logout (client-side token removal)
func (h *AuthHandler) Logout(c *gin.Context) {
	// Increment user's token_version to revoke all existing tokens
	userInterface, exists := c.Get("user")
	if !exists {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "User not authenticated"})
		return
	}

	user, ok := userInterface.(*models.User)
	if !ok || user == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Invalid user data"})
		return
	}

	if err := h.userRepo.IncrementTokenVersion(user.ID); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to revoke tokens"})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"message": "Logged out successfully",
	})
}

// generateToken creates a JWT token for the user
func (h *AuthHandler) generateToken(user *models.User) (string, error) {
	// Set token expiration time (4 weeks)
	expirationTime := time.Now().Add(28 * 24 * time.Hour)

	// Create the JWT claims
	claims := &Claims{
		UserID:       user.ID,
		Username:     user.Username,
		TokenVersion: user.TokenVersion,
		RegisteredClaims: jwt.RegisteredClaims{
			ExpiresAt: jwt.NewNumericDate(expirationTime),
			IssuedAt:  jwt.NewNumericDate(time.Now()),
			Issuer:    "SuperApp",
		},
	}

	// Create token with claims
	token := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)

	// Sign token with secret
	tokenString, err := token.SignedString(h.jwtSecret)
	if err != nil {
		return "", err
	}

	return tokenString, nil
}

// UpdateUseGpsDefault updates the authenticated user's GPS default preference
func (h *AuthHandler) UpdateUseGpsDefault(c *gin.Context) {
	userInterface, exists := c.Get("user")
	if !exists {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "User not authenticated"})
		return
	}

	user, ok := userInterface.(*models.User)
	if !ok || user == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Invalid user data"})
		return
	}

	var body struct {
		UseGpsDefault bool `json:"use_gps_default"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request body"})
		return
	}

	if err := h.userRepo.SetUseGpsDefault(user.ID, body.UseGpsDefault); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to update GPS default preference"})
		return
	}

	updatedUser, err := h.userRepo.GetUserByID(user.ID)
	if err != nil || updatedUser == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to load updated user"})
		return
	}

	updatedAuthUser := models.AuthUser{
		ID:       updatedUser.ID,
		Username: updatedUser.Username,
		IsAdmin:  updatedUser.IsAdmin,

		SharesDefaultList:    updatedUser.SharesDefaultList,
		ThemePreference:      updatedUser.ThemePreference,
		Language:             updatedUser.Language,
		WeatherModel:         updatedUser.WeatherModel,
		WeatherViewMode:      updatedUser.WeatherViewMode,
		UseGpsDefault:        updatedUser.UseGpsDefault,
		DashboardWidgetOrder: updatedUser.DashboardWidgetOrder,
		ModulePermissions:    updatedUser.ModulePermissions,
		EnabledModules:       updatedUser.EnabledModules,
		EffectiveModules:     updatedUser.EffectiveModules(),
	}

	c.JSON(http.StatusOK, gin.H{"user": updatedAuthUser})
}

// UpdateDashboardWidgetOrder updates the authenticated user's dashboard widget order
func (h *AuthHandler) UpdateDashboardWidgetOrder(c *gin.Context) {
	userInterface, exists := c.Get("user")
	if !exists {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "User not authenticated"})
		return
	}

	user, ok := userInterface.(*models.User)
	if !ok || user == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Invalid user data"})
		return
	}

	var body struct {
		Order string `json:"order"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request body"})
		return
	}

	if err := h.userRepo.SetDashboardWidgetOrder(user.ID, body.Order); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to update widget order"})
		return
	}

	updatedUser2, err := h.userRepo.GetUserByID(user.ID)
	if err != nil || updatedUser2 == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to load updated user"})
		return
	}

	updatedAuthUser2 := models.AuthUser{
		ID:       updatedUser2.ID,
		Username: updatedUser2.Username,
		IsAdmin:  updatedUser2.IsAdmin,

		SharesDefaultList:    updatedUser2.SharesDefaultList,
		ThemePreference:      updatedUser2.ThemePreference,
		Language:             updatedUser2.Language,
		WeatherModel:         updatedUser2.WeatherModel,
		WeatherViewMode:      updatedUser2.WeatherViewMode,
		UseGpsDefault:        updatedUser2.UseGpsDefault,
		DashboardWidgetOrder: updatedUser2.DashboardWidgetOrder,
		ModulePermissions:    updatedUser2.ModulePermissions,
		EnabledModules:       updatedUser2.EnabledModules,
		EffectiveModules:     updatedUser2.EffectiveModules(),
	}

	c.JSON(http.StatusOK, gin.H{"user": updatedAuthUser2})
}

// UpdateEnabledModules updates the authenticated user's enabled modules (user's own selection)
func (h *AuthHandler) UpdateEnabledModules(c *gin.Context) {
	userInterface, exists := c.Get("user")
	if !exists {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "User not authenticated"})
		return
	}

	user, ok := userInterface.(*models.User)
	if !ok || user == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Invalid user data"})
		return
	}

	var body models.ModulePermissions
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request body"})
		return
	}

	// The choice counts for the modules the admin allows; the rest stays on, so that a module
	// unlocked later shows up without a visit here. Access is permissions && enabled.
	validated := models.EnabledWithin(user.ModulePermissions, body)

	if err := h.userRepo.SetEnabledModules(user.ID, validated); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to update enabled modules"})
		return
	}

	updatedUser, err := h.userRepo.GetUserByID(user.ID)
	if err != nil || updatedUser == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to load updated user"})
		return
	}

	updatedAuthUser := models.AuthUser{
		ID:       updatedUser.ID,
		Username: updatedUser.Username,
		IsAdmin:  updatedUser.IsAdmin,

		SharesDefaultList:    updatedUser.SharesDefaultList,
		ThemePreference:      updatedUser.ThemePreference,
		Language:             updatedUser.Language,
		WeatherModel:         updatedUser.WeatherModel,
		WeatherViewMode:      updatedUser.WeatherViewMode,
		UseGpsDefault:        updatedUser.UseGpsDefault,
		DashboardWidgetOrder: updatedUser.DashboardWidgetOrder,
		ModulePermissions:    updatedUser.ModulePermissions,
		EnabledModules:       updatedUser.EnabledModules,
		EffectiveModules:     updatedUser.EffectiveModules(),
	}
	if updatedUser.LastActivity.Valid {
		t := updatedUser.LastActivity.Time
		updatedAuthUser.LastActivity = &t
	}

	c.JSON(http.StatusOK, gin.H{"user": updatedAuthUser})
}

// ChangePassword allows an authenticated user to change their own password
func (h *AuthHandler) ChangePassword(c *gin.Context) {
	userInterface, exists := c.Get("user")
	if !exists {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "User not authenticated"})
		return
	}

	user, ok := userInterface.(*models.User)
	if !ok || user == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Invalid user data"})
		return
	}

	var body struct {
		OldPassword string `json:"old_password"`
		NewPassword string `json:"new_password"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request body"})
		return
	}

	oldPw := strings.TrimSpace(body.OldPassword)
	newPw := strings.TrimSpace(body.NewPassword)

	if oldPw == "" || newPw == "" {
		refuse(c, http.StatusBadRequest, "passwords_missing", "Altes und neues Passwort erforderlich")
		return
	}

	if len(newPw) < 8 {
		refuse(c, http.StatusBadRequest, "password_short", "Neues Passwort muss mindestens 8 Zeichen lang sein")
		return
	}

	if !h.userRepo.ValidatePassword(user, oldPw) {
		refuse(c, http.StatusUnauthorized, "old_password_wrong", "Altes Passwort ist falsch")
		return
	}

	// New password and the end of all other sessions in one step; this
	// session gets a fresh token below.
	if err := h.userRepo.ReplacePassword(user.ID, newPw); err != nil {
		log.Printf("[ChangePassword] user %s: %v", user.ID, err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Passwort konnte nicht geändert werden"})
		return
	}

	// Generate a fresh token for the current session
	updatedUser, err := h.userRepo.GetUserByID(user.ID)
	if err != nil || updatedUser == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Benutzer konnte nicht geladen werden"})
		return
	}

	token, err := h.generateToken(updatedUser)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Neues Token konnte nicht erstellt werden"})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"message": "Passwort erfolgreich geändert",
		"token":   token,
	})
}

// GenerateRecoveryCode allows an authenticated user to generate or regenerate their recovery code
func (h *AuthHandler) GenerateRecoveryCode(c *gin.Context) {
	userInterface, exists := c.Get("user")
	if !exists {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "User not authenticated"})
		return
	}

	user, ok := userInterface.(*models.User)
	if !ok || user == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Invalid user data"})
		return
	}

	var body struct {
		Password string `json:"password"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Ungültiges Anfrageformat"})
		return
	}

	if strings.TrimSpace(body.Password) == "" {
		refuse(c, http.StatusBadRequest, "password_missing", "Passwort ist erforderlich")
		return
	}

	if !h.userRepo.ValidatePassword(user, body.Password) {
		refuse(c, http.StatusUnauthorized, "password_wrong", "Passwort ist falsch")
		return
	}

	recoveryCode, err := generateRecoveryCode()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Recovery-Code konnte nicht erstellt werden"})
		return
	}

	recoveryHash, err := bcrypt.GenerateFromPassword([]byte(recoveryCode), bcrypt.DefaultCost)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Recovery-Code konnte nicht verarbeitet werden"})
		return
	}

	if err := h.userRepo.SetRecoveryCodeHash(user.ID, string(recoveryHash)); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Recovery-Code konnte nicht gespeichert werden"})
		return
	}

	log.Printf("[GenerateRecovery] recovery code generated for user %s (id=%s)", user.Username, user.ID)

	c.JSON(http.StatusOK, gin.H{
		"recovery_code": recoveryCode,
	})
}

// ValidateToken validates a JWT token and returns the claims
func (h *AuthHandler) ValidateToken(tokenString string) (*Claims, error) {
	token, err := jwt.ParseWithClaims(tokenString, &Claims{}, func(token *jwt.Token) (interface{}, error) {
		return h.jwtSecret, nil
	})

	if err != nil {
		return nil, err
	}

	if claims, ok := token.Claims.(*Claims); ok && token.Valid {
		return claims, nil
	}

	return nil, jwt.ErrSignatureInvalid
}

// ---------------------------------------------------------------------------
// Proof-of-Work challenge store & rate limiter for self-registration
// ---------------------------------------------------------------------------

const (
	powDifficulty      = 4               // number of leading hex zeros required
	powExpiry          = 5 * time.Minute // challenge validity window
	rateWindowRegister = 1 * time.Hour
	rateMaxRegister    = 5 // max registrations per IP per window
	rateWindowLogin    = 15 * time.Minute
	rateMaxLogin       = 10 // max login attempts per IP per window
	rateWindowRecover  = 15 * time.Minute
	rateMaxRecover     = 5 // max recovery attempts per IP per window
	rateWindowAccount  = 1 * time.Hour
	rateMaxAccount     = 30 // max wrong passwords per account per window, from all addresses together
)

type powEntry struct {
	Challenge string
	CreatedAt time.Time
}

type rateLimitEntry struct {
	Count int
	Start time.Time
}

// rateStore counts attempts per client IP. Expired windows are swept at most
// once a minute: before, entries were never removed, and every new address
// stayed in memory until the next restart.
type rateStore struct {
	sync.Mutex
	entries   map[string]rateLimitEntry
	nextSweep time.Time
}

func newRateStore() rateStore {
	return rateStore{entries: make(map[string]rateLimitEntry)}
}

// powMaxChallenges caps open registration challenges. The route is public;
// a full store answers "try later" instead of growing.
const powMaxChallenges = 20000

var (
	powStore = struct {
		sync.Mutex
		entries   map[string]powEntry // challenge -> entry
		nextSweep time.Time
	}{entries: make(map[string]powEntry)}

	registerRateStore = newRateStore() // IP -> entry
	loginRateStore    = newRateStore()
	recoverRateStore  = newRateStore()
	accountRateStore  = newRateStore() // user id -> entry

	usernameRegex = regexp.MustCompile(`^[a-zA-Z0-9_]{3,20}$`)
)

func generateChallenge() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

// generateRecoveryCode creates a human-readable recovery code like SUPER-XXXX-XXXX-XXXX
func generateRecoveryCode() (string, error) {
	const charset = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789" // no 0/O/1/I to avoid confusion
	b := make([]byte, 12)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	for i := range b {
		b[i] = charset[int(b[i])%len(charset)]
	}
	return fmt.Sprintf("SUPER-%s-%s-%s", string(b[0:4]), string(b[4:8]), string(b[8:12])), nil
}

func verifyPoW(challenge string, nonce int64) bool {
	data := fmt.Sprintf("%s:%d", challenge, nonce)
	hash := sha256.Sum256([]byte(data))
	hashHex := hex.EncodeToString(hash[:])
	prefix := strings.Repeat("0", powDifficulty)
	return strings.HasPrefix(hashHex, prefix)
}

func checkRateLimit(store *rateStore, ip string, maxCount int, window time.Duration) bool {
	return checkRateLimitAt(store, ip, maxCount, window, time.Now())
}

func checkRateLimitAt(store *rateStore, ip string, maxCount int, window time.Duration, now time.Time) bool {
	store.Lock()
	defer store.Unlock()

	if !now.Before(store.nextSweep) {
		for k, e := range store.entries {
			if now.Sub(e.Start) > window {
				delete(store.entries, k)
			}
		}
		store.nextSweep = now.Add(time.Minute)
	}
	entry, ok := store.entries[ip]
	if !ok || now.Sub(entry.Start) > window {
		store.entries[ip] = rateLimitEntry{Count: 1, Start: now}
		return true
	}
	if entry.Count >= maxCount {
		return false
	}
	entry.Count++
	store.entries[ip] = entry
	return true
}

func checkRegisterRateLimit(ip string) bool {
	return checkRateLimit(&registerRateStore, clientNetwork(ip), rateMaxRegister, rateWindowRegister)
}

func checkLoginRateLimit(ip string) bool {
	return checkRateLimit(&loginRateStore, clientNetwork(ip), rateMaxLogin, rateWindowLogin)
}

func checkRecoverRateLimit(ip string) bool {
	return checkRateLimit(&recoverRateStore, clientNetwork(ip), rateMaxRecover, rateWindowRecover)
}

// checkAccountRateLimit counts the attempts at one account, whatever address they
// come from. By its id: the database does not tell "Ánna" and "anna" apart, names
// would give every spelling a budget of its own.
func checkAccountRateLimit(userID string) bool {
	return checkRateLimit(&accountRateStore, userID, rateMaxAccount, rateWindowAccount)
}

// forget ends the counting, after the right password or a reset with the code.
func (s *rateStore) forget(key string) {
	s.Lock()
	defer s.Unlock()
	delete(s.entries, key)
}

// nobodysHash takes as long to compare as that of an account, so that the time
// does not tell whether a name exists.
var nobodysHash = sync.OnceValue(func() []byte {
	hash, _ := bcrypt.GenerateFromPassword([]byte("nobody"), bcrypt.DefaultCost)
	return hash
})

// GetPowChallenge generates a new Proof-of-Work challenge for registration
func (h *AuthHandler) GetPowChallenge(c *gin.Context) {
	challenge, err := generateChallenge()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Challenge konnte nicht erstellt werden"})
		return
	}

	powStore.Lock()
	// Clean up expired entries, at most every 10 seconds: sweeping on every
	// call made a flood of requests quadratic.
	now := time.Now()
	if !now.Before(powStore.nextSweep) {
		for k, v := range powStore.entries {
			if now.Sub(v.CreatedAt) > powExpiry {
				delete(powStore.entries, k)
			}
		}
		powStore.nextSweep = now.Add(10 * time.Second)
	}
	if len(powStore.entries) >= powMaxChallenges {
		powStore.Unlock()
		refuse(c, http.StatusServiceUnavailable, "registrations_full", "Gerade sind zu viele Registrierungen offen. Bitte in ein paar Minuten noch einmal.")
		return
	}
	powStore.entries[challenge] = powEntry{Challenge: challenge, CreatedAt: now}
	powStore.Unlock()

	c.JSON(http.StatusOK, gin.H{
		"challenge":  challenge,
		"difficulty": powDifficulty,
	})
}

// Register handles self-registration of new users
func (h *AuthHandler) Register(c *gin.Context) {
	// Rate limit by IP
	clientIP := c.ClientIP()
	if !checkRegisterRateLimit(clientIP) {
		refuse(c, http.StatusTooManyRequests, "too_many_registrations", "Zu viele Registrierungen. Bitte später erneut versuchen.")
		return
	}

	var req models.RegisterRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Ungültiges Anfrageformat"})
		return
	}

	// Validate username
	username := strings.TrimSpace(req.Username)
	if !usernameRegex.MatchString(username) {
		refuse(c, http.StatusBadRequest, "username_invalid", "Benutzername muss 3–20 Zeichen lang sein (Buchstaben, Zahlen, Unterstriche)")
		return
	}
	if models.CrewNameOffends(username) {
		refuse(c, http.StatusBadRequest, "username_refused", "Dieser Benutzername geht nicht, bitte wähle einen anderen")
		return
	}

	// Validate password
	password := req.Password
	if len(password) < 8 {
		refuse(c, http.StatusBadRequest, "password_short", "Passwort muss mindestens 8 Zeichen lang sein")
		return
	}

	// Verify Proof-of-Work challenge
	challenge := strings.TrimSpace(req.Challenge)
	if challenge == "" {
		refuse(c, http.StatusBadRequest, "challenge_failed", "Sicherheits-Challenge fehlt")
		return
	}

	powStore.Lock()
	entry, exists := powStore.entries[challenge]
	if exists {
		delete(powStore.entries, challenge) // one-time use
	}
	powStore.Unlock()

	if !exists || time.Since(entry.CreatedAt) > powExpiry {
		refuse(c, http.StatusBadRequest, "challenge_failed", "Challenge ungültig oder abgelaufen")
		return
	}

	if !verifyPoW(challenge, req.Nonce) {
		refuse(c, http.StatusBadRequest, "challenge_failed", "Sicherheits-Challenge nicht bestanden")
		return
	}

	// Check if username is already taken
	existing, err := h.userRepo.GetUserByUsername(username)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Datenbankfehler"})
		return
	}
	if existing != nil {
		refuse(c, http.StatusConflict, "username_taken", "Benutzername ist bereits vergeben")
		return
	}

	// Build module permissions: every module, unless an invite narrows it down below
	modulePerms := models.SelfRegisterPermissions()

	// Build enabled_modules from user selection
	enabled := req.EnabledModules

	// Generate recovery code
	recoveryCode, err := generateRecoveryCode()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Recovery-Code konnte nicht erstellt werden"})
		return
	}

	// Hash recovery code for storage (bcrypt)
	recoveryHash, err := bcrypt.GenerateFromPassword([]byte(recoveryCode), bcrypt.DefaultCost)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Recovery-Code konnte nicht verarbeitet werden"})
		return
	}

	// Invite link: atomically consume one use and grant exactly the invited modules
	var invite *models.Invite
	if inviteToken := strings.TrimSpace(req.InviteToken); inviteToken != "" {
		if h.inviteRepo == nil {
			refuse(c, http.StatusBadRequest, "invite_invalid", inviteInvalidMessage)
			return
		}
		invite, err = h.inviteRepo.Consume(hashInviteToken(inviteToken))
		if err != nil {
			log.Printf("[Register] failed to consume invite: %v", err)
			c.JSON(http.StatusInternalServerError, gin.H{"error": "Datenbankfehler"})
			return
		}
		if invite == nil {
			refuse(c, http.StatusBadRequest, "invite_invalid", inviteInvalidMessage)
			return
		}
		modulePerms = invite.ModulePermissions
		enabled = models.InviteEnabledModules(modulePerms, req.EnabledModules)
	}

	// Create the user
	user, err := h.userRepo.CreateUserSelfRegister(username, password, req.Language, modulePerms, enabled)
	if err != nil {
		log.Printf("[Register] failed to create user %q: %v", username, err)
		if invite != nil {
			if relErr := h.inviteRepo.Release(invite.ID); relErr != nil {
				log.Printf("[Register] failed to release invite %s: %v", invite.ID, relErr)
			}
		}
		if errors.Is(err, repository.ErrUsernameTaken) {
			refuse(c, http.StatusConflict, "username_taken", "Benutzername ist bereits vergeben")
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Benutzer konnte nicht erstellt werden"})
		return
	}

	if invite != nil {
		if err := h.inviteRepo.RecordUse(invite.ID, user.ID); err != nil {
			log.Printf("[Register] failed to record invite use %s for user %q: %v", invite.ID, username, err)
		}
	}

	// Store recovery code hash
	if err := h.userRepo.SetRecoveryCodeHash(user.ID, string(recoveryHash)); err != nil {
		log.Printf("[Register] failed to store recovery code for user %q: %v", username, err)
	}

	// Generate JWT token so user is immediately logged in
	token, err := h.generateToken(user)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Token konnte nicht erstellt werden"})
		return
	}

	if invite != nil {
		log.Printf("[Register] new user registered via invite: %s (id=%s, invite=%s)", username, user.ID, invite.ID)
	} else {
		log.Printf("[Register] new user registered: %s (id=%s)", username, user.ID)
	}

	c.JSON(http.StatusCreated, gin.H{
		"token":         token,
		"user":          user,
		"recovery_code": recoveryCode,
	})
}

// RecoverPassword allows a user to reset their password using their recovery code
func (h *AuthHandler) RecoverPassword(c *gin.Context) {
	if !checkRecoverRateLimit(c.ClientIP()) {
		refuse(c, http.StatusTooManyRequests, "too_many_attempts", "Zu viele Versuche. Bitte später erneut versuchen.")
		return
	}

	var req models.RecoverRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Ungültiges Anfrageformat"})
		return
	}

	username := strings.TrimSpace(req.Username)
	if username == "" {
		refuse(c, http.StatusBadRequest, "username_missing", "Benutzername ist erforderlich")
		return
	}

	newPassword := req.NewPassword
	if len(newPassword) < 8 {
		refuse(c, http.StatusBadRequest, "password_short", "Neues Passwort muss mindestens 8 Zeichen lang sein")
		return
	}

	recoveryCode := strings.TrimSpace(strings.ToUpper(req.RecoveryCode))
	if recoveryCode == "" {
		refuse(c, http.StatusBadRequest, "recovery_code_missing", "Recovery-Code ist erforderlich")
		return
	}

	// Look up user
	user, err := h.userRepo.GetUserByUsername(username)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Datenbankfehler"})
		return
	}
	if user == nil {
		// Generic error to prevent username enumeration
		refuse(c, http.StatusBadRequest, "recovery_wrong", "Benutzername oder Recovery-Code ist ungültig")
		return
	}

	// Check recovery code hash
	if user.RecoveryCodeHash == "" {
		refuse(c, http.StatusBadRequest, "recovery_none", "Kein Recovery-Code für dieses Konto hinterlegt")
		return
	}

	if err := bcrypt.CompareHashAndPassword([]byte(user.RecoveryCodeHash), []byte(recoveryCode)); err != nil {
		refuse(c, http.StatusBadRequest, "recovery_wrong", "Benutzername oder Recovery-Code ist ungültig")
		return
	}

	// Recovery code is valid. The new code is made before anything changes;
	// password, code and sessions then change together or not at all, so the
	// answer below is always true: the new code works, the old one does not.
	newRecoveryCode, err := generateRecoveryCode()
	if err != nil {
		log.Printf("[Recover] generate code for user %s: %v", user.ID, err)
		refuse(c, http.StatusInternalServerError, "recovery_failed", "Passwort konnte nicht geändert werden, dein Code gilt weiter")
		return
	}
	newHash, err := bcrypt.GenerateFromPassword([]byte(newRecoveryCode), bcrypt.DefaultCost)
	if err != nil {
		log.Printf("[Recover] hash code for user %s: %v", user.ID, err)
		refuse(c, http.StatusInternalServerError, "recovery_failed", "Passwort konnte nicht geändert werden, dein Code gilt weiter")
		return
	}
	ok, err := h.userRepo.ResetPasswordWithCode(user.ID, newPassword, user.RecoveryCodeHash, string(newHash))
	if err != nil {
		log.Printf("[Recover] reset for user %s: %v", user.ID, err)
		refuse(c, http.StatusInternalServerError, "recovery_failed", "Passwort konnte nicht geändert werden, dein Code gilt weiter")
		return
	}
	if !ok {
		// The code was used in between, by a second request with the same code
		refuse(c, http.StatusBadRequest, "recovery_wrong", "Benutzername oder Recovery-Code ist ungültig")
		return
	}

	accountRateStore.forget(user.ID)
	log.Printf("[Recover] password reset for user %s (id=%s)", username, user.ID)

	c.JSON(http.StatusOK, gin.H{
		"message":           "Passwort wurde erfolgreich zurückgesetzt",
		"new_recovery_code": newRecoveryCode,
	})
}
