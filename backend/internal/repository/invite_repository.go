package repository

import (
	"database/sql"
	"encoding/json"
	"fmt"

	"github.com/google/uuid"
	"github.com/jmoiron/sqlx"

	"fulmio/backend/internal/models"
)

// InviteRepository manages admin-created invitation links.
// All time comparisons happen in SQL (NOW()) to stay consistent.
type InviteRepository struct {
	db *sqlx.DB
}

func NewInviteRepository(db *sqlx.DB) *InviteRepository {
	return &InviteRepository{db: db}
}

// EnsureSchema creates the invite tables (no changes to users)
func (r *InviteRepository) EnsureSchema() error {
	if _, err := r.db.Exec(`
		CREATE TABLE IF NOT EXISTS user_invites (
			id CHAR(36) NOT NULL PRIMARY KEY,
			token_hash CHAR(64) NOT NULL,
			label VARCHAR(100) NOT NULL DEFAULT '',
			module_permissions JSON NOT NULL,
			max_uses INT NOT NULL DEFAULT 1,
			use_count INT NOT NULL DEFAULT 0,
			expires_at TIMESTAMP NULL DEFAULT NULL,
			revoked_at TIMESTAMP NULL DEFAULT NULL,
			created_by CHAR(36) NULL,
			created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
			UNIQUE KEY uq_user_invites_token_hash (token_hash),
			INDEX idx_user_invites_created_at (created_at)
		)`); err != nil {
		return fmt.Errorf("failed to create user_invites table: %w", err)
	}
	if _, err := r.db.Exec(`
		CREATE TABLE IF NOT EXISTS user_invite_uses (
			id INT AUTO_INCREMENT PRIMARY KEY,
			invite_id CHAR(36) NOT NULL,
			user_id CHAR(36) NOT NULL,
			used_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
			INDEX idx_user_invite_uses_invite (invite_id),
			INDEX idx_user_invite_uses_user (user_id)
		)`); err != nil {
		return fmt.Errorf("failed to create user_invite_uses table: %w", err)
	}
	return nil
}

const inviteSelectColumns = `
	id, label, module_permissions, max_uses, use_count, expires_at, revoked_at,
	COALESCE(created_by, '') AS created_by, created_at,
	CASE
		WHEN revoked_at IS NOT NULL THEN 'revoked'
		WHEN use_count >= max_uses THEN 'used_up'
		WHEN expires_at IS NOT NULL AND expires_at <= NOW() THEN 'expired'
		ELSE 'active'
	END AS status`

// Create stores a new invite. expiresInDays = 0 means no expiry.
func (r *InviteRepository) Create(tokenHash, label string, perms models.ModulePermissions, maxUses, expiresInDays int, createdBy string) (*models.Invite, error) {
	permsJSON, err := json.Marshal(perms)
	if err != nil {
		return nil, err
	}
	id := uuid.New().String()
	expiresExpr := "NULL"
	if expiresInDays > 0 {
		expiresExpr = fmt.Sprintf("DATE_ADD(NOW(), INTERVAL %d DAY)", expiresInDays)
	}
	_, err = r.db.Exec(`
		INSERT INTO user_invites (id, token_hash, label, module_permissions, max_uses, expires_at, created_by)
		VALUES (?, ?, ?, ?, ?, `+expiresExpr+`, ?)`,
		id, tokenHash, label, string(permsJSON), maxUses, createdBy)
	if err != nil {
		return nil, fmt.Errorf("failed to create invite: %w", err)
	}
	return r.GetByID(id)
}

// GetByID returns an invite (without used_by) or nil if not found
func (r *InviteRepository) GetByID(id string) (*models.Invite, error) {
	var inv models.Invite
	err := r.db.Get(&inv, `SELECT `+inviteSelectColumns+` FROM user_invites WHERE id = ?`, id)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	inv.ParseModulePermissions()
	inv.UsedBy = []models.InviteUse{}
	return &inv, nil
}

