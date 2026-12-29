package repository

import (
	"database/sql"
	"errors"
	"fmt"
	"log"
	"maps"
	"slices"
	"time"

	"github.com/google/uuid"
	"github.com/jmoiron/sqlx"

	"fulmio/backend/internal/models"
)

type PushRepository struct {
	db *sqlx.DB
}

func NewPushRepository(db *sqlx.DB) *PushRepository {
	return &PushRepository{db: db}
}

const pushPreferencesDDL = `
	CREATE TABLE IF NOT EXISTS push_preferences (
		user_id CHAR(36) PRIMARY KEY,
		report_enabled BOOLEAN NOT NULL DEFAULT TRUE,
		report_time CHAR(5) NOT NULL DEFAULT '08:00',
		rain_enabled BOOLEAN NOT NULL DEFAULT TRUE,
		storm_enabled BOOLEAN NOT NULL DEFAULT TRUE,
		warnings_enabled BOOLEAN NOT NULL DEFAULT TRUE,
		warning_min_severity VARCHAR(16) NOT NULL DEFAULT 'Moderate',
		pollen_enabled BOOLEAN NOT NULL DEFAULT FALSE,
		pollen_types VARCHAR(128) NOT NULL DEFAULT '',
		quiet_enabled BOOLEAN NOT NULL DEFAULT FALSE,
		quiet_start CHAR(5) NOT NULL DEFAULT '22:00',
		quiet_end CHAR(5) NOT NULL DEFAULT '07:00',
		updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
	)`

// pushAlertsSentDDL remembers what was already pushed. It lives in the
// database so a restart or deploy does not repeat active warnings.
const pushAlertsSentDDL = `
	CREATE TABLE IF NOT EXISTS push_alerts_sent (
		user_id CHAR(36) NOT NULL,
		alert_key VARCHAR(128) NOT NULL,
		severity_rank TINYINT NOT NULL DEFAULT 0,
		expires_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
		sent_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
		PRIMARY KEY (user_id, alert_key),
		KEY idx_push_alerts_expires (expires_at)
	)`

const widgetTokensDDL = `
	CREATE TABLE IF NOT EXISTS weather_widget_tokens (
		user_id CHAR(36) PRIMARY KEY,
		token_hash CHAR(64) NOT NULL,
		created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
		UNIQUE KEY uq_widget_token_hash (token_hash)
	)`

// EnsureSchema creates the push tables if they do not exist
func (r *PushRepository) EnsureSchema() error {
	query := `
	CREATE TABLE IF NOT EXISTS push_subscriptions (
		id CHAR(36) PRIMARY KEY,
		user_id CHAR(36) NOT NULL,
		endpoint TEXT NOT NULL,
		p256dh TEXT NOT NULL,
		auth TEXT NOT NULL,
		expiration TIMESTAMP NULL,
		user_agent TEXT NULL,
		time_zone VARCHAR(64) NOT NULL,
		enabled BOOLEAN NOT NULL DEFAULT TRUE,
		last_sent TIMESTAMP NULL,
		created_at TIMESTAMP NOT NULL,
		updated_at TIMESTAMP NOT NULL,
		UNIQUE KEY uk_user_endpoint (user_id(36), endpoint(255))
	)`
	_, err := r.db.Exec(query)
	if err != nil {
		return fmt.Errorf("failed to ensure push_subscriptions schema: %w", err)
	}
	if _, err := r.db.Exec(pushPreferencesDDL); err != nil {
		return fmt.Errorf("failed to ensure push_preferences schema: %w", err)
	}
	if err := r.dropPreferenceColumn("tasks_enabled"); err != nil {
		return err
	}
	if _, err := r.db.Exec(pushAlertsSentDDL); err != nil {
		return fmt.Errorf("failed to ensure push_alerts_sent schema: %w", err)
	}
	if _, err := r.db.Exec(widgetTokensDDL); err != nil {
		return fmt.Errorf("failed to ensure weather_widget_tokens schema: %w", err)
	}
	return nil
}

// ensurePreferenceColumn adds a setting to a table created by an older version.
func (r *PushRepository) ensurePreferenceColumn(column, ddl string) error {
	var cnt int
	const q = `SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'push_preferences' AND COLUMN_NAME = ?`
	if err := r.db.Get(&cnt, q, column); err != nil {
		return fmt.Errorf("failed to check column %s: %w", column, err)
	}
	if cnt > 0 {
		return nil
	}
	if _, err := r.db.Exec("ALTER TABLE push_preferences ADD COLUMN " + ddl); err != nil {
		return fmt.Errorf("failed to add column %s: %w", column, err)
	}
	return nil
}

