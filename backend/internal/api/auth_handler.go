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
	// nobody makes up salts for names without an account, see Salt
	nobody []byte
}

// UpdateWeatherModel updates the authenticated user's preferred weather model
func (h *AuthHandler) UpdateWeatherModel(c *gin.Context) {
	userInterface, exists := c.Get("user")
	if !exists {
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return
	}

	user, ok := userInterface.(*models.User)
	if !ok || user == nil {
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return
	}

	var body struct {
		Model string `json:"model"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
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
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}

	if err := h.userRepo.SetWeatherModel(user.ID, model); err != nil {
		internalError(c, err, "Das Wettermodell ließ sich nicht speichern. Bitte später noch einmal.")
		return
	}

	updatedUser, err := h.userRepo.GetUserByID(user.ID)
	if err != nil || updatedUser == nil {
		internalError(c, err, "Gespeichert, aber dein Konto ließ sich nicht neu laden. Lade die Seite neu.")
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
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return
	}

	user, ok := userInterface.(*models.User)
	if !ok || user == nil {
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return
	}

	var body struct {
		ViewMode string `json:"view_mode"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	mode := strings.TrimSpace(body.ViewMode)
	if mode == "" {
		mode = "standard"
	}

	switch mode {
	case "compact", "standard", "detail":
	default:
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}

	if err := h.userRepo.SetWeatherViewMode(user.ID, mode); err != nil {
		internalError(c, err, "")
		return
	}

	updatedUser, err := h.userRepo.GetUserByID(user.ID)
	if err != nil || updatedUser == nil {
		internalError(c, err, "Gespeichert, aber dein Konto ließ sich nicht neu laden. Lade die Seite neu.")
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
		nobody:    nobodysKey(jwtSecret),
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
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}

	// Get user by username
	user, err := h.userRepo.GetUserByUsername(loginReq.Username)
	if err != nil {
		internalError(c, err, "Die Anmeldung geht gerade nicht. Bitte später noch einmal.")
		return
	}

	if loginReq.Proof == "" && loginReq.Password == "" {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	if user == nil {
		_ = bcrypt.CompareHashAndPassword(nobodysHash(), []byte("x"))
		refuse(c, http.StatusUnauthorized, "wrong_login", "Benutzername oder Passwort stimmt nicht.")
		return
	}
	if !checkAccountRateLimit(user.ID) {
		refuse(c, http.StatusTooManyRequests, "too_many_logins_account", "Zu viele Anmeldeversuche für dieses Konto. Bitte warte eine Stunde oder setz das Passwort mit deinem Wiederherstellungscode zurück.")
		return
	}

	var knows bool
	if loginReq.Proof != "" {
		knows, err = h.userRepo.Knows(user, loginReq.Proof)
	} else {
		knows, err = h.userRepo.KnowsPassword(user, loginReq.Password)
	}
	if err != nil {
		internalError(c, err, "Die Anmeldung geht gerade nicht. Bitte später noch einmal.")
		return
	}
	if !knows {
		refuse(c, http.StatusUnauthorized, "wrong_login", "Benutzername oder Passwort stimmt nicht.")
		return
	}
	accountRateStore.forget(user.ID)
	if !h.renew(c, user, loginReq.Next) {
		return
	}

	// Generate JWT token
	token, err := h.generateToken(user)
	if err != nil {
		internalError(c, err, "Die Anmeldung geht gerade nicht. Bitte später noch einmal.")
		return
	}
	keys, err := h.userRepo.Keys(user.ID)
	if err != nil {
		internalError(c, err, "Die Anmeldung geht gerade nicht. Bitte später noch einmal.")
		return
	}

	c.JSON(http.StatusOK, models.LoginResponse{Token: token, User: *user, Keys: keys})
}

// GetCurrentUser returns the current authenticated user
func (h *AuthHandler) GetCurrentUser(c *gin.Context) {
	// Get user from context (set by auth middleware)
	userInterface, exists := c.Get("user")
	if !exists {
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return
	}

	user, ok := userInterface.(*models.User)
	if !ok {
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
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
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return
	}

	user, ok := userInterface.(*models.User)
	if !ok || user == nil {
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return
	}

	var body struct {
		Theme string `json:"theme"`
	}

	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}

	theme := strings.ToLower(strings.TrimSpace(body.Theme))
	if theme == "" {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}

	switch theme {
	case "light", "dark", "system":
		// valid
	default:
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}

	if err := h.userRepo.SetThemePreference(user.ID, theme); err != nil {
		internalError(c, err, "Das Theme ließ sich nicht speichern. Bitte später noch einmal.")
		return
	}

	updatedUser, err := h.userRepo.GetUserByID(user.ID)
	if err != nil || updatedUser == nil {
		internalError(c, err, "Gespeichert, aber dein Konto ließ sich nicht neu laden. Lade die Seite neu.")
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
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return
	}

	user, ok := userInterface.(*models.User)
	if !ok || user == nil {
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return
	}

	if err := h.userRepo.IncrementTokenVersion(user.ID); err != nil {
		internalError(c, err, "")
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
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return
	}

	user, ok := userInterface.(*models.User)
	if !ok || user == nil {
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return
	}

	var body struct {
		UseGpsDefault bool `json:"use_gps_default"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}

	if err := h.userRepo.SetUseGpsDefault(user.ID, body.UseGpsDefault); err != nil {
		internalError(c, err, "Die GPS-Einstellung ließ sich nicht speichern. Bitte später noch einmal.")
		return
	}

	updatedUser, err := h.userRepo.GetUserByID(user.ID)
	if err != nil || updatedUser == nil {
		internalError(c, err, "Gespeichert, aber dein Konto ließ sich nicht neu laden. Lade die Seite neu.")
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
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return
	}

	user, ok := userInterface.(*models.User)
	if !ok || user == nil {
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return
	}

	var body struct {
		Order string `json:"order"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}

	if err := h.userRepo.SetDashboardWidgetOrder(user.ID, body.Order); err != nil {
		internalError(c, err, "Die Reihenfolge ließ sich nicht speichern. Bitte später noch einmal.")
		return
	}

	updatedUser2, err := h.userRepo.GetUserByID(user.ID)
	if err != nil || updatedUser2 == nil {
		internalError(c, err, "Gespeichert, aber dein Konto ließ sich nicht neu laden. Lade die Seite neu.")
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
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return
	}

	user, ok := userInterface.(*models.User)
	if !ok || user == nil {
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return
	}

	var body models.ModulePermissions
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}

	// The choice counts for the modules the admin allows; the rest stays on, so that a module
	// unlocked later shows up without a visit here. Access is permissions && enabled.
	validated := models.EnabledWithin(user.ModulePermissions, body)

	if err := h.userRepo.SetEnabledModules(user.ID, validated); err != nil {
		internalError(c, err, "Die Module ließen sich nicht speichern. Bitte später noch einmal.")
		return
	}

	updatedUser, err := h.userRepo.GetUserByID(user.ID)
	if err != nil || updatedUser == nil {
		internalError(c, err, "Gespeichert, aber dein Konto ließ sich nicht neu laden. Lade die Seite neu.")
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
	rateMaxRecover     = 10 // max recovery requests per IP per window, a reset takes two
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

	if req.Login == nil {
		tooOld(c)
		return
	}
	if !req.Login.Valid() || !models.IsProof(req.Code) || !req.Key.Valid() || req.Key.Recovery == nil {
		incomplete(c)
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
	user, err := h.userRepo.CreateUserSelfRegister(username, *req.Login, req.Code, req.Key, req.Language, modulePerms, enabled)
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
		"token": token,
		"user":  user,
	})
}