// List returns all invites, newest first, including registered users
func (r *InviteRepository) List() ([]models.Invite, error) {
	invites := []models.Invite{}
	if err := r.db.Select(&invites, `SELECT `+inviteSelectColumns+` FROM user_invites ORDER BY created_at DESC, id`); err != nil {
		return nil, err
	}
	uses := []models.InviteUse{}
	if err := r.db.Select(&uses, `SELECT invite_id, user_id, '' AS username, used_at FROM user_invite_uses ORDER BY used_at, id`); err != nil {
		return nil, err
	}
	// Resolve usernames separately (no JOIN: users may use a different collation;
	// deleted users simply keep an empty username)
	usernames := map[string]string{}
	if len(uses) > 0 {
		ids := make([]string, 0, len(uses))
		for _, u := range uses {
			ids = append(ids, u.UserID)
		}
		q, args, err := sqlx.In(`SELECT id, username FROM users WHERE id IN (?)`, ids)
		if err != nil {
			return nil, err
		}
		rows := []struct {
			ID       string `db:"id"`
			Username string `db:"username"`
		}{}
		if err := r.db.Select(&rows, r.db.Rebind(q), args...); err != nil {
			return nil, err
		}
		for _, row := range rows {
			usernames[row.ID] = row.Username
		}
	}
	byInvite := map[string][]models.InviteUse{}
	for _, u := range uses {
		u.Username = usernames[u.UserID]
		byInvite[u.InviteID] = append(byInvite[u.InviteID], u)
	}
	for i := range invites {
		invites[i].ParseModulePermissions()
		invites[i].UsedBy = byInvite[invites[i].ID]
		if invites[i].UsedBy == nil {
			invites[i].UsedBy = []models.InviteUse{}
		}
	}
	return invites, nil
}

// GetValidByTokenHash returns the invite if it is currently usable, otherwise nil
func (r *InviteRepository) GetValidByTokenHash(tokenHash string) (*models.Invite, error) {
	var inv models.Invite
	err := r.db.Get(&inv, `SELECT `+inviteSelectColumns+` FROM user_invites
		WHERE token_hash = ? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > NOW()) AND use_count < max_uses`, tokenHash)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	inv.ParseModulePermissions()
	return &inv, nil
}

// Consume atomically uses one slot of a valid invite. Returns nil if the invite is not usable.
func (r *InviteRepository) Consume(tokenHash string) (*models.Invite, error) {
	res, err := r.db.Exec(`UPDATE user_invites SET use_count = use_count + 1
		WHERE token_hash = ? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > NOW()) AND use_count < max_uses`, tokenHash)
	if err != nil {
		return nil, err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return nil, err
	}
	if n != 1 {
		return nil, nil
	}
	var inv models.Invite
	if err := r.db.Get(&inv, `SELECT `+inviteSelectColumns+` FROM user_invites WHERE token_hash = ?`, tokenHash); err != nil {
		return nil, err
	}
	inv.ParseModulePermissions()
	return &inv, nil
}

// Release gives back a slot taken by Consume (e.g. when user creation failed)
func (r *InviteRepository) Release(id string) error {
	_, err := r.db.Exec(`UPDATE user_invites SET use_count = use_count - 1 WHERE id = ? AND use_count > 0`, id)
	return err
}

// RecordUse stores which user registered via the invite
func (r *InviteRepository) RecordUse(inviteID, userID string) error {
	_, err := r.db.Exec(`INSERT INTO user_invite_uses (invite_id, user_id) VALUES (?, ?)`, inviteID, userID)
	return err
}

// Revoke marks an invite as revoked (history is kept). Returns false if not found.
func (r *InviteRepository) Revoke(id string) (bool, error) {
	res, err := r.db.Exec(`UPDATE user_invites SET revoked_at = COALESCE(revoked_at, NOW()) WHERE id = ?`, id)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return false, err
	}
	if n == 0 {
		// MySQL reports 0 affected rows if nothing changed; check existence
		var cnt int
		if err := r.db.Get(&cnt, `SELECT COUNT(*) FROM user_invites WHERE id = ?`, id); err != nil {
			return false, err
		}
		return cnt > 0, nil
	}
	return true, nil
}
