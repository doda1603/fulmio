package api

import (
	"errors"
	"net/http"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
	"github.com/gin-gonic/gin"
)

type AdminHandler struct {
	userRepo *repository.UserRepository
	accounts *AccountHandler
}

// PUT /api/admin/users/:id
func (h *AdminHandler) UpdateUser(c *gin.Context) {
	if !requireAdminSimple(c) {
		return
	}
	id := c.Param("id")
	var body struct {
		Username *string        `json:"username"`
		Login    *models.SignIn `json:"login"`
		// Password only comes from apps from before December 30, 2026
		Password        *string `json:"password"`
		ThemePreference *string `json:"theme_preference"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	if body.Username == nil && body.Login == nil && body.Password == nil && body.ThemePreference == nil {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	if body.Password != nil {
		tooOld(c)
		return
	}
	if body.Login != nil && !body.Login.Valid() {
		incomplete(c)
		return
	}
	if body.Username != nil {
		if len(*body.Username) < 3 {
			fail(c, http.StatusBadRequest, "Benutzername muss mindestens 3 Zeichen lang sein")
			return
		}
		if err := h.userRepo.UpdateUsername(id, *body.Username); err != nil {
			if errors.Is(err, repository.ErrUsernameTaken) {
				fail(c, http.StatusConflict, "Benutzername ist bereits vergeben")
				return
			}
			internalError(c, err, "")
			return
		}
	}
	if body.Login != nil {
		// A password set by an admin ends every session of the account: whoever
		// was signed in with the old one (a lost phone, say) is out.
		if err := h.userRepo.ReplacePassword(id, *body.Login, nil); err != nil {
			internalError(c, err, "")
			return
		}
	}
	if body.ThemePreference != nil {
		theme := *body.ThemePreference
		switch theme {
		case "light", "dark", "system":
			// valid
		default:
			fail(c, http.StatusBadRequest, "Ungültige Anfrage")
			return
		}
		if err := h.userRepo.SetThemePreference(id, theme); err != nil {
			internalError(c, err, "")
			return
		}
	}
	// return updated user
	user, err := h.userRepo.GetUserByID(id)
	if err != nil {
		internalError(c, err, "")
		return
	}
	if user == nil {
		fail(c, http.StatusNotFound, "Benutzer nicht gefunden")
		return
	}
	c.JSON(http.StatusOK, gin.H{"user": user})
}

// DELETE /api/admin/users/:id
func (h *AdminHandler) DeleteUser(c *gin.Context) {
	if !requireAdminSimple(c) {
		return
	}
	id := c.Param("id")
	if id == "" {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	if err := h.accounts.erase(id); err != nil {
		internalError(c, err, "Das Konto ließ sich nicht ganz löschen. Bitte noch einmal versuchen.")
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func NewAdminHandler(userRepo *repository.UserRepository, accounts *AccountHandler) *AdminHandler {
	return &AdminHandler{userRepo: userRepo, accounts: accounts}
}

func requireAdminSimple(c *gin.Context) bool {
	u, ok := c.Get("user")
	if !ok {
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return false
	}
	user, ok := u.(*models.User)
	if !ok || user == nil || !user.IsAdmin {
		fail(c, http.StatusForbidden, "Dafür brauchst du Admin-Rechte")
		return false
	}
	return true
}

// GET /api/admin/users
func (h *AdminHandler) GetUsers(c *gin.Context) {
	if !requireAdminSimple(c) {
		return
	}
	users, err := h.userRepo.ListAuthUsers()
	if err != nil {
		internalError(c, err, "")
		return
	}
	c.JSON(http.StatusOK, gin.H{"users": users})
}

// PUT /api/admin/users/:id/admin
func (h *AdminHandler) SetUserAdmin(c *gin.Context) {
	if !requireAdminSimple(c) {
		return
	}
	id := c.Param("id")
	var body struct {
		IsAdmin bool `json:"is_admin"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	if err := h.userRepo.SetAdmin(id, body.IsAdmin); err != nil {
		internalError(c, err, "")
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// PUT /api/admin/users/:id/shared-list
func (h *AdminHandler) SetUserSharesDefaultList(c *gin.Context) {
	if !requireAdminSimple(c) {
		return
	}
	id := c.Param("id")
	var body struct {
		SharesDefaultList bool `json:"shares_default_list"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	if err := h.userRepo.SetSharesDefaultList(id, body.SharesDefaultList); err != nil {
		internalError(c, err, "")
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// PUT /api/admin/users/:id/permissions
func (h *AdminHandler) SetUserPermissions(c *gin.Context) {
	if !requireAdminSimple(c) {
		return
	}
	id := c.Param("id")
	var body models.ModulePermissions
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	if err := h.userRepo.SetModulePermissions(id, body); err != nil {
		internalError(c, err, "")
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "module_permissions": body})
}

// POST /api/admin/users
func (h *AdminHandler) CreateUser(c *gin.Context) {
	if !requireAdminSimple(c) {
		return
	}
	var body struct {
		Username          string                    `json:"username"`
		Login             *models.SignIn            `json:"login"`
		IsAdmin           bool                      `json:"is_admin"`
		SharesDefaultList bool                      `json:"shares_default_list"`
		ModulePermissions *models.ModulePermissions `json:"module_permissions"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	if len(body.Username) < 3 {
		fail(c, http.StatusBadRequest, "Benutzername muss mindestens 3 Zeichen lang sein")
		return
	}
	if body.Login == nil {
		tooOld(c)
		return
	}
	if !body.Login.Valid() {
		incomplete(c)
		return
	}

	// check duplicate username
	if existing, err := h.userRepo.GetUserByUsername(body.Username); err != nil {
		internalError(c, err, "")
		return
	} else if existing != nil {
		fail(c, http.StatusConflict, "Benutzername ist bereits vergeben")
		return
	}

	user, err := h.userRepo.CreateUser(body.Username, *body.Login)
	if errors.Is(err, repository.ErrUsernameTaken) {
		fail(c, http.StatusConflict, "Benutzername ist bereits vergeben")
		return
	}
	if err != nil {
		internalError(c, err, "")
		return
	}
	if body.IsAdmin {
		// elevate to admin if requested
		if err := h.userRepo.SetAdmin(user.ID, true); err != nil {
			internalError(c, err, "Das Konto ist angelegt, aber die Admin-Rechte fehlen noch.")
			return
		}
		user.IsAdmin = true
	}
	if body.SharesDefaultList {
		if err := h.userRepo.SetSharesDefaultList(user.ID, true); err != nil {
			internalError(c, err, "Das Konto ist angelegt, aber die gemeinsame Einkaufsliste fehlt noch.")
			return
		}
		user.SharesDefaultList = true
	}
	c.JSON(http.StatusCreated, gin.H{"user": user})
}

// GET /api/admin/status
func (h *AdminHandler) Status(c *gin.Context) {
	if !requireAdminSimple(c) {
		return
	}
	if err := h.userRepo.Ping(); err != nil {
		c.JSON(http.StatusOK, gin.H{"database": "error", "details": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"database": "ok",
	})
}
