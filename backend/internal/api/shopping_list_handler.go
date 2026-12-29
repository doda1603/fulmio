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
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return nil, false
	}
	user, ok := u.(*models.User)
	if !ok || user == nil {
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return nil, false
	}
	return user, true
}

func listGone(c *gin.Context) {
	refuse(c, http.StatusNotFound, "list_gone", "Diese Liste gibt es nicht mehr oder du bist kein Mitglied.")
}

// GET /api/shopping-list
func (h *ShoppingListHandler) ListItems(c *gin.Context) {
	user, ok := h.requireShoppingListUser(c)
	if !ok {
		return
	}

	items, err := h.repo.ListItemsForUser(user)
	if err != nil {
		internalError(c, err, "Die Einkaufsliste ist gerade nicht zu bekommen. Bitte später noch einmal.")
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
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}

	trimmedName := strings.TrimSpace(req.Name)
	if trimmedName == "" {
		fail(c, http.StatusBadRequest, "Der Artikel braucht einen Namen")
		return
	}
	req.Name = trimmedName

	if req.ID != "" {
		id, err := uuid.Parse(req.ID)
		if err != nil {
			fail(c, http.StatusBadRequest, "Ungültige Anfrage")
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
			listGone(c)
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
			internalError(c, err, "")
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
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	var req models.UpdateShoppingListItemRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	if req.Name != nil {
		trimmed := strings.TrimSpace(*req.Name)
		if trimmed == "" {
			fail(c, http.StatusBadRequest, "Der Artikel braucht einen Namen")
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
			fail(c, http.StatusNotFound, "Diesen Artikel gibt es nicht mehr")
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
			internalError(c, err, "")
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
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	var req models.SetPurchasedRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	item, err := h.repo.SetPurchasedForUser(user, id, req.IsPurchased, req.PurchaseAge())
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			fail(c, http.StatusNotFound, "Diesen Artikel gibt es nicht mehr")
			return
		}
		internalError(c, err, "")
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
			listGone(c)
			return
		}
		internalError(c, err, "Die Statistik ist gerade nicht zu bekommen. Bitte später noch einmal.")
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
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	if err := h.repo.DeleteItemForUser(user, id); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			fail(c, http.StatusNotFound, "Diesen Artikel gibt es nicht mehr")
			return
		}
		internalError(c, err, "Der Artikel ließ sich nicht löschen. Bitte später noch einmal.")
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
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	if len(req.ItemIDs) > repository.ShoppingMaxReorder {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	listID := c.Query("list_id")
	if err := h.repo.ReorderItems(c.Request.Context(), user, listID, req.ItemIDs); err != nil {
		if errors.Is(err, repository.ErrListNotFound) {
			listGone(c)
			return
		}
		internalError(c, err, "")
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
		internalError(c, err, "Die Einkaufsliste ist gerade nicht zu bekommen. Bitte später noch einmal.")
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
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	trimmedName := strings.TrimSpace(req.Name)
	if trimmedName == "" {
		fail(c, http.StatusBadRequest, "Die Liste braucht einen Namen")
		return
	}
	req.Name = trimmedName
	list, err := h.repo.CreateList(user, &req)
	if err != nil {
		if errors.Is(err, repository.ErrTooManyLists) {
			tooManyLists(c)
			return
		}
		internalError(c, err, "Die Liste ließ sich nicht anlegen. Bitte später noch einmal.")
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
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	list, err := h.repo.GetListWithMembers(user, listID)
	if err != nil {
		if errors.Is(err, repository.ErrListNotFound) {
			listGone(c)
			return
		}
		internalError(c, err, "Die Einkaufsliste ist gerade nicht zu bekommen. Bitte später noch einmal.")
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
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	var req models.UpdateShoppingListRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	list, err := h.repo.UpdateList(user, listID, &req)
	if err != nil {
		if errors.Is(err, repository.ErrListNotFound) {
			listGone(c)
			return
		}
		if errors.Is(err, repository.ErrNotListOwner) {
			fail(c, http.StatusForbidden, "Das kann nur, wem die Liste gehört")
			return
		}
		internalError(c, err, "Die Liste ließ sich nicht ändern. Bitte später noch einmal.")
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
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	if err := h.repo.DeleteList(user, listID); err != nil {
		if errors.Is(err, repository.ErrListNotFound) {
			listGone(c)
			return
		}
		if errors.Is(err, repository.ErrNotListOwner) {
			fail(c, http.StatusForbidden, "Das kann nur, wem die Liste gehört")
			return
		}
		internalError(c, err, "Die Liste ließ sich nicht löschen. Bitte später noch einmal.")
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
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	items, err := h.repo.ListItemsForList(user, listID)
	if err != nil {
		if errors.Is(err, repository.ErrListNotFound) {
			listGone(c)
			return
		}
		internalError(c, err, "Die Einkaufsliste ist gerade nicht zu bekommen. Bitte später noch einmal.")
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
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	resp, err := h.repo.GenerateShareCode(user, listID)
	if err != nil {
		if errors.Is(err, repository.ErrListNotFound) {
			listGone(c)
			return
		}
		if errors.Is(err, repository.ErrNotListOwner) {
			fail(c, http.StatusForbidden, "Das kann nur, wem die Liste gehört")
			return
		}
		internalError(c, err, "Der Einladungslink ließ sich nicht erstellen. Bitte später noch einmal.")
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
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	if err := h.repo.RevokeShareCode(user, listID); err != nil {
		if errors.Is(err, repository.ErrListNotFound) {
			listGone(c)
			return
		}
		if errors.Is(err, repository.ErrNotListOwner) {
			fail(c, http.StatusForbidden, "Das kann nur, wem die Liste gehört")
			return
		}
		internalError(c, err, "Der Einladungslink ließ sich nicht deaktivieren. Bitte später noch einmal.")
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// The code comes in the body, not in the path: paths end up in logs.
func shareCodeInput(c *gin.Context) (code string, ok bool) {
	var req models.JoinListRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return "", false
	}
	if code = strings.TrimSpace(req.ShareCode); code == "" {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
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
		internalError(c, err, "Der Beitritt hat nicht geklappt. Bitte später noch einmal.")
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
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	if err := h.repo.RemoveMember(user, listID, memberUserID); err != nil {
		if errors.Is(err, repository.ErrListNotFound) {
			listGone(c)
			return
		}
		if errors.Is(err, repository.ErrNotListOwner) {
			fail(c, http.StatusForbidden, "Das kann nur, wem die Liste gehört")
			return
		}
		internalError(c, err, "Die Person ließ sich nicht entfernen. Bitte später noch einmal.")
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
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	if err := h.repo.LeaveList(user, listID); err != nil {
		if errors.Is(err, repository.ErrListNotFound) {
			listGone(c)
			return
		}
		if errors.Is(err, repository.ErrOwnerCannotLeave) {
			fail(c, http.StatusBadRequest, "Eine eigene Liste lässt sich nur löschen, nicht verlassen")
			return
		}
		internalError(c, err, "Die Liste ließ sich nicht verlassen. Bitte später noch einmal.")
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}
