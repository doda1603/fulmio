package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
	"github.com/gin-gonic/gin"
)

type FavoritesHandler struct {
	favoriteRepo *repository.FavoriteRepository
}

// GetSortSettings returns the user's favorites sorting settings
// GET /api/favorites/settings
func (h *FavoritesHandler) GetSortSettings(c *gin.Context) {
	userID, err := h.getUserID(c)
	if err != nil {
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return
	}
	settings, err := h.favoriteRepo.GetSortSettings(userID)
	if err != nil {
		internalError(c, err, "")
		return
	}
	// Default to manual if none stored
	if settings == nil {
		c.JSON(http.StatusOK, gin.H{"user_id": userID, "sort_option": "manual", "manual_order": []string{}})
		return
	}
	var manual []string
	if settings.ManualOrder != nil && *settings.ManualOrder != "" {
		// manual_order stored as JSON array string
		var arr []string
		if err := json.Unmarshal([]byte(*settings.ManualOrder), &arr); err == nil {
			manual = arr
		}
	}
	c.JSON(http.StatusOK, gin.H{"user_id": settings.UserID, "sort_option": settings.SortOption, "manual_order": manual, "updated_at": settings.UpdatedAt})
}

// UpdateSortSettings updates the user's favorites sorting settings
// PUT /api/favorites/settings
func (h *FavoritesHandler) UpdateSortSettings(c *gin.Context) {
	userID, err := h.getUserID(c)
	if err != nil {
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return
	}
	var req models.UpdateFavoriteSortSettingsRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	sortOption := strings.TrimSpace(strings.ToLower(req.SortOption))
	if sortOption == "" {
		sortOption = "manual"
	}
	var manualJSON *string
	if req.ManualOrder != nil {
		if b, err := json.Marshal(req.ManualOrder); err == nil {
			s := string(b)
			manualJSON = &s
		}
	}
	if err := h.favoriteRepo.UpsertSortSettings(userID, sortOption, manualJSON); err != nil {
		internalError(c, err, "")
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "Settings updated"})
}

func NewFavoritesHandler(favoriteRepo *repository.FavoriteRepository) *FavoritesHandler {
	return &FavoritesHandler{
		favoriteRepo: favoriteRepo,
	}
}

// getUserID extracts the user ID from the authentication context
func (h *FavoritesHandler) getUserID(c *gin.Context) (string, error) {
	userID, exists := c.Get("user_id")
	if !exists {
		return "", fmt.Errorf("user not authenticated")
	}

	userIDStr, ok := userID.(string)
	if !ok {
		return "", fmt.Errorf("invalid user ID")
	}

	return userIDStr, nil
}

// GetFavorites retrieves all favorites for a user
// GET /api/favorites
func (h *FavoritesHandler) GetFavorites(c *gin.Context) {
	userID, err := h.getUserID(c)
	if err != nil {
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return
	}

	favorites, err := h.favoriteRepo.GetAllFavorites(userID)
	if err != nil {
		internalError(c, err, "")
		return
	}

	response := models.FavoritesResponse{
		Favorites: favorites,
		Count:     len(favorites),
	}

	c.JSON(http.StatusOK, response)
}

// CreateFavorite creates a new favorite location
// POST /api/favorites
func (h *FavoritesHandler) CreateFavorite(c *gin.Context) {
	userID, err := h.getUserID(c)
	if err != nil {
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return
	}

	var req models.CreateFavoriteRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}

	// Check for duplicate
	isDuplicate, err := h.favoriteRepo.CheckDuplicateFavorite(userID, req.Location.Latitude, req.Location.Longitude)
	if err != nil {
		internalError(c, err, "Der Ort ließ sich nicht merken. Bitte später noch einmal.")
		return
	}

	if isDuplicate {
		fail(c, http.StatusConflict, "Diesen Ort hast du schon gemerkt")
		return
	}

	if known, err := h.favoriteRepo.CountFavorites(userID); err != nil {
		internalError(c, err, "Der Ort ließ sich nicht merken. Bitte später noch einmal.")
		return
	} else if known >= models.MaxFavorites {
		fail(c, http.StatusBadRequest, "Mehr als %d Orte lassen sich nicht merken", models.MaxFavorites)
		return
	}

	// Convert location to favorite
	favorite := req.Location.ToFavorite(&userID, req.Nickname)

	// Create favorite
	err = h.favoriteRepo.CreateFavorite(favorite)
	if err != nil {
		internalError(c, err, "Der Ort ließ sich nicht merken. Bitte später noch einmal.")
		return
	}

	c.JSON(http.StatusCreated, favorite)
}

