package api

import (
	"errors"
	"log"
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
		Username        *string `json:"username"`
		Password        *string `json:"password"`
		ThemePreference *string `json:"theme_preference"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid body"})
		return
	}
	if body.Username == nil && body.Password == nil && body.ThemePreference == nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "no fields to update"})
		return
	}
	if body.Username != nil {
		if len(*body.Username) < 3 {
			c.JSON(http.StatusBadRequest, gin.H{"error": "username min 3 characters"})
			return
		}
		if err := h.userRepo.UpdateUsername(id, *body.Username); err != nil {
			if errors.Is(err, repository.ErrUsernameTaken) {
				c.JSON(http.StatusConflict, gin.H{"error": "username already exists"})
				return
			}
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to update username"})
			return
		}
	}
	if body.Password != nil {
		// Same minimum as registration and recovery
		if len(*body.Password) < 8 {
			c.JSON(http.StatusBadRequest, gin.H{"error": "Passwort muss mindestens 8 Zeichen lang sein"})
			return
		}
		// A password set by an admin ends every session of the account: whoever
		// was signed in with the old one (a lost phone, say) is out.
		if err := h.userRepo.ReplacePassword(id, *body.Password); err != nil {
			log.Printf("[Admin] replace password of user %s: %v", id, err)
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to update password"})
			return
		}
	}
	if body.ThemePreference != nil {
		theme := *body.ThemePreference
		switch theme {
		case "light", "dark", "system":
			// valid
		default:
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid theme preference"})
			return
		}
		if err := h.userRepo.SetThemePreference(id, theme); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to update theme preference"})
			return
		}
	}
	// return updated user
	user, err := h.userRepo.GetUserByID(id)
	if err != nil || user == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to load user"})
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
		c.JSON(http.StatusBadRequest, gin.H{"error": "missing id"})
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

// GET /api/admin/users
func (h *AdminHandler) GetUsers(c *gin.Context) {
	if !requireAdminSimple(c) {
		return
	}
	users, err := h.userRepo.ListAuthUsers()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "database error"})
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
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid body"})
		return
	}
	if err := h.userRepo.SetAdmin(id, body.IsAdmin); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "update failed"})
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
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid body"})
		return
	}
	if err := h.userRepo.SetSharesDefaultList(id, body.SharesDefaultList); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "update failed"})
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
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid body"})
		return
	}
	if err := h.userRepo.SetModulePermissions(id, body); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "update failed"})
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
		Password          string                    `json:"password"`
		IsAdmin           bool                      `json:"is_admin"`
		SharesDefaultList bool                      `json:"shares_default_list"`
		ModulePermissions *models.ModulePermissions `json:"module_permissions"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid body"})
		return
	}
	if body.Username == "" || body.Password == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "username and password required"})
		return
	}
	if len(body.Username) < 3 || len(body.Password) < 8 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "username min 3, password min 8 characters"})
		return
	}

	// check duplicate username
	if existing, err := h.userRepo.GetUserByUsername(body.Username); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "database error"})
		return
	} else if existing != nil {
		c.JSON(http.StatusConflict, gin.H{"error": "username already exists"})
		return
	}

	user, err := h.userRepo.CreateUser(body.Username, body.Password)
	if errors.Is(err, repository.ErrUsernameTaken) {
		c.JSON(http.StatusConflict, gin.H{"error": "username already exists"})
		return
	}
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to create user"})
		return
	}
	if body.IsAdmin {
		// elevate to admin if requested
		if err := h.userRepo.SetAdmin(user.ID, true); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to set admin"})
			return
		}
		user.IsAdmin = true
	}
	if body.SharesDefaultList {
		if err := h.userRepo.SetSharesDefaultList(user.ID, true); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to set shares_default_list"})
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
