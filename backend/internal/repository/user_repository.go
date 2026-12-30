package repository

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"strings"
	"time"

	"github.com/go-sql-driver/mysql"
	"github.com/google/uuid"
	"github.com/jmoiron/sqlx"
	"golang.org/x/crypto/bcrypt"

	"fulmio/backend/internal/models"
)

type UserRepository struct {
	db *sqlx.DB
}

// SetSharesDefaultList decides whether a user shares the default shopping list with the admins
func (r *UserRepository) SetSharesDefaultList(userID string, shares bool) error {
	_, err := r.db.Exec(`UPDATE users SET shares_default_list = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, shares, userID)
	if err != nil {
		return fmt.Errorf("failed to set shares_default_list: %w", err)
	}
	return nil
}

// ListAuthUsers returns users without password (id, username, is_admin, flags, created_at, updated_at)
func (r *UserRepository) ListAuthUsers() ([]models.User, error) {
	query := `
        SELECT id, username, is_admin, shares_default_list, theme_preference, language, weather_model, weather_view_mode, use_gps_default, dashboard_widget_order, module_permissions, enabled_modules, last_activity, created_at, updated_at
        FROM users
        ORDER BY created_at DESC
    `
	var users []models.User
	if err := r.db.Select(&users, query); err != nil {
		return nil, fmt.Errorf("failed to list users: %w", err)
	}
	for i := range users {
		users[i].ParseModulePermissions()
	}
	return users, nil
}

// UpdateUsername updates a user's username
func (r *UserRepository) UpdateUsername(userID, newUsername string) error {
	// check duplicate
	existing, err := r.GetUserByUsername(newUsername)
	if err != nil {
		return fmt.Errorf("failed to check username: %w", err)
	}
	if existing != nil && existing.ID != userID {
		return ErrUsernameTaken
	}
	_, err = r.db.Exec(`UPDATE users SET username = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, newUsername, userID)
	if err != nil {
		return fmt.Errorf("failed to update username: %w", usernameTaken(err))
	}
	return nil
}

// UpdatePassword updates a user's password (hashed)
func (r *UserRepository) UpdatePassword(userID, newPassword string) error {
	hashedPassword, err := bcrypt.GenerateFromPassword([]byte(newPassword), bcrypt.DefaultCost)
	if err != nil {
		return fmt.Errorf("failed to hash password: %w", err)
	}
	_, err = r.db.Exec(`UPDATE users SET password = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, string(hashedPassword), userID)
	if err != nil {
		return fmt.Errorf("failed to update password: %w", err)
	}
	return nil
}

// ReplacePassword sets a new password and ends every session of the account
// (token_version) in one statement. As two steps, a failed second one left
// the old sessions alive although the password had changed.
func (r *UserRepository) ReplacePassword(userID, newPassword string) error {
	hashed, err := bcrypt.GenerateFromPassword([]byte(newPassword), bcrypt.DefaultCost)
	if err != nil {
		return fmt.Errorf("failed to hash password: %w", err)
	}
	ok, err := r.changePassword(userID, `UPDATE users SET password = ?, token_version = token_version + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
		string(hashed), userID)
	if err != nil {
		return fmt.Errorf("failed to replace password: %w", err)
	}
	if !ok {
		return fmt.Errorf("failed to replace password: user %s not found", userID)
	}
	return nil
}

// changePassword runs the update and, with it, ends everything that works
// without the password: a phone somebody has lost must not go on showing
// messages, a copied widget token must not go on telling where they live, and
// no other device may come in with a code from before (crew_key_passes).
// Either all of it happens or nothing. Devices that sign in again switch push
// on again by themselves (lib/push/device.ts), a widget needs a new token.
func (r *UserRepository) changePassword(userID, update string, args ...any) (changed bool, err error) {
	tx, err := r.db.Beginx()
	if err != nil {
		return false, err
	}
	defer tx.Rollback()
	res, err := tx.Exec(update, args...)
	if err != nil {
		return false, err
	}
	if n, err := res.RowsAffected(); err != nil || n == 0 {
		return false, err
	}
	for _, table := range []string{"push_subscriptions", "weather_widget_tokens", "crew_key_passes"} {
		if _, err := tx.Exec(`DELETE FROM `+table+` WHERE user_id = ?`, userID); err != nil {
			return false, err
		}
	}
	return true, tx.Commit()
}