// dropPreferenceColumn removes a setting whose feature no longer exists.
func (r *PushRepository) dropPreferenceColumn(column string) error {
	var cnt int
	const q = `SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'push_preferences' AND COLUMN_NAME = ?`
	if err := r.db.Get(&cnt, q, column); err != nil {
		return fmt.Errorf("failed to check column %s: %w", column, err)
	}
	if cnt == 0 {
		return nil
	}
	if _, err := r.db.Exec("ALTER TABLE push_preferences DROP COLUMN " + column); err != nil {
		return fmt.Errorf("failed to drop column %s: %w", column, err)
	}
	return nil
}

// HasWidgetToken reports whether the user has a widget access.
func (r *PushRepository) HasWidgetToken(userID string) (bool, error) {
	var count int
	if err := r.db.Get(&count, `SELECT COUNT(*) FROM weather_widget_tokens WHERE user_id = ?`, userID); err != nil {
		return false, fmt.Errorf("failed to check widget token: %w", err)
	}
	return count > 0, nil
}

// SaveWidgetToken replaces the user's widget access.
func (r *PushRepository) SaveWidgetToken(userID, tokenHash string) error {
	_, err := r.db.Exec(`
	INSERT INTO weather_widget_tokens (user_id, token_hash, created_at) VALUES (?, ?, ?)
	ON DUPLICATE KEY UPDATE token_hash = VALUES(token_hash), created_at = VALUES(created_at)
	`, userID, tokenHash, time.Now())
	if err != nil {
		return fmt.Errorf("failed to save widget token: %w", err)
	}
	return nil
}

// DeleteWidgetToken removes the user's widget access.
func (r *PushRepository) DeleteWidgetToken(userID string) error {
	if _, err := r.db.Exec(`DELETE FROM weather_widget_tokens WHERE user_id = ?`, userID); err != nil {
		return fmt.Errorf("failed to delete widget token: %w", err)
	}
	return nil
}

// GetWidgetTokenUser returns the user of a token hash, or "" if it is unknown.
func (r *PushRepository) GetWidgetTokenUser(tokenHash string) (string, error) {
	var userID string
	err := r.db.Get(&userID, `SELECT user_id FROM weather_widget_tokens WHERE token_hash = ?`, tokenHash)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("failed to look up widget token: %w", err)
	}
	return userID, nil
}

// GetPreferences returns the user's settings, or the defaults without a row.
func (r *PushRepository) GetPreferences(userID string) (models.PushPreferences, error) {
	var prefs models.PushPreferences
	err := r.db.Get(&prefs, `SELECT * FROM push_preferences WHERE user_id = ?`, userID)
	if errors.Is(err, sql.ErrNoRows) {
		return models.DefaultPushPreferences(userID), nil
	}
	if err != nil {
		return prefs, fmt.Errorf("failed to get push preferences: %w", err)
	}
	prefs.Stored = true
	return prefs, nil
}

// GetPreferencesForUsers returns settings for all users in one query. Users
// without a row get the defaults.
func (r *PushRepository) GetPreferencesForUsers(userIDs []string) (map[string]models.PushPreferences, error) {
	out := make(map[string]models.PushPreferences, len(userIDs))
	if len(userIDs) == 0 {
		return out, nil
	}
	for _, id := range userIDs {
		out[id] = models.DefaultPushPreferences(id)
	}
	query, args, err := sqlx.In(`SELECT * FROM push_preferences WHERE user_id IN (?)`, userIDs)
	if err != nil {
		return nil, err
	}
	var rows []models.PushPreferences
	if err := r.db.Select(&rows, r.db.Rebind(query), args...); err != nil {
		return nil, fmt.Errorf("failed to get push preferences: %w", err)
	}
	for _, row := range rows {
		out[row.UserID] = row
	}
	return out, nil
}

// SavePreferences inserts or replaces the user's settings.
func (r *PushRepository) SavePreferences(prefs *models.PushPreferences) error {
	prefs.UpdatedAt = time.Now()
	_, err := r.db.NamedExec(`
	INSERT INTO push_preferences
		(user_id, report_enabled, report_time, rain_enabled, storm_enabled, warnings_enabled,
		 warning_min_severity, pollen_enabled, pollen_types, quiet_enabled, quiet_start, quiet_end, updated_at)
	VALUES
		(:user_id, :report_enabled, :report_time, :rain_enabled, :storm_enabled, :warnings_enabled,
		 :warning_min_severity, :pollen_enabled, :pollen_types, :quiet_enabled, :quiet_start, :quiet_end, :updated_at)
	ON DUPLICATE KEY UPDATE
		report_enabled = VALUES(report_enabled),
		report_time = VALUES(report_time),
		rain_enabled = VALUES(rain_enabled),
		storm_enabled = VALUES(storm_enabled),
		warnings_enabled = VALUES(warnings_enabled),
		warning_min_severity = VALUES(warning_min_severity),
		pollen_enabled = VALUES(pollen_enabled),
		pollen_types = VALUES(pollen_types),
		quiet_enabled = VALUES(quiet_enabled),
		quiet_start = VALUES(quiet_start),
		quiet_end = VALUES(quiet_end),
		updated_at = VALUES(updated_at)
	`, prefs)
	if err != nil {
		return fmt.Errorf("failed to save push preferences: %w", err)
	}
	return nil
}

