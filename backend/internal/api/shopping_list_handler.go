package api

import (
	"database/sql"
	"errors"
	"fmt"
	"log"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
)

type ShoppingListHandler struct {
	repo          *repository.ShoppingListRepository
	tellAboutTrip shoppingTripNotifier
}

func NewShoppingListHandler(repo *repository.ShoppingListRepository) *ShoppingListHandler {
	return &ShoppingListHandler{repo: repo}
}

func (h *ShoppingListHandler) requireShoppingListUser(c *gin.Context) (*models.User, bool) {
	u, ok := c.Get("user")
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "not authenticated"})
		return nil, false
	}
	user, ok := u.(*models.User)
	if !ok || user == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "invalid user context"})
		return nil, false
	}
	return user, true
}

// GET /api/shopping-list
func (h *ShoppingListHandler) ListItems(c *gin.Context) {
	user, ok := h.requireShoppingListUser(c)
	if !ok {
		return
	}

	items, err := h.repo.ListItemsForUser(user)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to fetch shopping list"})
		return
	}

	c.JSON(http.StatusOK, h.listState(user, "", items))
}

// listState is what the page polls: the items and who is out shopping for them.
func (h *ShoppingListHandler) listState(user *models.User, listID string, items []models.ShoppingListItem) gin.H {
	shoppers, err := h.repo.Shoppers(user, listID)
	if err != nil {
		// The items are what counts, the list works without the rest
		log.Printf("[ShoppingList] shoppers of %q: %v", listID, err)
		shoppers = []models.ShoppingShopper{}
	}
	return gin.H{"items": items, "shoppers": shoppers}
}

// POST /api/shopping-list
func (h *ShoppingListHandler) CreateItem(c *gin.Context) {
	user, ok := h.requireShoppingListUser(c)
	if !ok {
		return
	}

	var req models.CreateShoppingListItemRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}

	trimmedName := strings.TrimSpace(req.Name)
	if trimmedName == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "name cannot be empty"})
		return
	}
	req.Name = trimmedName

	if req.ID != "" {
		id, err := uuid.Parse(req.ID)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid id"})
			return
		}
		req.ID = id.String()
	}

	if req.Quantity != nil {
		trimmedQuantity := strings.TrimSpace(*req.Quantity)
		if trimmedQuantity == "" {
			req.Quantity = nil
		} else {
			req.Quantity = &trimmedQuantity
		}
	}

	item, err := h.repo.CreateItemForUser(user, &req)
	if err != nil {
		switch {
		case errors.Is(err, repository.ErrListNotFound):
			c.JSON(http.StatusNotFound, gin.H{"error": "list not found"})
			return
		case errors.Is(err, repository.ErrDuplicateActive):
			refuse(c, http.StatusConflict, "item_open", "Artikel existiert bereits in der aktuellen Einkaufsliste.")
			return
		case errors.Is(err, repository.ErrDuplicatePurchased):
			refuse(c, http.StatusConflict, "item_done", "Artikel existiert bereits unter den erledigten. Bitte über 'Wieder aktivieren' reaktivieren.")
			return
		case errors.Is(err, repository.ErrTooManyItems):
			refuseOver(c, "too_many_items", models.MaxShoppingItems, fmt.Sprintf("Mehr als %d Artikel passen nicht auf eine Liste. Lösch erst die erledigten.", models.MaxShoppingItems))
			return
		default:
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to create item"})
			return
		}
	}

	c.JSON(http.StatusCreated, item)
}

// PUT /api/shopping-list/:id
func (h *ShoppingListHandler) UpdateItem(c *gin.Context) {
	user, ok := h.requireShoppingListUser(c)
	if !ok {
		return
	}
	id := c.Param("id")
	if id == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "id is required"})
		return
	}
	var req models.UpdateShoppingListItemRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}
	if req.Name != nil {
		trimmed := strings.TrimSpace(*req.Name)
		if trimmed == "" {
			c.JSON(http.StatusBadRequest, gin.H{"error": "name cannot be empty"})
			return
		}
		req.Name = &trimmed
	}
	if req.Quantity != nil {
		// Empty clears the quantity, only a missing one leaves it alone
		trimmed := strings.TrimSpace(*req.Quantity)
		req.Quantity = &trimmed
	}
	item, err := h.repo.UpdateItemForUser(user, id, &req)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			c.JSON(http.StatusNotFound, gin.H{"error": "item not found"})
			return
		}
		switch {
		case errors.Is(err, repository.ErrDuplicateActive):
			refuse(c, http.StatusConflict, "item_name_open", "Ein anderer Eintrag mit diesem Namen existiert bereits in der aktuellen Einkaufsliste.")
			return
		case errors.Is(err, repository.ErrDuplicatePurchased):
			refuse(c, http.StatusConflict, "item_name_done", "Ein anderer Eintrag mit diesem Namen existiert bereits unter den erledigten. Bitte den vorhandenen Eintrag wieder aktivieren.")
			return
		default:
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to update item"})
			return
		}
	}
	c.JSON(http.StatusOK, item)
}

