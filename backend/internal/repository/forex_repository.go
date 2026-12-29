package repository

import (
	"fmt"
	"github.com/jmoiron/sqlx"
)

type ForexRepository struct {
	db *sqlx.DB
}

func NewForexRepository(db *sqlx.DB) *ForexRepository {
	return &ForexRepository{db: db}
}

func (r *ForexRepository) EnsureSchema() error {
	schemaFav := `
		CREATE TABLE IF NOT EXISTS forex_favorites (
			id BIGINT AUTO_INCREMENT PRIMARY KEY,
			user_id VARCHAR(64) NOT NULL,
			base CHAR(3) NOT NULL,
			quote CHAR(3) NOT NULL,
			created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
			UNIQUE KEY uniq_user_pair (user_id, base, quote)
		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
	`
	if _, err := r.db.Exec(schemaFav); err != nil {
		return fmt.Errorf("ensure forex_favorites: %w", err)
	}
	schemaSel := `
		CREATE TABLE IF NOT EXISTS forex_selection (
			user_id VARCHAR(64) PRIMARY KEY,
			last_base CHAR(3) NOT NULL,
			last_quote CHAR(3) NOT NULL,
			updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
	`
	if _, err := r.db.Exec(schemaSel); err != nil {
		return fmt.Errorf("ensure forex_selection: %w", err)
	}
	schemaPrefs := `
		CREATE TABLE IF NOT EXISTS forex_prefs (
			user_id VARCHAR(64) PRIMARY KEY,
			sort_mode VARCHAR(16) NOT NULL DEFAULT 'newest',
			updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
	`
	if _, err := r.db.Exec(schemaPrefs); err != nil {
		return fmt.Errorf("ensure forex_prefs: %w", err)
	}
	return nil
}

// Favorites

type ForexFavoriteRow struct {
	ID        int64  `db:"id" json:"id"`
	UserID    string `db:"user_id" json:"user_id"`
	Base      string `db:"base" json:"base"`
	Quote     string `db:"quote" json:"quote"`
	CreatedAt string `db:"created_at" json:"created_at"`
}

func (r *ForexRepository) ListFavorites(userID string) ([]ForexFavoriteRow, error) {
	rows := []ForexFavoriteRow{}
	if err := r.db.Select(&rows, `SELECT id, user_id, base, quote, created_at FROM forex_favorites WHERE user_id=? ORDER BY created_at DESC`, userID); err != nil {
		return nil, err
	}
	return rows, nil
}

func (r *ForexRepository) AddFavorite(userID, base, quote string) (int64, error) {
	res, err := r.db.Exec(`INSERT INTO forex_favorites (user_id, base, quote) VALUES (?, UPPER(?), UPPER(?)) ON DUPLICATE KEY UPDATE created_at = CURRENT_TIMESTAMP`, userID, base, quote)
	if err != nil {
		return 0, err
	}
	id, _ := res.LastInsertId()
	return id, nil
}

func (r *ForexRepository) DeleteFavorite(id int64, userID string) error {
	_, err := r.db.Exec(`DELETE FROM forex_favorites WHERE id=? AND user_id=?`, id, userID)
	return err
}

// Last selection

type ForexSelectionRow struct {
	UserID    string `db:"user_id" json:"user_id"`
	LastBase  string `db:"last_base" json:"last_base"`
	LastQuote string `db:"last_quote" json:"last_quote"`
	UpdatedAt string `db:"updated_at" json:"updated_at"`
}

func (r *ForexRepository) GetSelection(userID string) (*ForexSelectionRow, error) {
	var row ForexSelectionRow
	err := r.db.Get(&row, `SELECT user_id, last_base, last_quote, updated_at FROM forex_selection WHERE user_id=?`, userID)
	if err != nil {
		return nil, err
	}
	return &row, nil
}

func (r *ForexRepository) UpsertSelection(userID, base, quote string) error {
	_, err := r.db.Exec(`INSERT INTO forex_selection (user_id, last_base, last_quote) VALUES (?, UPPER(?), UPPER(?)) ON DUPLICATE KEY UPDATE last_base=VALUES(last_base), last_quote=VALUES(last_quote), updated_at=CURRENT_TIMESTAMP`, userID, base, quote)
	return err
}

// Sort mode prefs
func (r *ForexRepository) GetSortMode(userID string) (string, error) {
	var mode string
	err := r.db.Get(&mode, `SELECT sort_mode FROM forex_prefs WHERE user_id=?`, userID)
	if err != nil {
		// if no row, default
		return "newest", nil
	}
	if mode == "" {
		mode = "newest"
	}
	return mode, nil
}

func (r *ForexRepository) SetSortMode(userID, mode string) error {
	if mode != "newest" && mode != "alpha" {
		mode = "newest"
	}
	_, err := r.db.Exec(`INSERT INTO forex_prefs (user_id, sort_mode) VALUES (?, ?) ON DUPLICATE KEY UPDATE sort_mode=VALUES(sort_mode), updated_at=CURRENT_TIMESTAMP`, userID, mode)
	return err
}
