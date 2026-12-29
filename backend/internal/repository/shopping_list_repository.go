package repository

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"log"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jmoiron/sqlx"

	"fulmio/backend/internal/models"
)

type ShoppingListRepository struct {
	db *sqlx.DB
}

func NewShoppingListRepository(db *sqlx.DB) *ShoppingListRepository {
	return &ShoppingListRepository{db: db}
}

// Sentinel errors for duplicate handling
var (
	ErrDuplicateActive    = errors.New("duplicate item exists in active list")
	ErrDuplicatePurchased = errors.New("duplicate item exists in purchased list")
	ErrListNotFound       = errors.New("shopping list not found")
	ErrOwnerCannotLeave   = errors.New("owner cannot leave their own list")
	ErrNotListOwner       = errors.New("only list owner can perform this action")
	ErrAlreadyMember      = errors.New("user is already a member of this list")
	ErrInvalidShareCode   = errors.New("invalid or expired share code")
	ErrTooManyLists       = errors.New("account has reached the limit of shopping lists")
	ErrTooManyItems       = errors.New("shopping list has reached the limit of items")
)

func (r *ShoppingListRepository) EnsureSchema() error {
	// Create shopping_lists table
	if _, err := r.db.Exec(`CREATE TABLE IF NOT EXISTS shopping_lists (
		id CHAR(36) PRIMARY KEY,
		owner_id CHAR(36) NOT NULL,
		name VARCHAR(255) NOT NULL,
		share_code VARCHAR(32) NULL UNIQUE,
		created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
		updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
		INDEX idx_shopping_lists_owner (owner_id),
		INDEX idx_shopping_lists_share_code (share_code)
	)`); err != nil {
		return fmt.Errorf("failed to create shopping_lists table: %w", err)
	}

	// Create shopping_list_shares table
	if _, err := r.db.Exec(`CREATE TABLE IF NOT EXISTS shopping_list_shares (
		id CHAR(36) PRIMARY KEY,
		list_id CHAR(36) NOT NULL,
		user_id CHAR(36) NOT NULL,
		invited_by CHAR(36) NOT NULL,
		created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
		UNIQUE KEY unique_list_user (list_id, user_id),
		INDEX idx_shopping_list_shares_list (list_id),
		INDEX idx_shopping_list_shares_user (user_id)
	)`); err != nil {
		return fmt.Errorf("failed to create shopping_list_shares table: %w", err)
	}

	// Ensure shopping_list_items has list_id and sort_order columns
	createTableQuery := `CREATE TABLE IF NOT EXISTS shopping_list_items (
		id CHAR(36) PRIMARY KEY,
		list_id CHAR(36) NULL,
		user_id CHAR(36) NULL,
		name VARCHAR(255) NOT NULL,
		quantity VARCHAR(100) NULL,
		is_purchased BOOLEAN NOT NULL DEFAULT FALSE,
		sort_order INT NOT NULL DEFAULT 0,
		created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
		updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
	)`
	if _, err := r.db.Exec(createTableQuery); err != nil {
		return fmt.Errorf("failed to ensure shopping_list_items schema: %w", err)
	}

	// Add list_id column if not exists
	r.addColumnIfNotExists("shopping_list_items", "list_id", "CHAR(36) NULL")

	// Add sort_order column if not exists
	r.addColumnIfNotExists("shopping_list_items", "sort_order", "INT NOT NULL DEFAULT 0")

	// Category (aisle), creator and purchase frequency for grouping and suggestions
	r.addColumnIfNotExists("shopping_list_items", "category", "VARCHAR(32) NULL")
	r.addColumnIfNotExists("shopping_list_items", "created_by", "CHAR(36) NULL")
	r.addColumnIfNotExists("shopping_list_items", "purchase_count", "INT NOT NULL DEFAULT 0")

	// Every read selects this one, so a failure here must not go unnoticed
	if err := r.addColumnIfNotExists("shopping_list_items", "unavailable_at", "TIMESTAMP NULL"); err != nil {
		return err
	}

	// Create index on list_id
	if _, err := r.db.Exec(`CREATE INDEX IF NOT EXISTS idx_shopping_list_items_list ON shopping_list_items (list_id)`); err != nil {
		lowerErr := strings.ToLower(err.Error())
		if !strings.Contains(lowerErr, "duplicate") && !strings.Contains(lowerErr, "exists") {
			// Ignore duplicate index errors
		}
	}

	// Ensure user_id index exists
	if _, err := r.db.Exec(`CREATE INDEX IF NOT EXISTS idx_shopping_list_user_id ON shopping_list_items (user_id)`); err != nil {
		lowerErr := strings.ToLower(err.Error())
		if !strings.Contains(lowerErr, "duplicate") && !strings.Contains(lowerErr, "exists") {
			// Ignore duplicate index errors
		}
	}

	// Purchase log for the statistics. It has no foreign key to the items on purpose:
	// clearing the purchased items must not wipe who bought what.
	if _, err := r.db.Exec(`CREATE TABLE IF NOT EXISTS shopping_purchase_events (
		id CHAR(36) PRIMARY KEY,
		item_id CHAR(36) NOT NULL,
		list_id CHAR(36) NULL,
		owner_user_id CHAR(36) NULL,
		name VARCHAR(255) NOT NULL,
		category VARCHAR(32) NULL,
		purchased_by CHAR(36) NOT NULL,
		purchased_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
		INDEX idx_shopping_purchase_events_list (list_id, purchased_at),
		INDEX idx_shopping_purchase_events_owner (owner_user_id, purchased_at),
		INDEX idx_shopping_purchase_events_item (item_id, purchased_at)
	)`); err != nil {
		return fmt.Errorf("failed to create shopping_purchase_events table: %w", err)
	}

	// Fix collation to match users table (utf8mb4_unicode_ci)
	for _, tbl := range []string{"shopping_lists", "shopping_list_shares", "shopping_list_items", "shopping_purchase_events"} {
		r.db.Exec(fmt.Sprintf(`ALTER TABLE %s CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`, tbl))
	}

	return r.ensureTogetherSchema()
}

