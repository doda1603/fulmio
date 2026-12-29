package repository

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jmoiron/sqlx"

	"fulmio/backend/internal/models"
)

type FavoriteRepository struct {
	db *sqlx.DB
}

// GetSortSettings returns the user's favorites sort settings
func (r *FavoriteRepository) GetSortSettings(userID string) (*models.FavoriteSortSettings, error) {
	query := `
        SELECT user_id, sort_option, manual_order, updated_at
        FROM favorites_sort_settings
        WHERE user_id = ?
        LIMIT 1
    `
	var settings models.FavoriteSortSettings
	if err := r.db.Get(&settings, query, userID); err != nil {
		if err == sql.ErrNoRows {
			return nil, nil
		}
		return nil, fmt.Errorf("failed to get sort settings: %w", err)
	}
	return &settings, nil
}

// UpsertSortSettings creates or updates the user's favorites sort settings
func (r *FavoriteRepository) UpsertSortSettings(userID, sortOption string, manualOrderJSON *string) error {
	// MySQL/MariaDB compatible upsert using INSERT ... ON DUPLICATE KEY UPDATE
	query := `
        INSERT INTO favorites_sort_settings (user_id, sort_option, manual_order, updated_at)
        VALUES (?, ?, ?, CURRENT_TIMESTAMP)
        ON DUPLICATE KEY UPDATE
            sort_option = VALUES(sort_option),
            manual_order = VALUES(manual_order),
            updated_at = CURRENT_TIMESTAMP
    `
	if _, err := r.db.Exec(query, userID, sortOption, manualOrderJSON); err != nil {
		return fmt.Errorf("failed to upsert sort settings: %w", err)
	}
	return nil
}

func NewFavoriteRepository(db *sqlx.DB) *FavoriteRepository {
	return &FavoriteRepository{db: db}
}

const favoritesTable = `CREATE TABLE IF NOT EXISTS favorites (
	id VARCHAR(36) NOT NULL PRIMARY KEY,
	user_id VARCHAR(36) NOT NULL,
	name VARCHAR(255) NOT NULL,
	nickname VARCHAR(255) NULL,
	latitude DECIMAL(10,8) NOT NULL,
	longitude DECIMAL(11,8) NOT NULL,
	elevation INT NULL DEFAULT 0,
	country_code VARCHAR(2) NULL,
	country VARCHAR(100) NULL,
	admin1 VARCHAR(100) NULL,
	admin1_name VARCHAR(100) NULL,
	admin2 VARCHAR(100) NULL,
	admin2_name VARCHAR(100) NULL,
	admin3 VARCHAR(100) NULL,
	admin3_name VARCHAR(100) NULL,
	timezone VARCHAR(50) NOT NULL,
	population INT NULL,
	feature_code VARCHAR(10) NULL,
	is_default BOOLEAN NULL DEFAULT FALSE,
	created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
	updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	INDEX idx_user_id (user_id),
	INDEX idx_coordinates (latitude, longitude),
	INDEX idx_is_default (is_default)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`

// EnsureSchema creates the favorites-related tables if they do not exist
func (r *FavoriteRepository) EnsureSchema() error {
	if _, err := r.db.Exec(favoritesTable); err != nil {
		return fmt.Errorf("failed to create favorites table: %w", err)
	}
	// favorites_sort_settings stores per-user sort option and manual order
	schema := `
        CREATE TABLE IF NOT EXISTS favorites_sort_settings (
            user_id VARCHAR(64) PRIMARY KEY,
            sort_option VARCHAR(32) NOT NULL DEFAULT 'manual',
            manual_order TEXT NULL,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        );
    `
	if _, err := r.db.Exec(schema); err != nil {
		return fmt.Errorf("failed to ensure favorites_sort_settings schema: %w", err)
	}
	return nil
}