// GetFavorite retrieves a specific favorite by ID
// GET /api/favorites/:id
func (h *FavoritesHandler) GetFavorite(c *gin.Context) {
	userID, err := h.getUserID(c)
	if err != nil {
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return
	}

	favoriteID := c.Param("id")
	if favoriteID == "" {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}

	favorite, err := h.favoriteRepo.GetFavoriteByID(favoriteID, userID)
	if err != nil {
		internalError(c, err, "")
		return
	}

	if favorite == nil {
		fail(c, http.StatusNotFound, "Dieser Ort ist nicht mehr gemerkt")
		return
	}

	c.JSON(http.StatusOK, favorite)
}

// UpdateFavorite updates a favorite (e.g., nickname)
// PUT /api/favorites/:id
func (h *FavoritesHandler) UpdateFavorite(c *gin.Context) {
	userID, err := h.getUserID(c)
	if err != nil {
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return
	}

	favoriteID := c.Param("id")
	if favoriteID == "" {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}

	var updates models.UpdateFavoriteRequest
	if err := c.ShouldBindJSON(&updates); err != nil {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}

	err = h.favoriteRepo.UpdateFavorite(favoriteID, userID, &updates)
	if err != nil {
		if strings.Contains(err.Error(), "not found") {
			fail(c, http.StatusNotFound, "Dieser Ort ist nicht mehr gemerkt")
		} else {
			internalError(c, err, "")
		}
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"message": "Favorite updated successfully",
	})
}

// DeleteFavorite deletes a favorite
// DELETE /api/favorites/:id
func (h *FavoritesHandler) DeleteFavorite(c *gin.Context) {
	userID, err := h.getUserID(c)
	if err != nil {
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return
	}

	favoriteID := c.Param("id")
	if favoriteID == "" {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}

	err = h.favoriteRepo.DeleteFavorite(favoriteID, userID)
	if err != nil {
		if strings.Contains(err.Error(), "not found") {
			fail(c, http.StatusNotFound, "Dieser Ort ist nicht mehr gemerkt")
		} else {
			internalError(c, err, "Der Ort ließ sich nicht entfernen. Bitte später noch einmal.")
		}
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"message": "Favorite deleted successfully",
	})
}

// SearchFavorites searches favorites near given coordinates
// GET /api/favorites/search?lat=52.5200&lon=13.4050&radius=10
func (h *FavoritesHandler) SearchFavorites(c *gin.Context) {
	userID, err := h.getUserID(c)
	if err != nil {
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return
	}

	// Parse query parameters
	latStr := c.Query("lat")
	lonStr := c.Query("lon")
	radiusStr := c.Query("radius")

	if latStr == "" || lonStr == "" {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}

	lat, err := strconv.ParseFloat(latStr, 64)
	if err != nil {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}

	lon, err := strconv.ParseFloat(lonStr, 64)
	if err != nil {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}

	radius := 10.0 // Default radius in km
	if radiusStr != "" {
		radius, err = strconv.ParseFloat(radiusStr, 64)
		if err != nil {
			fail(c, http.StatusBadRequest, "Ungültige Anfrage")
			return
		}
	}

	favorites, err := h.favoriteRepo.GetFavoritesByCoordinates(userID, lat, lon, radius)
	if err != nil {
		internalError(c, err, "")
		return
	}

	response := models.FavoritesResponse{
		Favorites: favorites,
		Count:     len(favorites),
	}

	c.JSON(http.StatusOK, response)
}

// SetDefaultFavorite sets a favorite as the default one
// PUT /api/favorites/:id/default
func (h *FavoritesHandler) SetDefaultFavorite(c *gin.Context) {
	userID, err := h.getUserID(c)
	if err != nil {
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return
	}

	favoriteID := c.Param("id")
	if favoriteID == "" {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}

	err = h.favoriteRepo.SetDefaultFavorite(favoriteID, userID)
	if err != nil {
		if strings.Contains(err.Error(), "not found") {
			fail(c, http.StatusNotFound, "Dieser Ort ist nicht mehr gemerkt")
		} else {
			internalError(c, err, "Der Standard-Ort ließ sich nicht ändern. Bitte später noch einmal.")
		}
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"message": "Default favorite set successfully",
	})
}

// GetDefaultFavorite gets the default favorite
// GET /api/favorites/default
func (h *FavoritesHandler) GetDefaultFavorite(c *gin.Context) {
	userID, err := h.getUserID(c)
	if err != nil {
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return
	}

	favorite, err := h.favoriteRepo.GetPrimaryFavorite(userID)
	if err != nil {
		internalError(c, err, "")
		return
	}

	if favorite == nil {
		fail(c, http.StatusNotFound, "Kein Standardort")
		return
	}

	c.JSON(http.StatusOK, favorite)
}
