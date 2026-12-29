package api

import (
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
)

// AccountHandler deletes accounts, for the people themselves and for admins.
type AccountHandler struct {
	users    *repository.UserRepository
	accounts *repository.AccountRepository
	finance  *repository.FinancePlanRepository
	crew     *CrewHandler
}

func NewAccountHandler(users *repository.UserRepository, accounts *repository.AccountRepository, finance *repository.FinancePlanRepository, crew *CrewHandler) *AccountHandler {
	return &AccountHandler{users: users, accounts: accounts, finance: finance, crew: crew}
}

// erase removes an account with everything that belongs to it. What others share
// is handed over first, the account itself goes last: if a step fails it is still
// there, and all of it can be repeated.
func (h *AccountHandler) erase(userID string) error {
	if err := h.crew.DeleteUserData(userID); err != nil {
		return err
	}
	if err := h.finance.DeleteUserData(userID); err != nil {
		return err
	}
	if err := h.accounts.Erase(userID); err != nil {
		return err
	}
	h.crew.Dismiss(userID)
	return nil
}

// PasswordCheckLimit keeps somebody with a stolen session from guessing the
// password. Use one returned handler for every route that asks for it.
func PasswordCheckLimit() gin.HandlerFunc {
	return UserRateLimit(8, 15*time.Minute, "Zu viele Versuche. Bitte warte eine Viertelstunde.", "too_many_passwords")
}

// DeleteOwn deletes the account of whoever is signed in, after asking for the
// password once more. A wrong one is 403: 401 would end the session.
// POST /api/auth/delete-account
func (h *AccountHandler) DeleteOwn(c *gin.Context) {
	user, ok := c.MustGet("user").(*models.User)
	if !ok || user == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Bitte melde dich erneut an."})
		return
	}
	var body struct {
		Password string `json:"password"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || body.Password == "" {
		refuse(c, http.StatusBadRequest, "password_missing", "Bitte gib dein Passwort ein.")
		return
	}
	// Changing the password cuts off spaces around it, signing in does not
	if !h.users.ValidatePassword(user, body.Password) && !h.users.ValidatePassword(user, strings.TrimSpace(body.Password)) {
		refuse(c, http.StatusForbidden, "password_wrong", "Das Passwort stimmt nicht.")
		return
	}
	if user.IsAdmin {
		only, err := h.accounts.OnlyAdmin(user.ID)
		if err != nil {
			internalError(c, err, "Das hat nicht geklappt. Dein Konto ist noch da.")
			return
		}
		if only {
			refuse(c, http.StatusConflict, "only_admin", "Du bist der einzige Admin. Mach zuerst jemand anderen zum Admin, sonst kann niemand die App verwalten.")
			return
		}
	}
	if err := h.erase(user.ID); err != nil {
		internalErrorAs(c, err, "account_half_deleted", "Dein Konto ließ sich nicht ganz löschen. Bitte versuche es noch einmal.")
		return
	}
	log.Printf("[Account] an account was deleted by its owner")
	c.JSON(http.StatusOK, gin.H{"ok": true})
}
