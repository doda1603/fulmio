package repository

import (
	"database/sql"
	"errors"
	"fmt"
	"log"
	"time"

	"github.com/jmoiron/sqlx"

	"fulmio/backend/internal/models"
)

// Shopping together: who is out for a list right now, items the store did not
// have, templates and the settings of the messages. Trips and templates belong
// to a list; the default list has no row in shopping_lists, so they are kept
// under a scope key that also covers it (scopeFor).

var (
	ErrTemplateNotFound = errors.New("shopping template not found")
	ErrTooManyTemplates = errors.New("too many shopping templates")
)

// Times come from the clock of this process, not from NOW(): the database may run
// in another time zone, and the page shows when a trip began.
const (
	// shoppingTripMax is how long a trip counts when nobody ends it.
	shoppingTripMax = 3 * time.Hour
	// shoppingTripQuiet: starting, ending and starting again tells the others only once.
	shoppingTripQuiet = 30 * time.Minute
	// sharedDefaultScope is the default list the admin and the second account share.
	sharedDefaultScope = "default:shared"
)

func (r *ShoppingListRepository) ensureTogetherSchema() error {
	for _, ddl := range []string{
		`CREATE TABLE IF NOT EXISTS shopping_trips (
			scope VARCHAR(64) NOT NULL,
			user_id CHAR(36) NOT NULL,
			started_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
			ended_at TIMESTAMP NULL,
			notified_at TIMESTAMP NULL,
			PRIMARY KEY (scope, user_id)
		) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
		`CREATE TABLE IF NOT EXISTS shopping_templates (
			id CHAR(36) PRIMARY KEY,
			scope VARCHAR(64) NOT NULL,
			name VARCHAR(80) NOT NULL,
			items TEXT NOT NULL,
			created_by CHAR(36) NOT NULL,
			created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
			INDEX idx_shopping_templates_scope (scope)
		) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
		`CREATE TABLE IF NOT EXISTS shopping_notifications (
			user_id CHAR(36) PRIMARY KEY,
			trips BOOLEAN NOT NULL DEFAULT TRUE
		) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
	} {
		if _, err := r.db.Exec(ddl); err != nil {
			return fmt.Errorf("failed to ensure shopping schema: %w", err)
		}
	}
	return nil
}

// scopeFor names the list for trips and templates, after checking the access.
func (r *ShoppingListRepository) scopeFor(user *models.User, listID string) (string, error) {
	if listID != "" {
		if !r.UserHasAccessToList(user.ID, listID) {
			return "", ErrListNotFound
		}
		return listID, nil
	}
	if user.IsAdmin || user.SharesDefaultList {
		return sharedDefaultScope, nil
	}
	return "default:" + user.ID, nil
}

// deleteScope removes what belongs to a deleted list.
func (r *ShoppingListRepository) deleteScope(scope string) {
	for _, table := range []string{"shopping_trips", "shopping_templates"} {
		if _, err := r.db.Exec(`DELETE FROM `+table+` WHERE scope = ?`, scope); err != nil {
			log.Printf("[ShoppingList] failed to clear %s of %s: %v", table, scope, err)
		}
	}
}

// forgetTrip removes the trip of someone who is no longer on the list.
func (r *ShoppingListRepository) forgetTrip(scope, userID string) {
	if _, err := r.db.Exec(`DELETE FROM shopping_trips WHERE scope = ? AND user_id = ?`, scope, userID); err != nil {
		log.Printf("[ShoppingList] failed to clear trip on %s: %v", scope, err)
	}
}

// ============ Trips ============

// Shoppers returns who is out for the list right now, the first to leave first.
func (r *ShoppingListRepository) Shoppers(user *models.User, listID string) ([]models.ShoppingShopper, error) {
	scope, err := r.scopeFor(user, listID)
	if err != nil {
		return nil, err
	}
	shoppers := []models.ShoppingShopper{}
	if err := r.db.Select(&shoppers, `SELECT t.user_id, COALESCE(u.username, '') AS username, t.started_at
		FROM shopping_trips t
		LEFT JOIN users u ON t.user_id COLLATE utf8mb4_unicode_ci = u.id
		WHERE t.scope = ? AND t.ended_at IS NULL AND t.started_at >= ?
		ORDER BY t.started_at, t.user_id`, scope, time.Now().Add(-shoppingTripMax)); err != nil {
		return nil, fmt.Errorf("failed to list shoppers: %w", err)
	}
	return shoppers, nil
}

// StartTrip notes that the user goes shopping. A trip still running keeps its
// start. tell is true when the others have not heard of it lately, and then
// only for one of two simultaneous calls.
func (r *ShoppingListRepository) StartTrip(user *models.User, listID string) (tell bool, err error) {
	scope, err := r.scopeFor(user, listID)
	if err != nil {
		return false, err
	}
	now := time.Now()
	// started_at is assigned first, so it still sees the old ended_at
	if _, err := r.db.Exec(`INSERT INTO shopping_trips (scope, user_id, started_at) VALUES (?, ?, ?)
		ON DUPLICATE KEY UPDATE
			started_at = IF(ended_at IS NULL AND started_at >= ?, started_at, VALUES(started_at)),
			ended_at = NULL`, scope, user.ID, now, now.Add(-shoppingTripMax)); err != nil {
		return false, fmt.Errorf("failed to start trip: %w", err)
	}
	res, err := r.db.Exec(`UPDATE shopping_trips SET notified_at = ?
		WHERE scope = ? AND user_id = ? AND (notified_at IS NULL OR notified_at < ?)`,
		now, scope, user.ID, now.Add(-shoppingTripQuiet))
	if err != nil {
		return false, fmt.Errorf("failed to note the message about a trip: %w", err)
	}
	changed, err := res.RowsAffected()
	return changed > 0, err
}

// ForgetTripMessage takes back that the others were told, when the message reached nobody.
func (r *ShoppingListRepository) ForgetTripMessage(user *models.User, listID string) error {
	scope, err := r.scopeFor(user, listID)
	if err != nil {
		return err
	}
	if _, err := r.db.Exec(`UPDATE shopping_trips SET notified_at = NULL WHERE scope = ? AND user_id = ?`, scope, user.ID); err != nil {
		return fmt.Errorf("failed to take back the message about a trip: %w", err)
	}
	return nil
}

// EndTrip notes that the user is done. Ending twice does nothing.
func (r *ShoppingListRepository) EndTrip(user *models.User, listID string) error {
	scope, err := r.scopeFor(user, listID)
	if err != nil {
		return err
	}
	if _, err := r.db.Exec(`UPDATE shopping_trips SET ended_at = ? WHERE scope = ? AND user_id = ? AND ended_at IS NULL`,
		time.Now(), scope, user.ID); err != nil {
		return fmt.Errorf("failed to end trip: %w", err)
	}
	return nil
}

// OtherMembers returns everyone else on the list. The default list has only
// others when the admin and the second account share it.
func (r *ShoppingListRepository) OtherMembers(user *models.User, listID string) ([]models.ShoppingListMember, error) {
	others := []models.ShoppingListMember{}
	if listID != "" {
		if !r.UserHasAccessToList(user.ID, listID) {
			return nil, ErrListNotFound
		}
		members, err := r.GetListMembers(listID)
		if err != nil {
			return nil, err
		}
		for _, member := range members {
			if member.UserID != user.ID {
				others = append(others, member)
			}
		}
		return others, nil
	}
	if !user.IsAdmin && !user.SharesDefaultList {
		return others, nil
	}
	if err := r.db.Select(&others, `SELECT id AS user_id, username FROM users
		WHERE (is_admin = TRUE OR shares_default_list = TRUE) AND id <> ? ORDER BY username`, user.ID); err != nil {
		return nil, fmt.Errorf("failed to list who shares the default list: %w", err)
	}
	return others, nil
}

// ListSummary returns the name of a list ("" for the default list) and how many items are open.
func (r *ShoppingListRepository) ListSummary(user *models.User, listID string) (name string, open int, err error) {
	var items []models.ShoppingListItem
	if listID == "" {
		items, err = r.ListItemsForUser(user)
	} else {
		var list *models.ShoppingList
		if list, err = r.GetList(listID); err != nil {
			return "", 0, err
		}
		name = list.Name
		items, err = r.ListItemsForList(user, listID)
	}
	for _, item := range items {
		if !item.IsPurchased {
			open++
		}
	}
	return name, open, err
}

// openCounts returns how many items are open per list.
func (r *ShoppingListRepository) openCounts(listIDs []string) (map[string]int, error) {
	counts := make(map[string]int, len(listIDs))
	if len(listIDs) == 0 {
		return counts, nil
	}
	query, args, err := sqlx.In(`SELECT list_id, COUNT(*) AS open FROM shopping_list_items
		WHERE is_purchased = FALSE AND list_id IN (?) GROUP BY list_id`, listIDs)
	if err != nil {
		return nil, err
	}
	var rows []struct {
		ListID string `db:"list_id"`
		Open   int    `db:"open"`
	}
	if err := r.db.Select(&rows, r.db.Rebind(query), args...); err != nil {
		return nil, fmt.Errorf("failed to count open items: %w", err)
	}
	for _, row := range rows {
		counts[row.ListID] = row.Open
	}
	return counts, nil
}

// ============ Not in the store ============

// SetUnavailableForUser marks an item the store did not have. It stays on the
// list, the page only moves it out of the way until the next trip.
func (r *ShoppingListRepository) SetUnavailableForUser(user *models.User, id string, unavailable bool, ageSeconds int64) (*models.ShoppingListItem, error) {
	existing, err := r.GetItemForUser(user, id)
	if err != nil {
		return nil, err
	}
	if existing == nil {
		return nil, sql.ErrNoRows
	}
	var at *time.Time
	if unavailable {
		since := time.Now().Add(-time.Duration(ageSeconds) * time.Second)
		at = &since
	}
	if _, err := r.db.Exec(`UPDATE shopping_list_items SET unavailable_at = ?, updated_at = updated_at WHERE id = ?`, at, id); err != nil {
		return nil, fmt.Errorf("failed to set unavailable_at: %w", err)
	}
	return r.GetItemForUser(user, id)
}

// ============ Templates ============

// Templates returns the templates of a list by name.
func (r *ShoppingListRepository) Templates(user *models.User, listID string) ([]models.ShoppingTemplate, error) {
	scope, err := r.scopeFor(user, listID)
	if err != nil {
		return nil, err
	}
	templates := []models.ShoppingTemplate{}
	if err := r.db.Select(&templates, `SELECT id, name, items, updated_at FROM shopping_templates
		WHERE scope = ? ORDER BY name, id`, scope); err != nil {
		return nil, fmt.Errorf("failed to list templates: %w", err)
	}
	return templates, nil
}

// SaveTemplate creates the template with the id the app chose, or replaces it.
// The id of a template on another list is refused like an unknown one.
func (r *ShoppingListRepository) SaveTemplate(user *models.User, id string, req *models.SaveShoppingTemplateRequest) (*models.ShoppingTemplate, error) {
	scope, err := r.scopeFor(user, req.ListID)
	if err != nil {
		return nil, err
	}
	var stored string
	switch err := r.db.Get(&stored, `SELECT scope FROM shopping_templates WHERE id = ?`, id); {
	case errors.Is(err, sql.ErrNoRows):
		var count int
		if err := r.db.Get(&count, `SELECT COUNT(*) FROM shopping_templates WHERE scope = ?`, scope); err != nil {
			return nil, fmt.Errorf("failed to count templates: %w", err)
		}
		if count >= models.MaxShoppingTemplates {
			return nil, ErrTooManyTemplates
		}
	case err != nil:
		return nil, fmt.Errorf("failed to look up template: %w", err)
	case stored != scope:
		return nil, ErrTemplateNotFound
	}
	if _, err := r.db.Exec(`INSERT INTO shopping_templates (id, scope, name, items, created_by) VALUES (?, ?, ?, ?, ?)
		ON DUPLICATE KEY UPDATE name = VALUES(name), items = VALUES(items)`,
		id, scope, req.Name, models.ShoppingTemplateItems(req.Items), user.ID); err != nil {
		return nil, fmt.Errorf("failed to save template: %w", err)
	}
	var saved models.ShoppingTemplate
	if err := r.db.Get(&saved, `SELECT id, name, items, updated_at FROM shopping_templates WHERE id = ? AND scope = ?`, id, scope); err != nil {
		return nil, fmt.Errorf("failed to read template: %w", err)
	}
	return &saved, nil
}

// DeleteTemplate removes a template of the list.
func (r *ShoppingListRepository) DeleteTemplate(user *models.User, listID, id string) error {
	scope, err := r.scopeFor(user, listID)
	if err != nil {
		return err
	}
	res, err := r.db.Exec(`DELETE FROM shopping_templates WHERE id = ? AND scope = ?`, id, scope)
	if err != nil {
		return fmt.Errorf("failed to delete template: %w", err)
	}
	if n, err := res.RowsAffected(); err == nil && n == 0 {
		return ErrTemplateNotFound
	}
	return nil
}

// ============ Messages ============

// Notifications returns the user's settings. Without a row the messages are on.
func (r *ShoppingListRepository) Notifications(userID string) (models.ShoppingNotifications, error) {
	settings := models.ShoppingNotifications{Trips: true}
	err := r.db.Get(&settings, `SELECT trips FROM shopping_notifications WHERE user_id = ?`, userID)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return settings, fmt.Errorf("failed to get shopping notifications: %w", err)
	}
	return settings, nil
}

// SaveNotifications stores the user's settings.
func (r *ShoppingListRepository) SaveNotifications(userID string, settings models.ShoppingNotifications) error {
	if _, err := r.db.Exec(`INSERT INTO shopping_notifications (user_id, trips) VALUES (?, ?)
		ON DUPLICATE KEY UPDATE trips = VALUES(trips)`, userID, settings.Trips); err != nil {
		return fmt.Errorf("failed to save shopping notifications: %w", err)
	}
	return nil
}
