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
		c.JSON(http.StatusUnauthorized, gin.H{"error": err.Error()})
		return
	}
	settings, err := h.favoriteRepo.GetSortSettings(userID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to retrieve settings"})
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
		c.JSON(http.StatusUnauthorized, gin.H{"error": err.Error()})
		return
	}
	var req models.UpdateFavoriteSortSettingsRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request body"})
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
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to save settings"})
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
		c.JSON(http.StatusUnauthorized, gin.H{
			"error": err.Error(),
		})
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
		c.JSON(http.StatusUnauthorized, gin.H{
			"error": err.Error(),
		})
		return
	}

	var req models.CreateFavoriteRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"error":   "Invalid request body",
			"details": err.Error(),
		})
		return
	}

	// Check for duplicate
	isDuplicate, err := h.favoriteRepo.CheckDuplicateFavorite(userID, req.Location.Latitude, req.Location.Longitude)
	if err != nil {
		internalError(c, err, "")
		return
	}

	if isDuplicate {
		c.JSON(http.StatusConflict, gin.H{
			"error": "This location is already in your favorites",
		})
		return
	}

	if known, err := h.favoriteRepo.CountFavorites(userID); err != nil {
		internalError(c, err, "")
		return
	} else if known >= models.MaxFavorites {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Mehr als " + strconv.Itoa(models.MaxFavorites) + " Orte lassen sich nicht merken"})
		return
	}

	// Convert location to favorite
	favorite := req.Location.ToFavorite(&userID, req.Nickname)

	// Create favorite
	err = h.favoriteRepo.CreateFavorite(favorite)
	if err != nil {
		internalError(c, err, "")
		return
	}

	c.JSON(http.StatusCreated, favorite)
}

// GetFavorite retrieves a specific favorite by ID
// GET /api/favorites/:id
func (h *FavoritesHandler) GetFavorite(c *gin.Context) {
	userID, err := h.getUserID(c)
	if err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{
			"error": err.Error(),
		})
		return
	}

	favoriteID := c.Param("id")
	if favoriteID == "" {
		c.JSON(http.StatusBadRequest, gin.H{
			"error": "Favorite ID is required",
		})
		return
	}

	favorite, err := h.favoriteRepo.GetFavoriteByID(favoriteID, userID)
	if err != nil {
		internalError(c, err, "")
		return
	}

	if favorite == nil {
		c.JSON(http.StatusNotFound, gin.H{
			"error": "Favorite not found",
		})
		return
	}

	c.JSON(http.StatusOK, favorite)
}

// UpdateFavorite updates a favorite (e.g., nickname)
// PUT /api/favorites/:id
func (h *FavoritesHandler) UpdateFavorite(c *gin.Context) {
	userID, err := h.getUserID(c)
	if err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{
			"error": err.Error(),
		})
		return
	}

	favoriteID := c.Param("id")
	if favoriteID == "" {
		c.JSON(http.StatusBadRequest, gin.H{
			"error": "Favorite ID is required",
		})
		return
	}

	var updates models.UpdateFavoriteRequest
	if err := c.ShouldBindJSON(&updates); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"error":   "Invalid request body",
			"details": err.Error(),
		})
		return
	}

	err = h.favoriteRepo.UpdateFavorite(favoriteID, userID, &updates)
	if err != nil {
		if strings.Contains(err.Error(), "not found") {
			c.JSON(http.StatusNotFound, gin.H{
				"error": "Favorite not found",
			})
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
		c.JSON(http.StatusUnauthorized, gin.H{
			"error": err.Error(),
		})
		return
	}

	favoriteID := c.Param("id")
	if favoriteID == "" {
		c.JSON(http.StatusBadRequest, gin.H{
			"error": "Favorite ID is required",
		})
		return
	}

	err = h.favoriteRepo.DeleteFavorite(favoriteID, userID)
	if err != nil {
		if strings.Contains(err.Error(), "not found") {
			c.JSON(http.StatusNotFound, gin.H{
				"error": "Favorite not found",
			})
		} else {
			internalError(c, err, "")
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
		c.JSON(http.StatusUnauthorized, gin.H{
			"error": err.Error(),
		})
		return
	}

	// Parse query parameters
	latStr := c.Query("lat")
	lonStr := c.Query("lon")
	radiusStr := c.Query("radius")

	if latStr == "" || lonStr == "" {
		c.JSON(http.StatusBadRequest, gin.H{
			"error": "lat and lon query parameters are required",
		})
		return
	}

	lat, err := strconv.ParseFloat(latStr, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"error": "Invalid latitude value",
		})
		return
	}

	lon, err := strconv.ParseFloat(lonStr, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"error": "Invalid longitude value",
		})
		return
	}

	radius := 10.0 // Default radius in km
	if radiusStr != "" {
		radius, err = strconv.ParseFloat(radiusStr, 64)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{
				"error": "Invalid radius value",
			})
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
		c.JSON(http.StatusUnauthorized, gin.H{
			"error": err.Error(),
		})
		return
	}

	favoriteID := c.Param("id")
	if favoriteID == "" {
		c.JSON(http.StatusBadRequest, gin.H{
			"error": "Favorite ID is required",
		})
		return
	}

	err = h.favoriteRepo.SetDefaultFavorite(favoriteID, userID)
	if err != nil {
		if strings.Contains(err.Error(), "not found") {
			c.JSON(http.StatusNotFound, gin.H{
				"error": "Favorite not found",
			})
		} else {
			internalError(c, err, "")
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
		c.JSON(http.StatusUnauthorized, gin.H{
			"error": err.Error(),
		})
		return
	}

	favorite, err := h.favoriteRepo.GetPrimaryFavorite(userID)
	if err != nil {
		internalError(c, err, "")
		return
	}

	if favorite == nil {
		c.JSON(http.StatusNotFound, gin.H{
			"error": "No default favorite found",
		})
		return
	}

	c.JSON(http.StatusOK, favorite)
}