// ResetPasswordWithCode sets a new password and a new recovery code and ends
// every session, in one statement and only while oldCodeHash is still the
// stored code: two resets with the same code cannot both succeed. ok=false
// means the code was used in between; then nothing changed. Before, password,
// sessions and code were three steps, and a failed last one showed the user a
// new code that never worked while the old one stayed valid.
func (r *UserRepository) ResetPasswordWithCode(userID, newPassword, oldCodeHash, newCodeHash string) (ok bool, err error) {
	hashed, err := bcrypt.GenerateFromPassword([]byte(newPassword), bcrypt.DefaultCost)
	if err != nil {
		return false, fmt.Errorf("failed to hash password: %w", err)
	}
	ok, err = r.changePassword(userID, `UPDATE users
		SET password = ?, recovery_code_hash = ?, token_version = token_version + 1, updated_at = CURRENT_TIMESTAMP
		WHERE id = ? AND recovery_code_hash = ?`,
		string(hashed), newCodeHash, userID, oldCodeHash)
	if err != nil {
		return false, fmt.Errorf("failed to reset password: %w", err)
	}
	return ok, nil
}

// SetAdmin toggles admin flag for a user
func (r *UserRepository) SetAdmin(userID string, isAdmin bool) error {
	_, err := r.db.Exec(`UPDATE users SET is_admin = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, isAdmin, userID)
	if err != nil {
		return fmt.Errorf("failed to set admin: %w", err)
	}
	return nil
}

// Ping checks DB connectivity
func (r *UserRepository) Ping() error {
	return r.db.DB.Ping()
}

// usersTable is where a new installation begins. All other columns follow below.
const usersTable = `CREATE TABLE IF NOT EXISTS users (
	id VARCHAR(36) NOT NULL PRIMARY KEY,
	username VARCHAR(50) NOT NULL,
	password VARCHAR(255) NOT NULL,
	created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
	updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	UNIQUE INDEX uq_users_username (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`

// ErrUsernameTaken: the database has the last word, two people can ask for the
// same name in the same moment.
var ErrUsernameTaken = errors.New("username already exists")

func usernameTaken(err error) error {
	var clash *mysql.MySQLError
	if errors.As(err, &clash) && clash.Number == 1062 && strings.Contains(clash.Message, "uq_users_username") {
		return ErrUsernameTaken
	}
	return err
}

// EnsureSchema creates the users table, or adds what an older one lacks
func (r *UserRepository) EnsureSchema() error {
	if _, err := r.db.Exec(usersTable); err != nil {
		return fmt.Errorf("failed to create users table: %w", err)
	}
	// Tables from before December 2026 allow a name twice. Should that have
	// happened, somebody has to decide which account keeps it.
	if _, err := r.db.Exec(`ALTER TABLE users ADD UNIQUE INDEX IF NOT EXISTS uq_users_username (username)`); err != nil {
		log.Printf("[WARN] users: a name exists more than once, rename one of the accounts: %v", err)
	}
	// Add column if not exists
	_, err := r.db.Exec(`ALTER TABLE users ADD COLUMN IF NOT EXISTS is_admin BOOLEAN NOT NULL DEFAULT FALSE`)
	if err != nil {
		// MariaDB/MySQL before 8.0 may not support IF NOT EXISTS on ADD COLUMN
		// Try a safer approach: check column existence
		var cnt int
		q := `SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_NAME = 'users' AND COLUMN_NAME = 'is_admin'`
		if err2 := r.db.Get(&cnt, q); err2 == nil && cnt == 0 {
			if _, err3 := r.db.Exec(`ALTER TABLE users ADD COLUMN is_admin BOOLEAN NOT NULL DEFAULT FALSE`); err3 != nil {
				return fmt.Errorf("failed to add is_admin column: %w", err3)
			}
		}
	}

	// Whether somebody shares the default shopping list with the admins
	if _, err := r.db.Exec(`ALTER TABLE users ADD COLUMN IF NOT EXISTS shares_default_list BOOLEAN NOT NULL DEFAULT FALSE`); err != nil {
		return fmt.Errorf("failed to add shares_default_list column: %w", err)
	}
	// Ensure theme_preference column
	if _, err := r.db.Exec(`ALTER TABLE users ADD COLUMN IF NOT EXISTS theme_preference VARCHAR(20) NOT NULL DEFAULT 'system'`); err != nil {
		var cnt int
		if err2 := r.db.Get(&cnt, `SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_NAME = 'users' AND COLUMN_NAME = 'theme_preference'`); err2 == nil && cnt == 0 {
			if _, err3 := r.db.Exec(`ALTER TABLE users ADD COLUMN theme_preference VARCHAR(20) NOT NULL DEFAULT 'system'`); err3 != nil {
				return fmt.Errorf("failed to add theme_preference column: %w", err3)
			}
		}
	}
	_, _ = r.db.Exec(`UPDATE users SET theme_preference = 'system' WHERE theme_preference IS NULL OR theme_preference = ''`)
	// Accounts from before there was a choice stay German
	if _, err := r.db.Exec(`ALTER TABLE users ADD COLUMN IF NOT EXISTS language VARCHAR(10) NOT NULL DEFAULT 'de'`); err != nil {
		return fmt.Errorf("failed to add language column: %w", err)
	}
	// Ensure weather_model column
	if _, err := r.db.Exec(`ALTER TABLE users ADD COLUMN IF NOT EXISTS weather_model VARCHAR(64) NOT NULL DEFAULT 'best_match'`); err != nil {
		var cnt int
		if err2 := r.db.Get(&cnt, `SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_NAME = 'users' AND COLUMN_NAME = 'weather_model'`); err2 == nil && cnt == 0 {
			if _, err3 := r.db.Exec(`ALTER TABLE users ADD COLUMN weather_model VARCHAR(64) NOT NULL DEFAULT 'best_match'`); err3 != nil {
				return fmt.Errorf("failed to add weather_model column: %w", err3)
			}
		}
	}
	_, _ = r.db.Exec(`UPDATE users SET weather_model = 'best_match' WHERE weather_model IS NULL OR weather_model = ''`)
	// Ensure use_gps_default column
	if _, err := r.db.Exec(`ALTER TABLE users ADD COLUMN IF NOT EXISTS use_gps_default BOOLEAN NOT NULL DEFAULT FALSE`); err != nil {
		var cnt int
		if err2 := r.db.Get(&cnt, `SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_NAME = 'users' AND COLUMN_NAME = 'use_gps_default'`); err2 == nil && cnt == 0 {
			if _, err3 := r.db.Exec(`ALTER TABLE users ADD COLUMN use_gps_default BOOLEAN NOT NULL DEFAULT FALSE`); err3 != nil {
				return fmt.Errorf("failed to add use_gps_default column: %w", err3)
			}
		}
	}
	// Ensure token_version column
	if _, err := r.db.Exec(`ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INT NOT NULL DEFAULT 0`); err != nil {
		var cnt int
		if err2 := r.db.Get(&cnt, `SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_NAME = 'users' AND COLUMN_NAME = 'token_version'`); err2 == nil && cnt == 0 {
			if _, err3 := r.db.Exec(`ALTER TABLE users ADD COLUMN token_version INT NOT NULL DEFAULT 0`); err3 != nil {
				return fmt.Errorf("failed to add token_version column: %w", err3)
			}
		}
	}
	// Ensure dashboard_widget_order column
	if _, err := r.db.Exec(`ALTER TABLE users ADD COLUMN IF NOT EXISTS dashboard_widget_order TEXT NOT NULL DEFAULT ''`); err != nil {
		var cnt int
		if err2 := r.db.Get(&cnt, `SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_NAME = 'users' AND COLUMN_NAME = 'dashboard_widget_order'`); err2 == nil && cnt == 0 {
			if _, err3 := r.db.Exec(`ALTER TABLE users ADD COLUMN dashboard_widget_order TEXT NOT NULL DEFAULT ''`); err3 != nil {
				return fmt.Errorf("failed to add dashboard_widget_order column: %w", err3)
			}
		}
	}
	// Ensure module_permissions column (JSON)
	if _, err := r.db.Exec(`ALTER TABLE users ADD COLUMN IF NOT EXISTS module_permissions JSON`); err != nil {
		var cnt int
		if err2 := r.db.Get(&cnt, `SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_NAME = 'users' AND COLUMN_NAME = 'module_permissions'`); err2 == nil && cnt == 0 {
			if _, err3 := r.db.Exec(`ALTER TABLE users ADD COLUMN module_permissions JSON`); err3 != nil {
				return fmt.Errorf("failed to add module_permissions column: %w", err3)
			}
		}
	}
	// Ensure enabled_modules column (JSON) - user's own selection from allowed modules
	if _, err := r.db.Exec(`ALTER TABLE users ADD COLUMN IF NOT EXISTS enabled_modules JSON`); err != nil {
		var cnt int
		if err2 := r.db.Get(&cnt, `SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_NAME = 'users' AND COLUMN_NAME = 'enabled_modules'`); err2 == nil && cnt == 0 {
			if _, err3 := r.db.Exec(`ALTER TABLE users ADD COLUMN enabled_modules JSON`); err3 != nil {
				return fmt.Errorf("failed to add enabled_modules column: %w", err3)
			}
		}
	}
	// Ensure last_activity column
	if _, err := r.db.Exec(`ALTER TABLE users ADD COLUMN IF NOT EXISTS last_activity TIMESTAMP NULL`); err != nil {
		var cnt int
		if err2 := r.db.Get(&cnt, `SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_NAME = 'users' AND COLUMN_NAME = 'last_activity'`); err2 == nil && cnt == 0 {
			if _, err3 := r.db.Exec(`ALTER TABLE users ADD COLUMN last_activity TIMESTAMP NULL`); err3 != nil {
				return fmt.Errorf("failed to add last_activity column: %w", err3)
			}
		}
	}
	// Ensure weather_view_mode column
	if _, err := r.db.Exec(`ALTER TABLE users ADD COLUMN IF NOT EXISTS weather_view_mode VARCHAR(20) NOT NULL DEFAULT 'compact'`); err != nil {
		var cnt int
		if err2 := r.db.Get(&cnt, `SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_NAME = 'users' AND COLUMN_NAME = 'weather_view_mode'`); err2 == nil && cnt == 0 {
			if _, err3 := r.db.Exec(`ALTER TABLE users ADD COLUMN weather_view_mode VARCHAR(20) NOT NULL DEFAULT 'compact'`); err3 != nil {
				return fmt.Errorf("failed to add weather_view_mode column: %w", err3)
			}
		}
	}
	_, _ = r.db.Exec(`UPDATE users SET weather_view_mode = 'standard' WHERE weather_view_mode IS NULL OR weather_view_mode = ''`)
	// Ensure recovery_code_hash column
	if _, err := r.db.Exec(`ALTER TABLE users ADD COLUMN IF NOT EXISTS recovery_code_hash VARCHAR(255) NOT NULL DEFAULT ''`); err != nil {
		var cnt int
		if err2 := r.db.Get(&cnt, `SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_NAME = 'users' AND COLUMN_NAME = 'recovery_code_hash'`); err2 == nil && cnt == 0 {
			if _, err3 := r.db.Exec(`ALTER TABLE users ADD COLUMN recovery_code_hash VARCHAR(255) NOT NULL DEFAULT ''`); err3 != nil {
				return fmt.Errorf("failed to add recovery_code_hash column: %w", err3)
			}
		}
	}
	// Nobody becomes an admin here, least of all by name: anybody can register
	// one. The first admin of a new installation is set in the database.
	return nil
}

// SetThemePreference updates the theme preference for a user
func (r *UserRepository) SetThemePreference(userID, theme string) error {
	_, err := r.db.Exec(`UPDATE users SET theme_preference = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, theme, userID)
	if err != nil {
		return fmt.Errorf("failed to set theme preference: %w", err)
	}
	return nil
}

// SetLanguage stores the language of the app and of what the server writes to a user
func (r *UserRepository) SetLanguage(userID, language string) error {
	if _, err := r.db.Exec(`UPDATE users SET language = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, language, userID); err != nil {
		return fmt.Errorf("failed to set language: %w", err)
	}
	return nil
}

// SetWeatherViewMode updates the weather detail view mode for a user (compact/standard/detail)
func (r *UserRepository) SetWeatherViewMode(userID, mode string) error {
	_, err := r.db.Exec(`UPDATE users SET weather_view_mode = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, mode, userID)
	if err != nil {
		return fmt.Errorf("failed to set weather view mode: %w", err)
	}
	return nil
}

func NewUserRepository(db *sqlx.DB) *UserRepository {
	return &UserRepository{db: db}
}

// GetUserByUsername retrieves a user by username
func (r *UserRepository) GetUserByUsername(username string) (*models.User, error) {
	query := `
		SELECT id, username, password, is_admin, shares_default_list, theme_preference, language, weather_model, weather_view_mode, use_gps_default, dashboard_widget_order, module_permissions, enabled_modules, recovery_code_hash, last_activity, token_version, created_at, updated_at
		FROM users 
		WHERE username = ?
	`

	var user models.User
	err := r.db.Get(&user, query, username)
	if err != nil {
		if err == sql.ErrNoRows {
			return nil, nil
		}
		return nil, fmt.Errorf("failed to get user: %w", err)
	}
	user.ParseModulePermissions()

	return &user, nil
}

// GetUserByID retrieves a user by ID
func (r *UserRepository) GetUserByID(id string) (*models.User, error) {
	query := `
		SELECT id, username, password, is_admin, shares_default_list, theme_preference, language, weather_model, weather_view_mode, use_gps_default, dashboard_widget_order, module_permissions, enabled_modules, recovery_code_hash, last_activity, token_version, created_at, updated_at
		FROM users 
		WHERE id = ?
	`

	var user models.User
	err := r.db.Get(&user, query, id)
	if err != nil {
		if err == sql.ErrNoRows {
			return nil, nil
		}
		return nil, fmt.Errorf("failed to get user: %w", err)
	}
	user.ParseModulePermissions()

	return &user, nil
}

// CreateUser creates a new user with hashed password
func (r *UserRepository) CreateUser(username, password string) (*models.User, error) {
	// Hash the password
	hashedPassword, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return nil, fmt.Errorf("failed to hash password: %w", err)
	}

	user := &models.User{
		ID:                uuid.New().String(),
		Username:          username,
		Password:          string(hashedPassword),
		IsAdmin:           false,
		SharesDefaultList: false,
		ThemePreference:   "system",
		Language:          models.DefaultLanguage,
		WeatherModel:      "best_match",
		UseGpsDefault:     false,
		ModulePermissions: models.DefaultModulePermissions(),
		TokenVersion:      0,
		CreatedAt:         time.Now(),
		UpdatedAt:         time.Now(),
	}

	query := `
		INSERT INTO users (id, username, password, is_admin, shares_default_list, theme_preference, language, weather_model, use_gps_default, module_permissions, token_version, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`

	_, err = r.db.Exec(query, user.ID, user.Username, user.Password, user.IsAdmin, user.SharesDefaultList, user.ThemePreference, user.Language, user.WeatherModel, user.UseGpsDefault, user.ModulePermissionsJSON(), user.TokenVersion, user.CreatedAt, user.UpdatedAt)
	if err != nil {
		return nil, fmt.Errorf("failed to create user: %w", usernameTaken(err))
	}

	return user, nil
}

// CreateUserSelfRegister creates a new user via self-registration with custom permissions and enabled modules
func (r *UserRepository) CreateUserSelfRegister(username, password, language string, modulePerms, enabledModules models.ModulePermissions) (*models.User, error) {
	hashedPassword, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return nil, fmt.Errorf("failed to hash password: %w", err)
	}

	user := &models.User{
		ID:                uuid.New().String(),
		Username:          username,
		Password:          string(hashedPassword),
		IsAdmin:           false,
		SharesDefaultList: false,
		ThemePreference:   "system",
		Language:          models.LanguageOr(language),
		WeatherModel:      "best_match",
		UseGpsDefault:     false,
		ModulePermissions: modulePerms,
		EnabledModules:    enabledModules,
		TokenVersion:      0,
		CreatedAt:         time.Now(),
		UpdatedAt:         time.Now(),
	}

	query := `
		INSERT INTO users (id, username, password, is_admin, shares_default_list, theme_preference, language, weather_model, use_gps_default, module_permissions, enabled_modules, recovery_code_hash, token_version, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`

	_, err = r.db.Exec(query, user.ID, user.Username, user.Password, user.IsAdmin, user.SharesDefaultList, user.ThemePreference, user.Language, user.WeatherModel, user.UseGpsDefault, user.ModulePermissionsJSON(), user.EnabledModulesJSON(), user.RecoveryCodeHash, user.TokenVersion, user.CreatedAt, user.UpdatedAt)
	if err != nil {
		return nil, fmt.Errorf("failed to create user: %w", usernameTaken(err))
	}

	return user, nil
}