// addColumnIfNotExists looks only at this database: another one on the same server may
// already have the column.
func (r *ShoppingListRepository) addColumnIfNotExists(table, column, definition string) error {
	var cnt int
	if err := r.db.Get(&cnt, `SELECT COUNT(*) FROM information_schema.COLUMNS
		WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`, table, column); err != nil {
		return fmt.Errorf("failed to check column %s.%s: %w", table, column, err)
	}
	if cnt > 0 {
		return nil
	}
	if _, err := r.db.Exec(fmt.Sprintf(`ALTER TABLE %s ADD COLUMN %s %s`, table, column, definition)); err != nil {
		return fmt.Errorf("failed to add column %s.%s: %w", table, column, err)
	}
	return nil
}

func generateShareCode() string {
	bytes := make([]byte, 8)
	rand.Read(bytes)
	return hex.EncodeToString(bytes)
}

// ============ List CRUD ============

// roomForList says whether an account may have one more list.
func (r *ShoppingListRepository) roomForList(userID string) error {
	var count int
	if err := r.db.Get(&count, `SELECT (SELECT COUNT(*) FROM shopping_lists WHERE owner_id = ?) + (SELECT COUNT(*) FROM shopping_list_shares WHERE user_id = ?)`, userID, userID); err != nil {
		return fmt.Errorf("failed to count lists: %w", err)
	}
	if count >= models.MaxShoppingLists {
		return ErrTooManyLists
	}
	return nil
}

func (r *ShoppingListRepository) CreateList(user *models.User, req *models.CreateShoppingListRequest) (*models.ShoppingList, error) {
	if err := r.roomForList(user.ID); err != nil {
		return nil, err
	}
	list := &models.ShoppingList{
		ID:        uuid.New().String(),
		OwnerID:   user.ID,
		Name:      strings.TrimSpace(req.Name),
		CreatedAt: time.Now(),
		UpdatedAt: time.Now(),
	}

	query := `INSERT INTO shopping_lists (id, owner_id, name, created_at, updated_at)
		VALUES (:id, :owner_id, :name, :created_at, :updated_at)`
	if _, err := r.db.NamedExec(query, list); err != nil {
		return nil, fmt.Errorf("failed to create shopping list: %w", err)
	}
	return list, nil
}

func (r *ShoppingListRepository) GetListsForUser(user *models.User) ([]models.ShoppingListWithMembers, error) {
	// Get lists where user is owner OR is a shared member
	query := `
		SELECT DISTINCT l.id, l.owner_id, l.name, l.share_code, l.created_at, l.updated_at
		FROM shopping_lists l
		LEFT JOIN shopping_list_shares s ON l.id = s.list_id
		WHERE l.owner_id = ? OR s.user_id = ?
		ORDER BY l.created_at DESC
	`
	var lists []models.ShoppingList
	if err := r.db.Select(&lists, query, user.ID, user.ID); err != nil {
		return nil, fmt.Errorf("failed to get lists: %w", err)
	}

	ids := make([]string, len(lists))
	for i, list := range lists {
		ids[i] = list.ID
	}
	open, err := r.openCounts(ids)
	if err != nil {
		return nil, err
	}

	result := make([]models.ShoppingListWithMembers, 0, len(lists))
	for _, list := range lists {
		members, err := r.GetListMembers(list.ID)
		if err != nil {
			log.Printf("[ShoppingList] GetListMembers failed for list %s: %v", list.ID, err)
		}
		result = append(result, models.ShoppingListWithMembers{
			ShoppingList: list,
			IsOwner:      list.OwnerID == user.ID,
			Members:      members,
			OpenCount:    open[list.ID],
		})
	}
	return result, nil
}

