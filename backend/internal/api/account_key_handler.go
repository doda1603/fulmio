package api

import (
	"crypto/hkdf"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"log"
	"net/http"
	"strings"
	"unicode"

	"github.com/gin-gonic/gin"
	"golang.org/x/crypto/bcrypt"
	"golang.org/x/text/unicode/norm"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
)

// Passwords and recovery codes stay on the devices, see models/account_key.go.
// Here is everything that comes before or with it: the salt, the account key.

// tooOld answers apps from before December 30, 2026, which send the password
// itself. They can still sign in, but everything else would leave the messages
// of the account behind.
func tooOld(c *gin.Context) {
	refuse(c, http.StatusBadRequest, "app_too_old", "Diese Fassung von Fulmio ist dafür zu alt. Lade die App neu oder hol dir das Update.")
}

// shown answers with 403 if somebody does not know the password: 401 would end the session.
func shown(c *gin.Context, users *repository.UserRepository, user *models.User, proof string) bool {
	knows, err := users.Knows(user, proof)
	if err != nil {
		internalError(c, err, "")
		return false
	}
	if !knows {
		refuse(c, http.StatusForbidden, "password_wrong", "Das Passwort stimmt nicht.")
	}
	return knows
}

func signedIn(c *gin.Context) (*models.User, bool) {
	user, ok := c.MustGet("user").(*models.User)
	if !ok || user == nil {
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return nil, false
	}
	return user, true
}

func incomplete(c *gin.Context) { fail(c, http.StatusBadRequest, "Die Anfrage ist unvollständig") }

// ---- Before signing in

// Salt says what a device needs to show the password of an account. For a name
// nobody has it makes something up, always the same: otherwise anybody could
// find out here who has an account.
// POST /api/auth/salt
func (h *AuthHandler) Salt(c *gin.Context) {
	var body struct {
		Username string `json:"username" binding:"required"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		incomplete(c)
		return
	}
	user, err := h.userRepo.GetUserByUsername(body.Username)
	if err != nil {
		internalError(c, err, "Die Anmeldung geht gerade nicht. Bitte später noch einmal.")
		return
	}
	if user == nil {
		c.JSON(http.StatusOK, saltOfNobody(h.nobody, body.Username))
		return
	}
	old, err := h.userRepo.OldSalt(user)
	if err != nil {
		internalError(c, err, "Die Anmeldung geht gerade nicht. Bitte später noch einmal.")
		return
	}
	if old != "" {
		c.JSON(http.StatusOK, gin.H{"old": old})
		return
	}
	c.JSON(http.StatusOK, gin.H{"salt": user.PasswordSalt})
}

func nobodysKey(jwtSecret string) []byte {
	key, err := hkdf.Key(sha256.New, []byte(jwtSecret), nil, "salts of names nobody has", 32)
	if err != nil {
		log.Fatal(err)
	}
	return key
}

// bcryptLetters is the alphabet of bcrypt, 16 bytes are 22 of them
var bcryptLetters = base64.NewEncoding("./ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789").WithPadding(base64.NoPadding)

func saltOfNobody(key []byte, username string) gin.H {
	mac := hmac.New(sha256.New, key)
	mac.Write([]byte(sameName(username)))
	sum := mac.Sum(nil)
	// Some look like old accounts, otherwise only real ones would
	if sum[31]%4 == 0 {
		return gin.H{"old": "$2a$10$" + bcryptLetters.EncodeToString(sum[:16])}
	}
	return gin.H{"salt": base64.StdEncoding.EncodeToString(sum[:16])}
}

// sameName folds what the database takes for the same name: "Ánna", "anna" and
// "ANNA " get the same answer if there is such an account, so they need it here too.
func sameName(name string) string {
	return strings.Map(func(r rune) rune {
		if unicode.Is(unicode.Mn, r) {
			return -1
		}
		return unicode.ToLower(r)
	}, norm.NFKD.String(strings.TrimRight(name, " ")))
}

// OpenRecovery hands out the account key as the recovery code opens it, to
// whoever has the code. Nothing changes yet.
// POST /api/auth/recover/open
func (h *AuthHandler) OpenRecovery(c *gin.Context) {
	var body models.RecoveryShown
	if !checkRecoverRateLimit(c.ClientIP()) {
		refuse(c, http.StatusTooManyRequests, "too_many_attempts", "Zu viele Versuche. Bitte später erneut versuchen.")
		return
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		incomplete(c)
		return
	}
	user, ok := h.withCode(c, body)
	if !ok {
		return
	}
	keys, err := h.userRepo.Keys(user.ID)
	if err != nil {
		internalError(c, err, "")
		return
	}
	if keys.Key != nil {
		// It can be guessed at, the one of the code cannot
		keys.Key.Password = nil
	}
	c.JSON(http.StatusOK, keys)
}

// withCode finds the account that belongs to name and code.
func (h *AuthHandler) withCode(c *gin.Context, body models.RecoveryShown) (*models.User, bool) {
	username := strings.TrimSpace(body.Username)
	if username == "" {
		refuse(c, http.StatusBadRequest, "username_missing", "Benutzername ist erforderlich")
		return nil, false
	}
	code := body.Code
	if code == "" {
		code = strings.TrimSpace(strings.ToUpper(body.RecoveryCode))
	}
	if code == "" {
		refuse(c, http.StatusBadRequest, "recovery_code_missing", "Recovery-Code ist erforderlich")
		return nil, false
	}
	user, err := h.userRepo.GetUserByUsername(username)
	if err != nil {
		internalError(c, err, "")
		return nil, false
	}
	hash := nobodysHash()
	if user != nil && user.RecoveryCodeHash != "" {
		hash = []byte(user.RecoveryCodeHash)
	}
	// Says the same without an account, and for one without a code
	if err := bcrypt.CompareHashAndPassword(hash, []byte(code)); err != nil || user == nil || user.RecoveryCodeHash == "" {
		refuse(c, http.StatusBadRequest, "recovery_wrong", "Benutzername oder Recovery-Code ist ungültig")
		return nil, false
	}
	return user, true
}

// ---- Signed in

// keysOrFail turns what went wrong with a key into an answer.
func keysOrFail(c *gin.Context, err error) bool {
	if errors.Is(err, repository.ErrKeysMoved) {
		refuse(c, http.StatusConflict, "keys_moved", "Auf einem anderen Gerät hat sich gerade etwas geändert. Bitte versuch es noch einmal.")
		return false
	}
	if err != nil {
		internalError(c, err, "")
		return false
	}
	return true
}

// OpenKeys hands out the account key, wrapped for password and recovery code.
// It takes the password: with only a session somebody could take it home and
// try out passwords there.
// POST /api/auth/keys/open
func (h *AuthHandler) OpenKeys(c *gin.Context) {
	user, ok := signedIn(c)
	if !ok {
		return
	}
	var body struct {
		Proof string         `json:"proof" binding:"required"`
		Next  *models.SignIn `json:"next"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		incomplete(c)
		return
	}
	if !shown(c, h.userRepo, user, body.Proof) || !h.renew(c, user, body.Next) {
		return
	}
	keys, err := h.userRepo.Keys(user.ID)
	if keysOrFail(c, err) {
		c.JSON(http.StatusOK, keys)
	}
}