// GetAllFavorites retrieves all favorites for a user
func (r *FavoriteRepository) GetAllFavorites(userID string) ([]models.Favorite, error) {
	// Try to honor user's sort settings (manual order) if present
	settings, err := r.GetSortSettings(userID)
	if err != nil {
		return nil, fmt.Errorf("failed to get sort settings: %w", err)
	}

	// Default query and args
	baseSelect := `
        SELECT id, user_id, name, nickname, latitude, longitude, elevation,
               country_code, country, admin1, admin1_name, admin2, admin2_name,
               admin3, admin3_name, timezone, population, feature_code, is_default,
               created_at, updated_at
        FROM favorites
        WHERE user_id = ?
    `

	// If manual order is selected and we have a non-empty manual_order, sort by that order
	if settings != nil && settings.SortOption == "manual" && settings.ManualOrder != nil && *settings.ManualOrder != "" {
		var ids []string
		if err := json.Unmarshal([]byte(*settings.ManualOrder), &ids); err == nil && len(ids) > 0 {
			// Build ORDER BY FIELD(id, ...), then append created_at DESC as stable fallback for remaining
			placeholders := make([]string, 0, len(ids))
			args := make([]any, 0, len(ids)+1)
			// First arg is user_id for WHERE
			args = append(args, userID)
			for range ids {
				placeholders = append(placeholders, "?")
			}
			for _, id := range ids {
				args = append(args, id)
			}
			query := baseSelect + " ORDER BY FIELD(id, " + strings.Join(placeholders, ",") + "), created_at DESC"

			var favorites []models.Favorite
			if err := r.db.Select(&favorites, query, args...); err != nil {
				return nil, fmt.Errorf("failed to get favorites (manual order): %w", err)
			}
			return favorites, nil
		}
	}

	// Fallback ordering: default first, newest next
	query := baseSelect + " ORDER BY is_default DESC, created_at DESC"
	var favorites []models.Favorite
	if err := r.db.Select(&favorites, query, userID); err != nil {
		return nil, fmt.Errorf("failed to get favorites: %w", err)
	}
	return favorites, nil
}

// GetFavoriteByID retrieves a favorite by its ID
func (r *FavoriteRepository) GetFavoriteByID(id string, userID string) (*models.Favorite, error) {
	query := `
		SELECT id, user_id, name, nickname, latitude, longitude, elevation, 
		       country_code, country, admin1, admin1_name, admin2, admin2_name, 
		       admin3, admin3_name, timezone, population, feature_code, is_default,
		       created_at, updated_at
		FROM favorites 
		WHERE id = ? AND user_id = ?
	`

	var favorite models.Favorite
	err := r.db.Get(&favorite, query, id, userID)
	if err != nil {
		if err == sql.ErrNoRows {
			return nil, nil
		}
		return nil, fmt.Errorf("failed to get favorite: %w", err)
	}

	return &favorite, nil
}

// CreateFavorite creates a new favorite
func (r *FavoriteRepository) CreateFavorite(favorite *models.Favorite) error {
	// Generate UUID if not provided
	if favorite.ID == "" {
		favorite.ID = uuid.New().String()
	}

	// Set timestamps
	now := time.Now()
	favorite.CreatedAt = now
	favorite.UpdatedAt = now

	query := `
		INSERT INTO favorites (
			id, user_id, name, nickname, latitude, longitude, elevation, 
			country_code, country, admin1, admin1_name, admin2, admin2_name, 
			admin3, admin3_name, timezone, population, feature_code, is_default,
			created_at, updated_at
		) VALUES (
			:id, :user_id, :name, :nickname, :latitude, :longitude, :elevation, 
			:country_code, :country, :admin1, :admin1_name, :admin2, :admin2_name, 
			:admin3, :admin3_name, :timezone, :population, :feature_code, :is_default,
			:created_at, :updated_at
		)
	`

	_, err := r.db.NamedExec(query, favorite)
	if err != nil {
		return fmt.Errorf("failed to create favorite: %w", err)
	}

	return nil
}