// ValidatePassword checks if the provided password matches the user's password
func (r *UserRepository) ValidatePassword(user *models.User, password string) bool {
	err := bcrypt.CompareHashAndPassword([]byte(user.Password), []byte(password))
	return err == nil
}

// IncrementTokenVersion revokes all existing tokens for the user by bumping token_version
func (r *UserRepository) IncrementTokenVersion(userID string) error {
	_, err := r.db.Exec(`UPDATE users SET token_version = token_version + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, userID)
	if err != nil {
		return fmt.Errorf("failed to increment token_version: %w", err)
	}
	return nil
}

// SetWeatherModel updates the weather model preference for a user
func (r *UserRepository) SetWeatherModel(userID, model string) error {
	_, err := r.db.Exec(`UPDATE users SET weather_model = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, model, userID)
	if err != nil {
		return fmt.Errorf("failed to set weather model: %w", err)
	}
	return nil
}

// SetUseGpsDefault updates the use_gps_default preference for a user
func (r *UserRepository) SetUseGpsDefault(userID string, useGps bool) error {
	_, err := r.db.Exec(`UPDATE users SET use_gps_default = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, useGps, userID)
	if err != nil {
		return fmt.Errorf("failed to set use_gps_default: %w", err)
	}
	return nil
}

// SetDashboardWidgetOrder updates the dashboard widget order for a user
func (r *UserRepository) SetDashboardWidgetOrder(userID, order string) error {
	_, err := r.db.Exec(`UPDATE users SET dashboard_widget_order = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, order, userID)
	if err != nil {
		return fmt.Errorf("failed to set dashboard_widget_order: %w", err)
	}
	return nil
}