// renew recognises an account from before in the new way from now on.
func (h *AuthHandler) renew(c *gin.Context, user *models.User, next *models.SignIn) bool {
	if user.PasswordSalt != "" || !next.Valid() {
		return true
	}
	if err := h.userRepo.Renew(user, *next); err != nil {
		internalError(c, err, "")
		return false
	}
	return true
}

// PutKey stores the key of an account that has none yet, or a new one.
// PUT /api/auth/keys
func (h *AuthHandler) PutKey(c *gin.Context) {
	user, ok := signedIn(c)
	if !ok {
		return
	}
	var body struct {
		Proof string             `json:"proof" binding:"required"`
		Was   string             `json:"was"`
		Key   *models.AccountKey `json:"key"`
		Code  string             `json:"code"`
	}
	// A code that opens the key also has to reset the password, and the other way round
	if err := c.ShouldBindJSON(&body); err != nil || !body.Key.Valid() || (body.Code == "") != (body.Key.Recovery == nil) || (body.Code != "" && !models.IsProof(body.Code)) {
		incomplete(c)
		return
	}
	if !shown(c, h.userRepo, user, body.Proof) {
		return
	}
	if keysOrFail(c, h.userRepo.PutKey(user.ID, body.Was, body.Key, body.Code)) {
		c.JSON(http.StatusOK, gin.H{"ok": true})
	}
}

