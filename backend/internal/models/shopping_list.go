package models

import "time"

// ShoppingList represents a shopping list that can be shared between users
type ShoppingList struct {
	ID        string    `json:"id" db:"id"`
	OwnerID   string    `json:"owner_id" db:"owner_id"`
	Name      string    `json:"name" db:"name"`
	ShareCode *string   `json:"share_code,omitempty" db:"share_code"`
	CreatedAt time.Time `json:"created_at" db:"created_at"`
	UpdatedAt time.Time `json:"updated_at" db:"updated_at"`
}

// ShoppingListShare represents a share relationship between a list and a user
type ShoppingListShare struct {
	ID        string    `json:"id" db:"id"`
	ListID    string    `json:"list_id" db:"list_id"`
	UserID    string    `json:"user_id" db:"user_id"`
	InvitedBy string    `json:"invited_by" db:"invited_by"`
	CreatedAt time.Time `json:"created_at" db:"created_at"`
}

// ShoppingListWithMembers extends ShoppingList with member info for API responses
type ShoppingListWithMembers struct {
	ShoppingList
	IsOwner bool                 `json:"is_owner"`
	Members []ShoppingListMember `json:"members"`
	// OpenCount is how many items are still to buy.
	OpenCount int `json:"open_count"`
}

// ShoppingListMember represents a member of a shared list
type ShoppingListMember struct {
	UserID   string    `json:"user_id" db:"user_id"`
	Username string    `json:"username" db:"username"`
	IsOwner  bool      `json:"is_owner" db:"is_owner"`
	JoinedAt time.Time `json:"joined_at" db:"joined_at"`
}

type ShoppingListItem struct {
	ID            string  `json:"id" db:"id"`
	ListID        string  `json:"list_id" db:"list_id"`
	UserID        *string `json:"user_id,omitempty" db:"user_id"`
	Name          string  `json:"name" db:"name"`
	Quantity      *string `json:"quantity,omitempty" db:"quantity"`
	Category      *string `json:"category,omitempty" db:"category"`
	CreatedBy     *string `json:"created_by,omitempty" db:"created_by"`
	CreatedByName *string `json:"created_by_name,omitempty" db:"created_by_name"`
	IsPurchased   bool    `json:"is_purchased" db:"is_purchased"`
	SortOrder     int     `json:"sort_order" db:"sort_order"`
	PurchaseCount int     `json:"purchase_count" db:"purchase_count"`
	// UnavailableAt is when the store last did not have the item, nil once it was bought.
	UnavailableAt *time.Time `json:"unavailable_at,omitempty" db:"unavailable_at"`
	CreatedAt     time.Time  `json:"created_at" db:"created_at"`
	UpdatedAt     time.Time  `json:"updated_at" db:"updated_at"`
}

type CreateShoppingListRequest struct {
	Name string `json:"name" binding:"required"`
}

type UpdateShoppingListRequest struct {
	Name *string `json:"name"`
}

type CreateShoppingListItemRequest struct {
	// ID is chosen by the app (a UUID), so that sending the same item again after a lost
	// answer finds the first one instead of failing as a duplicate. Empty: the server picks one.
	ID       string  `json:"id"`
	ListID   string  `json:"list_id"`
	Name     string  `json:"name" binding:"required"`
	Quantity *string `json:"quantity"`
	Category *string `json:"category"`
}

type UpdateShoppingListItemRequest struct {
	Name     *string `json:"name"`
	Quantity *string `json:"quantity"`
	Category *string `json:"category"`
}

type SetPurchasedRequest struct {
	IsPurchased bool `json:"is_purchased"`
	// AgeSeconds tells how long ago the item was checked off: without reception in the store the
	// app sends it much later. An age instead of a time, so a wrong clock on the phone does no harm.
	AgeSeconds int64 `json:"age_seconds"`
}

// maxPurchaseAge is how far back a purchase can be dated.
const maxPurchaseAge = 30 * 24 * 60 * 60

// PurchaseAge is the age in seconds within sensible limits, 0 for "just now".
func (r SetPurchasedRequest) PurchaseAge() int64 {
	return clampAge(r.AgeSeconds)
}

func clampAge(seconds int64) int64 {
	return min(max(seconds, 0), maxPurchaseAge)
}

// ShoppingPurchaseEvent records who checked an item off and when. It outlives the item,
// so the statistics survive clearing the purchased items.
type ShoppingPurchaseEvent struct {
	Name            string    `json:"name" db:"name"`
	Category        *string   `json:"category,omitempty" db:"category"`
	PurchasedBy     string    `json:"purchased_by" db:"purchased_by"`
	PurchasedByName string    `json:"purchased_by_name" db:"purchased_by_name"`
	PurchasedAt     time.Time `json:"purchased_at" db:"purchased_at"`
}

type ReorderItemsRequest struct {
	ItemIDs []string `json:"item_ids" binding:"required"`
}

type ShareListResponse struct {
	ShareCode string `json:"share_code"`
	ShareURL  string `json:"share_url"`
}

// ListInvitation says where an invitation link leads, before somebody follows it.
type ListInvitation struct {
	Name        string `json:"name" db:"name"`
	OwnerName   string `json:"owner_name" db:"owner_name"`
	MemberCount int    `json:"member_count" db:"member_count"`
	// ListID only for somebody who is in already
	ListID string `json:"list_id" db:"list_id"`
}

type JoinListRequest struct {
	ShareCode string `json:"share_code" binding:"required"`
}