// UpdateFavorite updates an existing favorite
func (r *FavoriteRepository) UpdateFavorite(id string, userID string, updates *models.UpdateFavoriteRequest) error {
	// Check if favorite exists and belongs to user
	existing, err := r.GetFavoriteByID(id, userID)
	if err != nil {
		return fmt.Errorf("failed to check existing favorite: %w", err)
	}
	if existing == nil {
		return fmt.Errorf("favorite not found: id=%s, userID=%s", id, userID)
	}

	// Handle default favorite logic
	if updates.IsDefault != nil && *updates.IsDefault {
		// First, unset all other defaults for this user
		_, err := r.db.Exec(`
			UPDATE favorites 
			SET is_default = FALSE, updated_at = CURRENT_TIMESTAMP
			WHERE user_id = ? AND id != ?
		`, userID, id)
		if err != nil {
			return fmt.Errorf("failed to unset other defaults: %w", err)
		}
	}

	query := `
		UPDATE favorites 
		SET nickname = ?, is_default = COALESCE(?, is_default), updated_at = CURRENT_TIMESTAMP
		WHERE id = ? AND user_id = ?
	`

	result, err := r.db.Exec(query, updates.Nickname, updates.IsDefault, id, userID)
	if err != nil {
		return fmt.Errorf("failed to update favorite: %w", err)
	}

	rowsAffected, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("failed to get rows affected: %w", err)
	}

	if rowsAffected == 0 {
		return fmt.Errorf("favorite not found or not authorized")
	}

	return nil
}

// DeleteFavorite deletes a favorite
func (r *FavoriteRepository) DeleteFavorite(id string, userID string) error {
	query := `
		DELETE FROM favorites 
		WHERE id = ? AND user_id = ?
	`

	result, err := r.db.Exec(query, id, userID)
	if err != nil {
		return fmt.Errorf("failed to delete favorite: %w", err)
	}

	rowsAffected, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("failed to get rows affected: %w", err)
	}

	if rowsAffected == 0 {
		return fmt.Errorf("favorite not found or not authorized")
	}

	return nil
}

func (r *FavoriteRepository) CountFavorites(userID string) (count int, err error) {
	if err = r.db.Get(&count, `SELECT COUNT(*) FROM favorites WHERE user_id = ?`, userID); err != nil {
		return 0, fmt.Errorf("failed to count favorites: %w", err)
	}
	return count, nil
}

// CheckDuplicateFavorite checks if a favorite with the same coordinates already exists
func (r *FavoriteRepository) CheckDuplicateFavorite(userID string, latitude, longitude float64) (bool, error) {
	query := `
		SELECT COUNT(*) 
		FROM favorites 
		WHERE user_id = ? 
		AND ABS(latitude - ?) < 0.0001 
		AND ABS(longitude - ?) < 0.0001
	`

	var count int
	err := r.db.Get(&count, query, userID, latitude, longitude)
	if err != nil {
		return false, fmt.Errorf("failed to check duplicate favorite: %w", err)
	}

	return count > 0, nil
}

// GetFavoritesByCoordinates finds favorites near given coordinates
func (r *FavoriteRepository) GetFavoritesByCoordinates(userID string, latitude, longitude float64, radiusKm float64) ([]models.Favorite, error) {
	// Simple bounding box calculation (not perfect for large distances, but good enough for this use case)
	latDelta := radiusKm / 111.0         // Rough conversion: 1 degree ≈ 111 km
	lonDelta := radiusKm / (111.0 * 0.7) // Rough adjustment for longitude

	query := `
		SELECT id, user_id, name, nickname, latitude, longitude, elevation, 
		       country_code, country, admin1, admin1_name, admin2, admin2_name, 
		       admin3, admin3_name, timezone, population, feature_code, 
		       created_at, updated_at
		FROM favorites 
		WHERE user_id = ?
		AND latitude BETWEEN ? AND ?
		AND longitude BETWEEN ? AND ?
		ORDER BY created_at DESC
	`

	var favorites []models.Favorite
	err := r.db.Select(&favorites, query, userID,
		latitude-latDelta, latitude+latDelta,
		longitude-lonDelta, longitude+lonDelta)
	if err != nil {
		return nil, fmt.Errorf("failed to get favorites by coordinates: %w", err)
	}

	return favorites, nil
}