// RewrapKey stores the key for the password that counts now.
// PUT /api/auth/keys/password
func (h *AuthHandler) RewrapKey(c *gin.Context) {
	user, ok := signedIn(c)
	if !ok {
		return
	}
	var body struct {
		Proof    string          `json:"proof" binding:"required"`
		ID       string          `json:"id"`
		KeyProof string          `json:"key_proof"`
		Slot     *models.KeySlot `json:"slot"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || !body.Slot.Valid() {
		incomplete(c)
		return
	}
	if !shown(c, h.userRepo, user, body.Proof) {
		return
	}
	if keysOrFail(c, h.userRepo.Rewrap(user.ID, models.KeyShown{ID: body.ID, Proof: body.KeyProof}, body.Slot)) {
		c.JSON(http.StatusOK, gin.H{"ok": true})
	}
}

// GenerateRecoveryCode replaces the recovery code with one a device has made.
// POST /api/auth/generate-recovery
func (h *AuthHandler) GenerateRecoveryCode(c *gin.Context) {
	user, ok := signedIn(c)
	if !ok {
		return
	}
	var body struct {
		Proof string `json:"proof"`
		Code  string `json:"code"`
		Key   *struct {
			models.KeyShown
			Recovery *models.KeySlot `json:"recovery"`
		} `json:"key"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		incomplete(c)
		return
	}
	if body.Proof == "" {
		tooOld(c)
		return
	}
	if !models.IsProof(body.Code) || (body.Key != nil && !body.Key.Recovery.Valid()) {
		incomplete(c)
		return
	}
	if !shown(c, h.userRepo, user, body.Proof) {
		return
	}
	var key *models.KeyShown
	var slot *models.KeySlot
	if body.Key != nil {
		key, slot = &body.Key.KeyShown, body.Key.Recovery
	}
	if keysOrFail(c, h.userRepo.SetCode(user.ID, body.Code, key, slot)) {
		log.Printf("[Recovery] new code for user %s", user.ID)
		c.JSON(http.StatusOK, gin.H{"ok": true})
	}
}

// ChangePassword allows an authenticated user to change their own password
// PUT /api/auth/change-password
func (h *AuthHandler) ChangePassword(c *gin.Context) {
	user, ok := signedIn(c)
	if !ok {
		return
	}
	var body struct {
		Proof string             `json:"proof"`
		Login *models.SignIn     `json:"login"`
		Key   *models.AccountKey `json:"key"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		incomplete(c)
		return
	}
	if body.Proof == "" {
		tooOld(c)
		return
	}
	if !body.Login.Valid() || (body.Key != nil && !body.Key.Valid()) {
		incomplete(c)
		return
	}
	if !shown(c, h.userRepo, user, body.Proof) {
		return
	}
	if !keysOrFail(c, h.userRepo.ReplacePassword(user.ID, *body.Login, body.Key)) {
		return
	}
	// All other sessions have ended, this one goes on with a fresh token
	updated, err := h.userRepo.GetUserByID(user.ID)
	if err != nil || updated == nil {
		internalError(c, errors.Join(err, errors.New("change password: account not found")), "")
		return
	}
	token, err := h.generateToken(updated)
	if err != nil {
		internalError(c, err, "")
		return
	}
	c.JSON(http.StatusOK, gin.H{"token": token})
}

// RecoverPassword sets a new password with the recovery code, and a new code.
// POST /api/auth/recover
func (h *AuthHandler) RecoverPassword(c *gin.Context) {
	if !checkRecoverRateLimit(c.ClientIP()) {
		refuse(c, http.StatusTooManyRequests, "too_many_attempts", "Zu viele Versuche. Bitte später erneut versuchen.")
		return
	}
	var body models.RecoverRequest
	if err := c.ShouldBindJSON(&body); err != nil {
		incomplete(c)
		return
	}
	if body.Login == nil {
		tooOld(c)
		return
	}
	if !body.Login.Valid() || !models.IsProof(body.NewCode) || (body.Key != nil && (!body.Key.Valid() || body.Key.Recovery == nil)) {
		incomplete(c)
		return
	}
	user, ok := h.withCode(c, body.RecoveryShown)
	if !ok {
		return
	}
	err := h.userRepo.ResetPassword(user.ID, *body.Login, user.RecoveryCodeHash, body.NewCode, body.Key)
	if errors.Is(err, repository.ErrCodeUsed) {
		refuse(c, http.StatusBadRequest, "recovery_wrong", "Benutzername oder Recovery-Code ist ungültig")
		return
	}
	if err != nil && !errors.Is(err, repository.ErrKeysMoved) {
		log.Printf("[Recover] reset for user %s: %v", user.ID, err)
		refuse(c, http.StatusInternalServerError, "recovery_failed", "Passwort konnte nicht geändert werden, dein Code gilt weiter")
		return
	}
	if !keysOrFail(c, err) {
		return
	}
	accountRateStore.forget(user.ID)
	log.Printf("[Recover] password reset for user %s", user.ID)
	c.JSON(http.StatusOK, gin.H{"ok": true})
}