// SetModulePermissions updates the module permissions for a user
func (r *UserRepository) SetModulePermissions(userID string, perms models.ModulePermissions) error {
	jsonBytes, err := json.Marshal(perms)
	if err != nil {
		return fmt.Errorf("failed to marshal permissions: %w", err)
	}
	_, err = r.db.Exec(`UPDATE users SET module_permissions = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, string(jsonBytes), userID)
	if err != nil {
		return fmt.Errorf("failed to set module_permissions: %w", err)
	}
	return nil
}

// SetEnabledModules updates the user's own enabled modules selection
func (r *UserRepository) SetEnabledModules(userID string, modules models.ModulePermissions) error {
	jsonBytes, err := json.Marshal(modules)
	if err != nil {
		return fmt.Errorf("failed to marshal enabled_modules: %w", err)
	}
	_, err = r.db.Exec(`UPDATE users SET enabled_modules = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, string(jsonBytes), userID)
	if err != nil {
		return fmt.Errorf("failed to set enabled_modules: %w", err)
	}
	return nil
}

// UpdateLastActivity updates the last_activity timestamp for a user
func (r *UserRepository) UpdateLastActivity(userID string) error {
	_, err := r.db.Exec(`UPDATE users SET last_activity = CURRENT_TIMESTAMP WHERE id = ?`, userID)
	if err != nil {
		return fmt.Errorf("failed to update last_activity: %w", err)
	}
	return nil
}

// SetRecoveryCodeHash updates the recovery code hash for a user
func (r *UserRepository) SetRecoveryCodeHash(userID, hash string) error {
	_, err := r.db.Exec(`UPDATE users SET recovery_code_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, hash, userID)
	if err != nil {
		return fmt.Errorf("failed to set recovery_code_hash: %w", err)
	}
	return nil
}

// GetUserCount returns the total number of users
func (r *UserRepository) GetUserCount() (int, error) {
	var count int
	err := r.db.Get(&count, `SELECT COUNT(*) FROM users`)
	return count, err
}