// PUT /api/shopping-list/:id/purchased
func (h *ShoppingListHandler) SetPurchased(c *gin.Context) {
	user, ok := h.requireShoppingListUser(c)
	if !ok {
		return
	}
	id := c.Param("id")
	if id == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "id is required"})
		return
	}
	var req models.SetPurchasedRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}
	item, err := h.repo.SetPurchasedForUser(user, id, req.IsPurchased, req.PurchaseAge())
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			c.JSON(http.StatusNotFound, gin.H{"error": "item not found"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to update item"})
		return
	}
	c.JSON(http.StatusOK, item)
}

// GET /api/shopping-list/stats?list_id=
func (h *ShoppingListHandler) PurchaseStats(c *gin.Context) {
	user, ok := h.requireShoppingListUser(c)
	if !ok {
		return
	}
	events, err := h.repo.PurchaseEvents(user, c.Query("list_id"))
	if err != nil {
		if errors.Is(err, repository.ErrListNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "list not found"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to fetch statistics"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"events": events})
}

// DELETE /api/shopping-list/:id
func (h *ShoppingListHandler) DeleteItem(c *gin.Context) {
	user, ok := h.requireShoppingListUser(c)
	if !ok {
		return
	}
	id := c.Param("id")
	if id == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "id is required"})
		return
	}
	if err := h.repo.DeleteItemForUser(user, id); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			c.JSON(http.StatusNotFound, gin.H{"error": "item not found"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to delete item"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// PUT /api/shopping-list/reorder
func (h *ShoppingListHandler) ReorderItems(c *gin.Context) {
	user, ok := h.requireShoppingListUser(c)
	if !ok {
		return
	}
	var req models.ReorderItemsRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}
	if len(req.ItemIDs) > repository.ShoppingMaxReorder {
		c.JSON(http.StatusBadRequest, gin.H{"error": "too many items"})
		return
	}
	listID := c.Query("list_id")
	if err := h.repo.ReorderItems(c.Request.Context(), user, listID, req.ItemIDs); err != nil {
		if errors.Is(err, repository.ErrListNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "list not found"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to reorder items"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// ============ Lists CRUD ============

// GET /api/shopping-lists
func (h *ShoppingListHandler) GetLists(c *gin.Context) {
	user, ok := h.requireShoppingListUser(c)
	if !ok {
		return
	}
	lists, err := h.repo.GetListsForUser(user)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to fetch lists"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"lists": lists})
}

func tooManyLists(c *gin.Context) {
	refuseOver(c, "too_many_lists", models.MaxShoppingLists, fmt.Sprintf("Mehr als %d Listen gehen nicht. Lösch oder verlass erst eine andere.", models.MaxShoppingLists))
}

// POST /api/shopping-lists
func (h *ShoppingListHandler) CreateList(c *gin.Context) {
	user, ok := h.requireShoppingListUser(c)
	if !ok {
		return
	}
	var req models.CreateShoppingListRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}
	trimmedName := strings.TrimSpace(req.Name)
	if trimmedName == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "name cannot be empty"})
		return
	}
	req.Name = trimmedName
	list, err := h.repo.CreateList(user, &req)
	if err != nil {
		if errors.Is(err, repository.ErrTooManyLists) {
			tooManyLists(c)
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to create list"})
		return
	}
	c.JSON(http.StatusCreated, list)
}

// GET /api/shopping-lists/:listId
func (h *ShoppingListHandler) GetList(c *gin.Context) {
	user, ok := h.requireShoppingListUser(c)
	if !ok {
		return
	}
	listID := c.Param("listId")
	if listID == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "listId is required"})
		return
	}
	list, err := h.repo.GetListWithMembers(user, listID)
	if err != nil {
		if errors.Is(err, repository.ErrListNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "list not found"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to fetch list"})
		return
	}
	c.JSON(http.StatusOK, list)
}

