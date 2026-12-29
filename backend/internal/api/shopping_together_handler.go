package api

import (
	"database/sql"
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
	"fulmio/backend/internal/services"
)

// shoppingTripNotifier tells the others on a list and returns whom it reached.
type shoppingTripNotifier func(trip services.ShoppingTrip, others []models.ShoppingListMember) []string

// SetTripNotifier connects the push messages. Without it trips only show in the list.
func (h *ShoppingListHandler) SetTripNotifier(tell shoppingTripNotifier) {
	h.tellAboutTrip = tell
}

// togetherError answers what the repository refused, everything else is a 5xx.
func togetherError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, repository.ErrListNotFound):
		refuse(c, http.StatusNotFound, "list_gone", "Diese Liste gibt es nicht mehr oder du bist kein Mitglied.")
	case errors.Is(err, repository.ErrTemplateNotFound):
		refuse(c, http.StatusNotFound, "template_gone", "Diese Vorlage gibt es nicht mehr.")
	case errors.Is(err, repository.ErrTooManyTemplates):
		refuse(c, http.StatusBadRequest, "too_many_templates", "Mehr Vorlagen passen nicht auf diese Liste. Lösche zuerst eine alte.")
	default:
		internalError(c, err, "")
	}
}

// PUT /api/shopping-lists/trip
func (h *ShoppingListHandler) SetTrip(c *gin.Context) {
	user, ok := h.requireShoppingListUser(c)
	if !ok {
		return
	}
	var req models.SetShoppingTripRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}

	result := models.ShoppingTripResult{Others: []string{}, Notified: []string{}}
	if req.Shopping {
		tell, err := h.repo.StartTrip(user, req.ListID)
		if err != nil {
			togetherError(c, err)
			return
		}
		others, err := h.repo.OtherMembers(user, req.ListID)
		if err != nil {
			togetherError(c, err)
			return
		}
		for _, member := range others {
			result.Others = append(result.Others, member.Username)
		}
		result.AlreadyTold = !tell
		if tell && len(others) > 0 && h.tellAboutTrip != nil {
			name, open, err := h.repo.ListSummary(user, req.ListID)
			if err != nil {
				togetherError(c, err)
				return
			}
			result.Notified = h.tellAboutTrip(services.ShoppingTrip{
				Shopper: user.Username, ListID: req.ListID, ListName: name, Open: open,
			}, others)
			// Nobody heard of it, so the next start may try again and must not claim otherwise
			if len(result.Notified) == 0 {
				if err := h.repo.ForgetTripMessage(user, req.ListID); err != nil {
					togetherError(c, err)
					return
				}
			}
		}
	} else if err := h.repo.EndTrip(user, req.ListID); err != nil {
		togetherError(c, err)
		return
	}

	shoppers, err := h.repo.Shoppers(user, req.ListID)
	if err != nil {
		togetherError(c, err)
		return
	}
	result.Shoppers = shoppers
	c.JSON(http.StatusOK, result)
}

// PUT /api/shopping-list/:id/unavailable
func (h *ShoppingListHandler) SetUnavailable(c *gin.Context) {
	user, ok := h.requireShoppingListUser(c)
	if !ok {
		return
	}
	var req models.SetUnavailableRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}
	item, err := h.repo.SetUnavailableForUser(user, c.Param("id"), req.Unavailable, req.Age())
	if errors.Is(err, sql.ErrNoRows) {
		c.JSON(http.StatusNotFound, gin.H{"error": "item not found"})
		return
	}
	if err != nil {
		internalError(c, err, "")
		return
	}
	c.JSON(http.StatusOK, item)
}

// GET /api/shopping-lists/templates?list_id=
func (h *ShoppingListHandler) GetTemplates(c *gin.Context) {
	user, ok := h.requireShoppingListUser(c)
	if !ok {
		return
	}
	templates, err := h.repo.Templates(user, c.Query("list_id"))
	if err != nil {
		togetherError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"templates": templates})
}

// PUT /api/shopping-lists/templates/:id
func (h *ShoppingListHandler) SaveTemplate(c *gin.Context) {
	user, ok := h.requireShoppingListUser(c)
	if !ok {
		return
	}
	id, err := uuid.Parse(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid id"})
		return
	}
	var req models.SaveShoppingTemplateRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}
	var wrong *models.TemplateError
	if err := req.Clean(); errors.As(err, &wrong) {
		refuseOver(c, wrong.Code, wrong.Limit, wrong.Text)
		return
	}
	saved, err := h.repo.SaveTemplate(user, id.String(), &req)
	if err != nil {
		togetherError(c, err)
		return
	}
	c.JSON(http.StatusOK, saved)
}

// DELETE /api/shopping-lists/templates/:id?list_id=
func (h *ShoppingListHandler) DeleteTemplate(c *gin.Context) {
	user, ok := h.requireShoppingListUser(c)
	if !ok {
		return
	}
	if err := h.repo.DeleteTemplate(user, c.Query("list_id"), c.Param("id")); err != nil {
		togetherError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// GET /api/shopping-lists/notifications
func (h *ShoppingListHandler) GetNotifications(c *gin.Context) {
	user, ok := h.requireShoppingListUser(c)
	if !ok {
		return
	}
	settings, err := h.repo.Notifications(user.ID)
	if err != nil {
		internalError(c, err, "")
		return
	}
	c.JSON(http.StatusOK, settings)
}

// PUT /api/shopping-lists/notifications
func (h *ShoppingListHandler) PutNotifications(c *gin.Context) {
	user, ok := h.requireShoppingListUser(c)
	if !ok {
		return
	}
	var settings models.ShoppingNotifications
	if err := c.ShouldBindJSON(&settings); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}
	if err := h.repo.SaveNotifications(user.ID, settings); err != nil {
		internalError(c, err, "")
		return
	}
	c.JSON(http.StatusOK, settings)
}