// GetAlertsSent returns the remembered alerts of the given users that ended
// after since, keyed by user and alert. PruneAlertsSent removes older rows.
func (r *PushRepository) GetAlertsSent(userIDs []string, since time.Time) (map[string]map[string]models.PushAlertSent, error) {
	out := make(map[string]map[string]models.PushAlertSent, len(userIDs))
	if len(userIDs) == 0 {
		return out, nil
	}
	query, args, err := sqlx.In(`SELECT * FROM push_alerts_sent WHERE user_id IN (?) AND expires_at > ?`, userIDs, since)
	if err != nil {
		return nil, err
	}
	var rows []models.PushAlertSent
	if err := r.db.Select(&rows, r.db.Rebind(query), args...); err != nil {
		return nil, fmt.Errorf("failed to get sent alerts: %w", err)
	}
	for _, row := range rows {
		if out[row.UserID] == nil {
			out[row.UserID] = make(map[string]models.PushAlertSent)
		}
		out[row.UserID][row.AlertKey] = row
	}
	return out, nil
}

// SaveAlertSent records an alert, or raises severity and expiry of a known
// one. Neither ever goes down, so a renewed warning cannot be pushed twice.
func (r *PushRepository) SaveAlertSent(alert models.PushAlertSent) error {
	_, err := r.db.NamedExec(`
	INSERT INTO push_alerts_sent (user_id, alert_key, severity_rank, expires_at, sent_at)
	VALUES (:user_id, :alert_key, :severity_rank, :expires_at, :sent_at)
	ON DUPLICATE KEY UPDATE
		severity_rank = GREATEST(severity_rank, VALUES(severity_rank)),
		expires_at = GREATEST(expires_at, VALUES(expires_at)),
		sent_at = VALUES(sent_at)
	`, alert)
	if err != nil {
		return fmt.Errorf("failed to save sent alert: %w", err)
	}
	return nil
}

// PruneAlertsSent removes rows that expired before the cutoff.
func (r *PushRepository) PruneAlertsSent(before time.Time) error {
	if _, err := r.db.Exec(`DELETE FROM push_alerts_sent WHERE expires_at < ?`, before); err != nil {
		return fmt.Errorf("failed to prune sent alerts: %w", err)
	}
	return nil
}