// PUT /api/shopping-lists/:listId
func (h *ShoppingListHandler) UpdateList(c *gin.Context) {
	user, ok := h.requireShoppingListUser(c)
	if !ok {
		return
	}
	listID := c.Param("listId")
	if listID == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "listId is required"})
		return
	}
	var req models.UpdateShoppingListRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}
	list, err := h.repo.UpdateList(user, listID, &req)
	if err != nil {
		if errors.Is(err, repository.ErrListNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "list not found"})
			return
		}
		if errors.Is(err, repository.ErrNotListOwner) {
			c.JSON(http.StatusForbidden, gin.H{"error": "only owner can update list"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to update list"})
		return
	}
	c.JSON(http.StatusOK, list)
}

// DELETE /api/shopping-lists/:listId
func (h *ShoppingListHandler) DeleteList(c *gin.Context) {
	user, ok := h.requireShoppingListUser(c)
	if !ok {
		return
	}
	listID := c.Param("listId")
	if listID == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "listId is required"})
		return
	}
	if err := h.repo.DeleteList(user, listID); err != nil {
		if errors.Is(err, repository.ErrListNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "list not found"})
			return
		}
		if errors.Is(err, repository.ErrNotListOwner) {
			c.JSON(http.StatusForbidden, gin.H{"error": "only owner can delete list"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to delete list"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// GET /api/shopping-lists/:listId/items
func (h *ShoppingListHandler) GetListItems(c *gin.Context) {
	user, ok := h.requireShoppingListUser(c)
	if !ok {
		return
	}
	listID := c.Param("listId")
	if listID == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "listId is required"})
		return
	}
	items, err := h.repo.ListItemsForList(user, listID)
	if err != nil {
		if errors.Is(err, repository.ErrListNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "list not found"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to fetch items"})
		return
	}
	c.JSON(http.StatusOK, h.listState(user, listID, items))
}

// ============ Sharing ============

// POST /api/shopping-lists/:listId/share
func (h *ShoppingListHandler) GenerateShareCode(c *gin.Context) {
	user, ok := h.requireShoppingListUser(c)
	if !ok {
		return
	}
	listID := c.Param("listId")
	if listID == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "listId is required"})
		return
	}
	resp, err := h.repo.GenerateShareCode(user, listID)
	if err != nil {
		if errors.Is(err, repository.ErrListNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "list not found"})
			return
		}
		if errors.Is(err, repository.ErrNotListOwner) {
			c.JSON(http.StatusForbidden, gin.H{"error": "only owner can share list"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to generate share code"})
		return
	}
	c.JSON(http.StatusOK, resp)
}

// DELETE /api/shopping-lists/:listId/share
func (h *ShoppingListHandler) RevokeShareCode(c *gin.Context) {
	user, ok := h.requireShoppingListUser(c)
	if !ok {
		return
	}
	listID := c.Param("listId")
	if listID == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "listId is required"})
		return
	}
	if err := h.repo.RevokeShareCode(user, listID); err != nil {
		if errors.Is(err, repository.ErrListNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "list not found"})
			return
		}
		if errors.Is(err, repository.ErrNotListOwner) {
			c.JSON(http.StatusForbidden, gin.H{"error": "only owner can revoke share"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to revoke share code"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// The code comes in the body, not in the path: paths end up in logs.
func shareCodeInput(c *gin.Context) (code string, ok bool) {
	var req models.JoinListRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return "", false
	}
	if code = strings.TrimSpace(req.ShareCode); code == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "share_code is required"})
		return "", false
	}
	return code, true
}

// Invitation says which list a link belongs to. Opening one must not be enough to
// join: whoever is in sees the names of the others.
// POST /api/shopping-lists/invitation
func (h *ShoppingListHandler) Invitation(c *gin.Context) {
	user, ok := h.requireShoppingListUser(c)
	if !ok {
		return
	}
	code, ok := shareCodeInput(c)
	if !ok {
		return
	}
	invitation, err := h.repo.Invitation(user, code)
	if errors.Is(err, repository.ErrInvalidShareCode) {
		refuse(c, http.StatusNotFound, "list_link_invalid", "Ungültiger oder abgelaufener Einladungslink")
		return
	}
	if err != nil {
		internalError(c, err, "")
		return
	}
	c.JSON(http.StatusOK, invitation)
}

// POST /api/shopping-lists/join
func (h *ShoppingListHandler) JoinList(c *gin.Context) {
	user, ok := h.requireShoppingListUser(c)
	if !ok {
		return
	}
	code, ok := shareCodeInput(c)
	if !ok {
		return
	}
	list, err := h.repo.JoinListByCode(user, code)
	if err != nil {
		if errors.Is(err, repository.ErrTooManyLists) {
			tooManyLists(c)
			return
		}
		if errors.Is(err, repository.ErrInvalidShareCode) {
			refuse(c, http.StatusNotFound, "list_link_invalid", "Ungültiger oder abgelaufener Einladungslink")
			return
		}
		if errors.Is(err, repository.ErrAlreadyMember) {
			refuse(c, http.StatusConflict, "list_member_already", "Du bist bereits Mitglied dieser Liste")
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to join list"})
		return
	}
	c.JSON(http.StatusOK, list)
}

// DELETE /api/shopping-lists/:listId/members/:userId
func (h *ShoppingListHandler) RemoveMember(c *gin.Context) {
	user, ok := h.requireShoppingListUser(c)
	if !ok {
		return
	}
	listID := c.Param("listId")
	memberUserID := c.Param("userId")
	if listID == "" || memberUserID == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "listId and userId are required"})
		return
	}
	if err := h.repo.RemoveMember(user, listID, memberUserID); err != nil {
		if errors.Is(err, repository.ErrListNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "list not found"})
			return
		}
		if errors.Is(err, repository.ErrNotListOwner) {
			c.JSON(http.StatusForbidden, gin.H{"error": "only owner can remove members"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to remove member"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// POST /api/shopping-lists/:listId/leave
func (h *ShoppingListHandler) LeaveList(c *gin.Context) {
	user, ok := h.requireShoppingListUser(c)
	if !ok {
		return
	}
	listID := c.Param("listId")
	if listID == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "listId is required"})
		return
	}
	if err := h.repo.LeaveList(user, listID); err != nil {
		if errors.Is(err, repository.ErrListNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "list not found"})
			return
		}
		if errors.Is(err, repository.ErrOwnerCannotLeave) {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		internalError(c, err, "")
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}