func (r *ShoppingListRepository) GetList(listID string) (*models.ShoppingList, error) {
	var list models.ShoppingList
	query := `SELECT id, owner_id, name, share_code, created_at, updated_at FROM shopping_lists WHERE id = ?`
	if err := r.db.Get(&list, query, listID); err != nil {
		if err == sql.ErrNoRows {
			return nil, ErrListNotFound
		}
		return nil, fmt.Errorf("failed to get list: %w", err)
	}
	return &list, nil
}

func (r *ShoppingListRepository) GetListWithMembers(user *models.User, listID string) (*models.ShoppingListWithMembers, error) {
	list, err := r.GetList(listID)
	if err != nil {
		return nil, err
	}

	// Check if user has access
	if !r.UserHasAccessToList(user.ID, listID) {
		return nil, ErrListNotFound
	}

	members, _ := r.GetListMembers(listID)
	return &models.ShoppingListWithMembers{
		ShoppingList: *list,
		IsOwner:      list.OwnerID == user.ID,
		Members:      members,
	}, nil
}

func (r *ShoppingListRepository) UpdateList(user *models.User, listID string, req *models.UpdateShoppingListRequest) (*models.ShoppingList, error) {
	list, err := r.GetList(listID)
	if err != nil {
		return nil, err
	}
	if list.OwnerID != user.ID {
		return nil, ErrNotListOwner
	}

	if req.Name != nil {
		trimmed := strings.TrimSpace(*req.Name)
		if trimmed != "" {
			if _, err := r.db.Exec(`UPDATE shopping_lists SET name = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, trimmed, listID); err != nil {
				return nil, fmt.Errorf("failed to update list: %w", err)
			}
		}
	}
	return r.GetList(listID)
}

func (r *ShoppingListRepository) DeleteList(user *models.User, listID string) error {
	list, err := r.GetList(listID)
	if err != nil {
		return err
	}
	if list.OwnerID != user.ID {
		return ErrNotListOwner
	}

	// Delete items, purchase log, shares, then list
	r.db.Exec(`DELETE FROM shopping_list_items WHERE list_id = ?`, listID)
	r.db.Exec(`DELETE FROM shopping_purchase_events WHERE list_id = ?`, listID)
	r.db.Exec(`DELETE FROM shopping_list_shares WHERE list_id = ?`, listID)
	r.deleteScope(listID)
	if _, err := r.db.Exec(`DELETE FROM shopping_lists WHERE id = ?`, listID); err != nil {
		return fmt.Errorf("failed to delete list: %w", err)
	}
	return nil
}

// ============ Sharing ============

func (r *ShoppingListRepository) GenerateShareCode(user *models.User, listID string) (*models.ShareListResponse, error) {
	list, err := r.GetList(listID)
	if err != nil {
		return nil, err
	}
	if list.OwnerID != user.ID {
		return nil, ErrNotListOwner
	}

	code := generateShareCode()
	if _, err := r.db.Exec(`UPDATE shopping_lists SET share_code = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, code, listID); err != nil {
		return nil, fmt.Errorf("failed to generate share code: %w", err)
	}

	return &models.ShareListResponse{
		ShareCode: code,
		ShareURL:  fmt.Sprintf("/shopping-list/join/%s", code),
	}, nil
}

// Invitation looks up a code without following it.
func (r *ShoppingListRepository) Invitation(user *models.User, code string) (*models.ListInvitation, error) {
	var invitation models.ListInvitation
	err := r.db.Get(&invitation, `SELECT l.name, COALESCE(u.username, '') AS owner_name,
			1 + (SELECT COUNT(*) FROM shopping_list_shares s WHERE s.list_id = l.id) AS member_count,
			IF(l.owner_id = ? OR EXISTS (SELECT 1 FROM shopping_list_shares s WHERE s.list_id = l.id AND s.user_id = ?), l.id, '') AS list_id
		FROM shopping_lists l LEFT JOIN users u ON u.id = l.owner_id WHERE l.share_code = ?`, user.ID, user.ID, code)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrInvalidShareCode
	}
	if err != nil {
		return nil, fmt.Errorf("failed to look up invitation: %w", err)
	}
	return &invitation, nil
}

func (r *ShoppingListRepository) JoinListByCode(user *models.User, code string) (*models.ShoppingListWithMembers, error) {
	var list models.ShoppingList
	query := `SELECT id, owner_id, name, share_code, created_at, updated_at FROM shopping_lists WHERE share_code = ?`
	if err := r.db.Get(&list, query, code); err != nil {
		if err == sql.ErrNoRows {
			return nil, ErrInvalidShareCode
		}
		return nil, fmt.Errorf("failed to find list: %w", err)
	}

	// Check if user is already owner
	if list.OwnerID == user.ID {
		return nil, ErrAlreadyMember
	}

	// Check if user is already a member
	var cnt int
	if err := r.db.Get(&cnt, `SELECT COUNT(*) FROM shopping_list_shares WHERE list_id = ? AND user_id = ?`, list.ID, user.ID); err == nil && cnt > 0 {
		return nil, ErrAlreadyMember
	}

	if err := r.roomForList(user.ID); err != nil {
		return nil, err
	}

	// Add user as member
	share := &models.ShoppingListShare{
		ID:        uuid.New().String(),
		ListID:    list.ID,
		UserID:    user.ID,
		InvitedBy: list.OwnerID,
		CreatedAt: time.Now(),
	}
	if _, err := r.db.NamedExec(`INSERT INTO shopping_list_shares (id, list_id, user_id, invited_by, created_at) VALUES (:id, :list_id, :user_id, :invited_by, :created_at)`, share); err != nil {
		return nil, fmt.Errorf("failed to join list: %w", err)
	}

	members, _ := r.GetListMembers(list.ID)
	return &models.ShoppingListWithMembers{
		ShoppingList: list,
		IsOwner:      false,
		Members:      members,
	}, nil
}

func (r *ShoppingListRepository) RemoveMember(user *models.User, listID, memberUserID string) error {
	list, err := r.GetList(listID)
	if err != nil {
		return err
	}
	if list.OwnerID != user.ID {
		return ErrNotListOwner
	}

	// Every member knows the code. Without a new one, whoever was removed is back
	// with one request.
	if _, err := r.db.Exec(`UPDATE shopping_lists SET share_code = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, listID); err != nil {
		return fmt.Errorf("failed to revoke share code: %w", err)
	}
	if _, err := r.db.Exec(`DELETE FROM shopping_list_shares WHERE list_id = ? AND user_id = ?`, listID, memberUserID); err != nil {
		return fmt.Errorf("failed to remove member: %w", err)
	}
	r.forgetTrip(listID, memberUserID)
	return nil
}

func (r *ShoppingListRepository) LeaveList(user *models.User, listID string) error {
	list, err := r.GetList(listID)
	if err != nil {
		return err
	}
	if list.OwnerID == user.ID {
		return ErrOwnerCannotLeave
	}

	if _, err := r.db.Exec(`DELETE FROM shopping_list_shares WHERE list_id = ? AND user_id = ?`, listID, user.ID); err != nil {
		return fmt.Errorf("failed to leave list: %w", err)
	}
	r.forgetTrip(listID, user.ID)
	return nil
}

func (r *ShoppingListRepository) GetListMembers(listID string) ([]models.ShoppingListMember, error) {
	// Get owner
	var ownerMember models.ShoppingListMember
	ownerQuery := `SELECT u.id as user_id, u.username, l.created_at as joined_at 
		FROM shopping_lists l JOIN users u ON l.owner_id COLLATE utf8mb4_unicode_ci = u.id WHERE l.id = ?`
	if err := r.db.Get(&ownerMember, ownerQuery, listID); err != nil {
		return nil, fmt.Errorf("failed to get owner: %w", err)
	}
	ownerMember.IsOwner = true

	// Get shared members
	var sharedMembers []models.ShoppingListMember
	sharedQuery := `SELECT u.id as user_id, u.username, s.created_at as joined_at
		FROM shopping_list_shares s JOIN users u ON s.user_id COLLATE utf8mb4_unicode_ci = u.id WHERE s.list_id = ?`
	r.db.Select(&sharedMembers, sharedQuery, listID)

	result := []models.ShoppingListMember{ownerMember}
	result = append(result, sharedMembers...)
	return result, nil
}

func (r *ShoppingListRepository) UserHasAccessToList(userID, listID string) bool {
	var cnt int
	query := `SELECT COUNT(*) FROM shopping_lists l 
		LEFT JOIN shopping_list_shares s ON l.id = s.list_id 
		WHERE l.id = ? AND (l.owner_id = ? OR s.user_id = ?)`
	if err := r.db.Get(&cnt, query, listID, userID, userID); err != nil {
		return false
	}
	return cnt > 0
}

func (r *ShoppingListRepository) RevokeShareCode(user *models.User, listID string) error {
	list, err := r.GetList(listID)
	if err != nil {
		return err
	}
	if list.OwnerID != user.ID {
		return ErrNotListOwner
	}

	if _, err := r.db.Exec(`UPDATE shopping_lists SET share_code = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, listID); err != nil {
		return fmt.Errorf("failed to revoke share code: %w", err)
	}
	return nil
}

// ============ Items ============

// shoppingItemSelect selects all item columns plus the creator's username.
const shoppingItemSelect = `SELECT i.id, COALESCE(i.list_id, '') AS list_id, i.user_id, i.name, i.quantity, i.category,
		i.created_by, u.username AS created_by_name, i.is_purchased, i.sort_order, i.purchase_count, i.unavailable_at, i.created_at, i.updated_at
	FROM shopping_list_items i
	LEFT JOIN users u ON i.created_by COLLATE utf8mb4_unicode_ci = u.id`

func normalizeCategory(category *string) *string {
	if category == nil {
		return nil
	}
	trimmed := strings.TrimSpace(*category)
	if trimmed == "" {
		return nil
	}
	if len(trimmed) > 32 {
		trimmed = trimmed[:32]
	}
	return &trimmed
}

func (r *ShoppingListRepository) ListItemsForList(user *models.User, listID string) ([]models.ShoppingListItem, error) {
	if !r.UserHasAccessToList(user.ID, listID) {
		return nil, ErrListNotFound
	}

	var items []models.ShoppingListItem
	query := shoppingItemSelect + ` WHERE i.list_id = ?
		ORDER BY i.is_purchased ASC, i.sort_order ASC, i.created_at ASC`
	if err := r.db.Select(&items, query, listID); err != nil {
		return nil, fmt.Errorf("failed to list items: %w", err)
	}
	return items, nil
}

// ListItemsForUser returns items for legacy mode (user_id based, the list shared with the admins or the personal one)
func (r *ShoppingListRepository) ListItemsForUser(user *models.User) ([]models.ShoppingListItem, error) {
	var items []models.ShoppingListItem
	query := shoppingItemSelect
	args := []interface{}{}
	if user.IsAdmin || user.SharesDefaultList {
		query += ` WHERE i.user_id IS NULL AND (i.list_id IS NULL OR i.list_id = '')`
	} else {
		query += ` WHERE i.user_id = ? AND (i.list_id IS NULL OR i.list_id = '')`
		args = append(args, user.ID)
	}
	query += ` ORDER BY i.is_purchased ASC, i.sort_order ASC, i.created_at ASC`
	if err := r.db.Select(&items, query, args...); err != nil {
		return nil, fmt.Errorf("failed to list shopping list items: %w", err)
	}
	return items, nil
}

func (r *ShoppingListRepository) CreateItemForList(user *models.User, listID string, req *models.CreateShoppingListItemRequest) (*models.ShoppingListItem, error) {
	if !r.UserHasAccessToList(user.ID, listID) {
		return nil, ErrListNotFound
	}

	// Duplicate check within list
	var purchased bool
	dupQuery := `SELECT is_purchased FROM shopping_list_items WHERE list_id = ? AND LOWER(name) = LOWER(?) LIMIT 1`
	if err := r.db.Get(&purchased, dupQuery, listID, req.Name); err == nil {
		if purchased {
			return nil, ErrDuplicatePurchased
		}
		return nil, ErrDuplicateActive
	}

	if err := r.roomForItem(`list_id = ?`, listID); err != nil {
		return nil, err
	}

	// Get max sort_order
	var maxOrder int
	r.db.Get(&maxOrder, `SELECT COALESCE(MAX(sort_order), 0) FROM shopping_list_items WHERE list_id = ? AND is_purchased = FALSE`, listID)

	createdBy := user.ID
	createdByName := user.Username
	item := &models.ShoppingListItem{
		ID:            itemIDFor(req),
		ListID:        listID,
		Name:          strings.TrimSpace(req.Name),
		Quantity:      req.Quantity,
		Category:      normalizeCategory(req.Category),
		CreatedBy:     &createdBy,
		CreatedByName: &createdByName,
		IsPurchased:   false,
		SortOrder:     maxOrder + 1,
		CreatedAt:     time.Now(),
		UpdatedAt:     time.Now(),
	}

	query := `INSERT INTO shopping_list_items (id, list_id, name, quantity, category, created_by, is_purchased, sort_order, created_at, updated_at)
		VALUES (:id, :list_id, :name, :quantity, :category, :created_by, :is_purchased, :sort_order, :created_at, :updated_at)`
	if _, err := r.db.NamedExec(query, item); err != nil {
		return nil, fmt.Errorf("failed to create item: %w", err)
	}
	return item, nil
}

// roomForItem says whether a list, named by its condition, has room for one more item.
func (r *ShoppingListRepository) roomForItem(where string, args ...any) error {
	var count int
	if err := r.db.Get(&count, `SELECT COUNT(*) FROM shopping_list_items WHERE `+where, args...); err != nil {
		return fmt.Errorf("failed to count items: %w", err)
	}
	if count >= models.MaxShoppingItems {
		return ErrTooManyItems
	}
	return nil
}

// itemIDFor returns the id the app chose for a new item, or a fresh one.
func itemIDFor(req *models.CreateShoppingListItemRequest) string {
	if req.ID != "" {
		return req.ID
	}
	return uuid.New().String()
}

// CreateItemForUser adds an item. With an id from the app it can be called again for the same
// item: a phone with bad reception repeats a request whose answer got lost.
func (r *ShoppingListRepository) CreateItemForUser(user *models.User, req *models.CreateShoppingListItemRequest) (*models.ShoppingListItem, error) {
	if req.ID != "" {
		existing, err := r.GetItemForUser(user, req.ID)
		if err != nil {
			return nil, err
		}
		if existing != nil {
			return existing, nil
		}
	}

	// If list_id is provided, use list-based creation
	if req.ListID != "" {
		return r.CreateItemForList(user, req.ListID, req)
	}

	// Legacy: user_id based
	var userID *string
	if !(user.IsAdmin || user.SharesDefaultList) {
		uid := user.ID
		userID = &uid
	}

	// Duplicate check
	var purchased bool
	dupQuery := `SELECT is_purchased FROM shopping_list_items WHERE LOWER(name) = LOWER(?) AND (list_id IS NULL OR list_id = '')`
	args := []interface{}{req.Name}
	if user.IsAdmin || user.SharesDefaultList {
		dupQuery += ` AND user_id IS NULL`
	} else {
		dupQuery += ` AND user_id = ?`
		args = append(args, user.ID)
	}
	dupQuery += ` LIMIT 1`
	if err := r.db.Get(&purchased, dupQuery, args...); err == nil {
		if purchased {
			return nil, ErrDuplicatePurchased
		}
		return nil, ErrDuplicateActive
	}

	where, whose := `user_id = ? AND (list_id IS NULL OR list_id = '')`, []any{user.ID}
	if userID == nil {
		where, whose = `user_id IS NULL AND (list_id IS NULL OR list_id = '')`, nil
	}
	if err := r.roomForItem(where, whose...); err != nil {
		return nil, err
	}

	// Get max sort_order for user
	var maxOrder int
	orderQuery := `SELECT COALESCE(MAX(sort_order), 0) FROM shopping_list_items WHERE (list_id IS NULL OR list_id = '') AND is_purchased = FALSE`
	if user.IsAdmin || user.SharesDefaultList {
		orderQuery += ` AND user_id IS NULL`
	} else {
		orderQuery += ` AND user_id = ?`
	}
	if user.IsAdmin || user.SharesDefaultList {
		r.db.Get(&maxOrder, orderQuery)
	} else {
		r.db.Get(&maxOrder, orderQuery, user.ID)
	}

	createdBy := user.ID
	createdByName := user.Username
	item := &models.ShoppingListItem{
		ID:            itemIDFor(req),
		UserID:        userID,
		Name:          strings.TrimSpace(req.Name),
		Quantity:      req.Quantity,
		Category:      normalizeCategory(req.Category),
		CreatedBy:     &createdBy,
		CreatedByName: &createdByName,
		IsPurchased:   false,
		SortOrder:     maxOrder + 1,
		CreatedAt:     time.Now(),
		UpdatedAt:     time.Now(),
	}

	query := `INSERT INTO shopping_list_items (id, user_id, name, quantity, category, created_by, is_purchased, sort_order, created_at, updated_at)
		VALUES (:id, :user_id, :name, :quantity, :category, :created_by, :is_purchased, :sort_order, :created_at, :updated_at)`
	if _, err := r.db.NamedExec(query, item); err != nil {
		return nil, fmt.Errorf("failed to create shopping list item: %w", err)
	}
	return item, nil
}

func (r *ShoppingListRepository) UpdateItemForUser(user *models.User, id string, req *models.UpdateShoppingListItemRequest) (*models.ShoppingListItem, error) {
	existing, err := r.GetItemForUser(user, id)
	if err != nil {
		return nil, err
	}
	if existing == nil {
		return nil, sql.ErrNoRows
	}

	setClauses := []string{}
	args := map[string]interface{}{"id": id}

	if req.Name != nil {
		trimmedName := strings.TrimSpace(*req.Name)
		// Duplicate check
		var purchased bool
		var dupQuery string
		var qargs []interface{}

		if existing.ListID != "" {
			dupQuery = `SELECT is_purchased FROM shopping_list_items WHERE list_id = ? AND LOWER(name) = LOWER(?) AND id <> ? LIMIT 1`
			qargs = []interface{}{existing.ListID, trimmedName, id}
		} else {
			dupQuery = `SELECT is_purchased FROM shopping_list_items WHERE LOWER(name) = LOWER(?) AND id <> ? AND (list_id IS NULL OR list_id = '')`
			qargs = []interface{}{trimmedName, id}
			if user.IsAdmin || user.SharesDefaultList {
				dupQuery += ` AND user_id IS NULL`
			} else {
				dupQuery += ` AND user_id = ?`
				qargs = append(qargs, user.ID)
			}
		}
		dupQuery += ` LIMIT 1`
		if err := r.db.Get(&purchased, dupQuery, qargs...); err == nil {
			if purchased {
				return nil, ErrDuplicatePurchased
			}
			return nil, ErrDuplicateActive
		}
		setClauses = append(setClauses, "name = :name")
		args["name"] = trimmedName
	}
	if req.Quantity != nil {
		trimmed := strings.TrimSpace(*req.Quantity)
		if trimmed == "" {
			args["quantity"] = nil
		} else {
			args["quantity"] = trimmed
		}
		setClauses = append(setClauses, "quantity = :quantity")
	}
	if req.Category != nil {
		args["category"] = normalizeCategory(req.Category)
		setClauses = append(setClauses, "category = :category")
	}

	if len(setClauses) == 0 {
		return existing, nil
	}

	setClauses = append(setClauses, "updated_at = CURRENT_TIMESTAMP")
	query := "UPDATE shopping_list_items SET " + strings.Join(setClauses, ", ") + " WHERE id = :id"
	if _, err := r.db.NamedExec(query, args); err != nil {
		return nil, fmt.Errorf("failed to update shopping list item: %w", err)
	}
	return r.GetItemForUser(user, id)
}

func (r *ShoppingListRepository) SetPurchasedForUser(user *models.User, id string, purchased bool, ageSeconds int64) (*models.ShoppingListItem, error) {
	existing, err := r.GetItemForUser(user, id)
	if err != nil {
		return nil, err
	}
	if existing == nil {
		return nil, sql.ErrNoRows
	}

	// purchase_count is assigned before is_purchased, so it only counts real transitions to purchased
	if _, err := r.db.Exec(`UPDATE shopping_list_items
		SET purchase_count = purchase_count + CASE WHEN ? AND is_purchased = FALSE THEN 1 ELSE 0 END,
			is_purchased = ?, unavailable_at = NULL, updated_at = CURRENT_TIMESTAMP
		WHERE id = ?`, purchased, purchased, id); err != nil {
		return nil, fmt.Errorf("failed to set is_purchased: %w", err)
	}
	if purchased != existing.IsPurchased {
		r.logPurchase(user, existing, purchased, ageSeconds)
	}
	return r.GetItemForUser(user, id)
}

// logPurchase keeps the purchase log in step with the check mark. Unchecking within two hours
// takes the purchase back (undo, wrong tap); later it is a new need and the old purchase stays.
// The window is computed in SQL, so it uses the same clock as purchased_at.
// ageSeconds is how long ago the tap was: the order in the store and the days between two
// purchases come from this log, and a phone without reception sends its taps all at once later.
func (r *ShoppingListRepository) logPurchase(user *models.User, item *models.ShoppingListItem, purchased bool, ageSeconds int64) {
	if !purchased {
		if _, err := r.db.Exec(`DELETE FROM shopping_purchase_events
			WHERE item_id = ? AND purchased_at >= NOW() - INTERVAL (7200 + ?) SECOND
			ORDER BY purchased_at DESC LIMIT 1`, item.ID, ageSeconds); err != nil {
			log.Printf("[ShoppingList] failed to take back purchase of %s: %v", item.ID, err)
		}
		return
	}

	var listID *string
	if item.ListID != "" {
		listID = &item.ListID
	}
	if _, err := r.db.Exec(`INSERT INTO shopping_purchase_events
		(id, item_id, list_id, owner_user_id, name, category, purchased_by, purchased_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, NOW() - INTERVAL ? SECOND)`,
		uuid.New().String(), item.ID, listID, item.UserID, item.Name, item.Category, user.ID, ageSeconds); err != nil {
		log.Printf("[ShoppingList] failed to log purchase of %s: %v", item.ID, err)
		return
	}
	r.trimPurchases(listID, item.UserID)
}

// trimPurchases lets the oldest purchases of a list go once there are too many.
func (r *ShoppingListRepository) trimPurchases(listID, ownerID *string) {
	where, args := `list_id = ?`, []any{listID}
	if listID == nil {
		where, args = `list_id IS NULL AND owner_user_id <=> ?`, []any{ownerID}
	}
	var count int
	err := r.db.Get(&count, `SELECT COUNT(*) FROM shopping_purchase_events WHERE `+where, args...)
	if over := count - models.MaxShoppingPurchases; err == nil && over > 0 {
		_, err = r.db.Exec(`DELETE FROM shopping_purchase_events WHERE `+where+` ORDER BY purchased_at LIMIT ?`, append(args, over)...)
	}
	if err != nil {
		log.Printf("[ShoppingList] failed to trim the purchase log: %v", err)
	}
}

// PurchaseEvents returns the purchase log of a list, or of the user's default list when listID is empty.
func (r *ShoppingListRepository) PurchaseEvents(user *models.User, listID string) ([]models.ShoppingPurchaseEvent, error) {
	query := `SELECT e.name, e.category, e.purchased_by, COALESCE(u.username, '') AS purchased_by_name, e.purchased_at
		FROM shopping_purchase_events e
		LEFT JOIN users u ON e.purchased_by COLLATE utf8mb4_unicode_ci = u.id`
	var args []interface{}
	if listID != "" {
		if !r.UserHasAccessToList(user.ID, listID) {
			return nil, ErrListNotFound
		}
		query += ` WHERE e.list_id = ?`
		args = append(args, listID)
	} else if user.IsAdmin || user.SharesDefaultList {
		query += ` WHERE e.list_id IS NULL AND e.owner_user_id IS NULL`
	} else {
		query += ` WHERE e.list_id IS NULL AND e.owner_user_id = ?`
		args = append(args, user.ID)
	}
	query += ` ORDER BY e.purchased_at ASC LIMIT 50000`

	events := []models.ShoppingPurchaseEvent{}
	if err := r.db.Select(&events, query, args...); err != nil {
		return nil, fmt.Errorf("failed to list purchase events: %w", err)
	}
	return events, nil
}

func (r *ShoppingListRepository) DeleteItemForUser(user *models.User, id string) error {
	existing, err := r.GetItemForUser(user, id)
	if err != nil {
		return err
	}
	if existing == nil {
		return sql.ErrNoRows
	}

	if _, err := r.db.Exec(`DELETE FROM shopping_list_items WHERE id = ?`, id); err != nil {
		return fmt.Errorf("failed to delete shopping list item: %w", err)
	}
	return nil
}

func (r *ShoppingListRepository) GetItemForUser(user *models.User, id string) (*models.ShoppingListItem, error) {
	var item models.ShoppingListItem
	query := shoppingItemSelect + ` WHERE i.id = ?`
	if err := r.db.Get(&item, query, id); err != nil {
		if err == sql.ErrNoRows {
			return nil, nil
		}
		return nil, fmt.Errorf("failed to get shopping list item: %w", err)
	}

	// Check access
	if item.ListID != "" {
		if !r.UserHasAccessToList(user.ID, item.ListID) {
			return nil, nil
		}
	} else {
		// Legacy user_id based check
		if user.IsAdmin || user.SharesDefaultList {
			if item.UserID != nil {
				return nil, nil
			}
		} else {
			if item.UserID == nil || *item.UserID != user.ID {
				return nil, nil
			}
		}
	}

	return &item, nil
}

// ============ Reorder ============

// ShoppingMaxReorder is far above what anybody has on a list.
const ShoppingMaxReorder = 2000

// ReorderItems puts the items in the given order. All of it counts or nothing,
// and it stops when whoever asked is gone.
func (r *ShoppingListRepository) ReorderItems(ctx context.Context, user *models.User, listID string, itemIDs []string) error {
	where, args := `user_id = ? AND (list_id IS NULL OR list_id = '')`, []any{user.ID}
	switch {
	case listID != "":
		if !r.UserHasAccessToList(user.ID, listID) {
			return ErrListNotFound
		}
		where, args = `list_id = ?`, []any{listID}
	case user.IsAdmin || user.SharesDefaultList:
		where, args = `user_id IS NULL AND (list_id IS NULL OR list_id = '')`, nil
	}
	tx, err := r.db.BeginTxx(ctx, nil)
	if err != nil {
		return fmt.Errorf("failed to reorder items: %w", err)
	}
	defer tx.Rollback()
	for i, itemID := range itemIDs {
		if itemID == "" {
			continue
		}
		if _, err := tx.ExecContext(ctx, `UPDATE shopping_list_items SET sort_order = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND `+where, append([]any{i, itemID}, args...)...); err != nil {
			return fmt.Errorf("failed to reorder items: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("failed to reorder items: %w", err)
	}
	return nil
}