// SetDefaultFavorite sets a favorite as the default one
func (r *FavoriteRepository) SetDefaultFavorite(favoriteID string, userID string) error {
	// First, check if the favorite exists and belongs to the user
	existing, err := r.GetFavoriteByID(favoriteID, userID)
	if err != nil {
		return fmt.Errorf("failed to check existing favorite: %w", err)
	}
	if existing == nil {
		return fmt.Errorf("favorite not found: id=%s, userID=%s", favoriteID, userID)
	}

	// Unset all other defaults for this user
	_, err = r.db.Exec(`
		UPDATE favorites 
		SET is_default = FALSE, updated_at = CURRENT_TIMESTAMP
		WHERE user_id = ? AND id != ?
	`, userID, favoriteID)
	if err != nil {
		return fmt.Errorf("failed to unset other defaults: %w", err)
	}

	// Set this favorite as default
	_, err = r.db.Exec(`
		UPDATE favorites 
		SET is_default = TRUE, updated_at = CURRENT_TIMESTAMP
		WHERE id = ? AND user_id = ?
	`, favoriteID, userID)
	if err != nil {
		return fmt.Errorf("failed to set default favorite: %w", err)
	}

	return nil
}

// GetDefaultFavorite retrieves the default favorite for a user
func (r *FavoriteRepository) GetDefaultFavorite(userID string) (*models.Favorite, error) {
	query := `
		SELECT id, user_id, name, nickname, latitude, longitude, elevation, 
		       country_code, country, admin1, admin1_name, admin2, admin2_name, 
		       admin3, admin3_name, timezone, population, feature_code, is_default,
		       created_at, updated_at
		FROM favorites 
		WHERE user_id = ? AND is_default = TRUE
		LIMIT 1
	`

	var favorite models.Favorite
	err := r.db.Get(&favorite, query, userID)
	if err != nil {
		if err == sql.ErrNoRows {
			return nil, nil
		}
		return nil, fmt.Errorf("failed to get default favorite: %w", err)
	}

	return &favorite, nil
}

// GetPrimaryFavorites returns the primary favorite (default, else newest) for
// each of the given users in a single query. Users without favorites are absent.
func (r *FavoriteRepository) GetPrimaryFavorites(userIDs []string) (map[string]*models.Favorite, error) {
	out := make(map[string]*models.Favorite, len(userIDs))
	if len(userIDs) == 0 {
		return out, nil
	}
	query, args, err := sqlx.In(`
		SELECT id, user_id, name, nickname, latitude, longitude, elevation,
		       country_code, country, admin1, admin1_name, admin2, admin2_name,
		       admin3, admin3_name, timezone, population, feature_code, is_default,
		       created_at, updated_at
		FROM favorites
		WHERE user_id IN (?)
		ORDER BY user_id, is_default DESC, created_at DESC
	`, userIDs)
	if err != nil {
		return nil, err
	}
	var favorites []models.Favorite
	if err := r.db.Select(&favorites, r.db.Rebind(query), args...); err != nil {
		return nil, fmt.Errorf("failed to get primary favorites: %w", err)
	}
	for i := range favorites {
		if favorites[i].UserID == nil {
			continue
		}
		uid := *favorites[i].UserID
		if _, ok := out[uid]; !ok {
			out[uid] = &favorites[i]
		}
	}
	return out, nil
}

// GetPrimaryFavorite returns the default favorite, or the newest favorite if none is marked default.
func (r *FavoriteRepository) GetPrimaryFavorite(userID string) (*models.Favorite, error) {
	fav, err := r.GetDefaultFavorite(userID)
	if err != nil {
		return nil, err
	}
	if fav != nil {
		return fav, nil
	}

	query := `
		SELECT id, user_id, name, nickname, latitude, longitude, elevation,
		       country_code, country, admin1, admin1_name, admin2, admin2_name,
		       admin3, admin3_name, timezone, population, feature_code, is_default,
		       created_at, updated_at
		FROM favorites
		WHERE user_id = ?
		ORDER BY is_default DESC, created_at DESC
		LIMIT 1
	`

	var favorite models.Favorite
	err = r.db.Get(&favorite, query, userID)
	if err != nil {
		if err == sql.ErrNoRows {
			return nil, nil
		}
		return nil, fmt.Errorf("failed to get primary favorite: %w", err)
	}

	return &favorite, nil
}