// Upsert signs a device up. An endpoint belongs to one browser and so to one
// account at a time: whoever had it before gets nothing there any more.
// Otherwise the messages of both arrive on the same screen.
func (r *PushRepository) Upsert(sub *models.PushSubscription) error {
	if sub.ID == "" {
		sub.ID = uuid.New().String()
	}
	now := time.Now()
	sub.UpdatedAt = now
	if sub.CreatedAt.IsZero() {
		sub.CreatedAt = now
	}
	query := `
	INSERT INTO push_subscriptions
		(id, user_id, endpoint, p256dh, auth, expiration, user_agent, time_zone, enabled, last_sent, created_at, updated_at)
	VALUES
		(:id, :user_id, :endpoint, :p256dh, :auth, :expiration, :user_agent, :time_zone, :enabled, :last_sent, :created_at, :updated_at)
	ON DUPLICATE KEY UPDATE
		p256dh = VALUES(p256dh),
		auth = VALUES(auth),
		expiration = VALUES(expiration),
		user_agent = VALUES(user_agent),
		time_zone = VALUES(time_zone),
		enabled = VALUES(enabled),
		updated_at = VALUES(updated_at)
	`
	tx, err := r.db.Beginx()
	if err != nil {
		return fmt.Errorf("failed to upsert push subscription: %w", err)
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`DELETE FROM push_subscriptions WHERE endpoint = ? AND BINARY endpoint = ? AND user_id <> ?`, sub.Endpoint, sub.Endpoint, sub.UserID); err != nil {
		return fmt.Errorf("failed to release push subscription: %w", err)
	}
	if _, err := tx.NamedExec(query, sub); err != nil {
		return fmt.Errorf("failed to upsert push subscription: %w", err)
	}
	if _, err := tx.Exec(`DELETE FROM push_subscriptions WHERE user_id = ? AND id NOT IN
		(SELECT id FROM (SELECT id FROM push_subscriptions WHERE user_id = ? ORDER BY endpoint = ? DESC, updated_at DESC, id LIMIT ?) newest)`,
		sub.UserID, sub.UserID, sub.Endpoint, models.PushMaxDevices); err != nil {
		return fmt.Errorf("failed to drop old push subscriptions: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("failed to upsert push subscription: %w", err)
	}
	return nil
}

// SwitchOff silences a device from another one. The row stays, by it the
// device itself notices and does not sign up again by itself.
func (r *PushRepository) SwitchOff(userID, id string) error {
	res, err := r.db.Exec(`UPDATE push_subscriptions SET enabled = FALSE, updated_at = ? WHERE id = ? AND user_id = ?`, time.Now(), id, userID)
	if err != nil {
		return fmt.Errorf("failed to switch off device: %w", err)
	}
	if rows, _ := res.RowsAffected(); rows == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// SaveQuietHours changes only these three settings: they apply to all modules
// and have a place of their own, next to the form with those of the weather.
func (r *PushRepository) SaveQuietHours(userID string, enabled bool, start, end string) error {
	prefs, err := r.GetPreferences(userID)
	if err != nil {
		return err
	}
	if !prefs.Stored {
		prefs.QuietEnabled, prefs.QuietStart, prefs.QuietEnd = enabled, start, end
		return r.SavePreferences(&prefs)
	}
	if _, err := r.db.Exec(`UPDATE push_preferences SET quiet_enabled = ?, quiet_start = ?, quiet_end = ?, updated_at = ? WHERE user_id = ?`,
		enabled, start, end, time.Now(), userID); err != nil {
		return fmt.Errorf("failed to save quiet hours: %w", err)
	}
	return nil
}

func (r *PushRepository) DeleteByEndpoint(userID, endpoint string) error {
	res, err := r.db.Exec(`DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?`, userID, endpoint)
	if err != nil {
		return fmt.Errorf("failed to delete subscription: %w", err)
	}
	if rows, _ := res.RowsAffected(); rows == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// DeleteGone removes a subscription the push service reported as gone (404 or
// 410): the browser dropped it, and every tick would try it again.
func (r *PushRepository) DeleteGone(endpoint string) error {
	if _, err := r.db.Exec(`DELETE FROM push_subscriptions WHERE endpoint = ?`, endpoint); err != nil {
		return fmt.Errorf("failed to delete gone subscription: %w", err)
	}
	return nil
}

// speak adds the language of the account to every device. Not with a JOIN: in databases that have grown
// over the years users has another collation than younger tables, and comparing the two columns fails.
// If it goes wrong the messages are in German, that is better than none.
func (r *PushRepository) speak(subs []models.PushSubscription) []models.PushSubscription {
	languages := map[string]string{}
	for _, sub := range subs {
		languages[sub.UserID] = ""
	}
	if len(languages) == 0 {
		return subs
	}
	var rows []struct {
		ID       string `db:"id"`
		Language string `db:"language"`
	}
	query, args, err := sqlx.In(`SELECT id, language FROM users WHERE id IN (?)`, slices.Collect(maps.Keys(languages)))
	if err == nil {
		err = r.db.Select(&rows, r.db.Rebind(query), args...)
	}
	if err != nil {
		log.Printf("push: loading languages failed: %v", err)
	}
	for _, row := range rows {
		languages[row.ID] = row.Language
	}
	for i := range subs {
		subs[i].Language = languages[subs[i].UserID]
	}
	return subs
}

func (r *PushRepository) GetByUser(userID string) ([]models.PushSubscription, error) {
	var subs []models.PushSubscription
	err := r.db.Select(&subs, `SELECT * FROM push_subscriptions WHERE user_id = ?`, userID)
	if err != nil {
		return nil, fmt.Errorf("failed to get subscriptions: %w", err)
	}
	return r.speak(subs), nil
}

func (r *PushRepository) GetEnabled() ([]models.PushSubscription, error) {
	var subs []models.PushSubscription
	// The sizes are checked when a device signs up, this is for older rows
	err := r.db.Select(&subs, `SELECT * FROM push_subscriptions WHERE enabled = TRUE
		AND LENGTH(endpoint) <= ? AND LENGTH(p256dh) <= ? AND LENGTH(auth) <= ? AND LENGTH(COALESCE(user_agent, '')) <= 4 * ?`,
		models.PushMaxEndpoint, models.PushMaxKey, models.PushMaxKey, models.PushMaxUserAgent)
	if err != nil {
		return nil, fmt.Errorf("failed to get enabled subscriptions: %w", err)
	}
	return r.speak(subs), nil
}

func (r *PushRepository) UpdateLastSent(id string, ts time.Time) error {
	_, err := r.db.Exec(`UPDATE push_subscriptions SET last_sent = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, ts, id)
	if err != nil {
		return fmt.Errorf("failed to update last_sent: %w", err)
	}
	return nil
}
