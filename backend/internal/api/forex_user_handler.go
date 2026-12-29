package api

import (
	"net/http"
	"strconv"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
	"github.com/gin-gonic/gin"
)

type ForexUserHandler struct {
	repo *repository.ForexRepository
}

func NewForexUserHandler(repo *repository.ForexRepository) *ForexUserHandler {
	return &ForexUserHandler{repo: repo}
}

func getUserID(c *gin.Context) (string, bool) {
	if u, ok := c.Get("user"); ok {
		if user, ok2 := u.(*models.User); ok2 && user != nil {
			return user.ID, true
		}
	}
	return "", false
}

// GET /api/forex/favorites
func (h *ForexUserHandler) ListFavorites(c *gin.Context) {
	userID, ok := getUserID(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "unauthorized"})
		return
	}
	rows, err := h.repo.ListFavorites(userID)
	if err != nil {
		internalError(c, err, "")
		return
	}
	c.JSON(http.StatusOK, gin.H{"favorites": rows})
}

// POST /api/forex/favorites { base, quote }
func (h *ForexUserHandler) AddFavorite(c *gin.Context) {
	userID, ok := getUserID(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "unauthorized"})
		return
	}
	var body struct {
		Base  string `json:"base"`
		Quote string `json:"quote"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid body"})
		return
	}
	id, err := h.repo.AddFavorite(userID, body.Base, body.Quote)
	if err != nil {
		internalError(c, err, "")
		return
	}
	c.JSON(http.StatusOK, gin.H{"id": id})
}

// DELETE /api/forex/favorites/:id
func (h *ForexUserHandler) DeleteFavorite(c *gin.Context) {
	userID, ok := getUserID(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "unauthorized"})
		return
	}
	idStr := c.Param("id")
	id, err := strconv.ParseInt(idStr, 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid id"})
		return
	}
	if err := h.repo.DeleteFavorite(id, userID); err != nil {
		internalError(c, err, "")
		return
	}
	c.Status(http.StatusNoContent)
}

// GET /api/forex/selection
func (h *ForexUserHandler) GetSelection(c *gin.Context) {
	userID, ok := getUserID(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "unauthorized"})
		return
	}
	row, err := h.repo.GetSelection(userID)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "not found"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"selection": row})
}

// PUT /api/forex/selection { base, quote }
func (h *ForexUserHandler) UpsertSelection(c *gin.Context) {
	userID, ok := getUserID(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "unauthorized"})
		return
	}
	var body struct {
		Base  string `json:"base"`
		Quote string `json:"quote"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid body"})
		return
	}
	if body.Base == "" || body.Quote == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "base and quote required"})
		return
	}
	if err := h.repo.UpsertSelection(userID, body.Base, body.Quote); err != nil {
		internalError(c, err, "")
		return
	}
	c.Status(http.StatusNoContent)
}

// GET /api/forex/prefs/sort
func (h *ForexUserHandler) GetSortMode(c *gin.Context) {
	userID, ok := getUserID(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "unauthorized"})
		return
	}
	mode, err := h.repo.GetSortMode(userID)
	if err != nil {
		internalError(c, err, "")
		return
	}
	c.JSON(http.StatusOK, gin.H{"sort_mode": mode})
}

// PUT /api/forex/prefs/sort { mode: "newest"|"alpha" }
func (h *ForexUserHandler) SetSortMode(c *gin.Context) {
	userID, ok := getUserID(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "unauthorized"})
		return
	}
	var body struct {
		Mode string `json:"mode"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid body"})
		return
	}
	if err := h.repo.SetSortMode(userID, body.Mode); err != nil {
		internalError(c, err, "")
		return
	}
	c.Status(http.StatusNoContent)
}
