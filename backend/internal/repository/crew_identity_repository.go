package repository

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jmoiron/sqlx"

	"fulmio/backend/internal/models"
)

// Keys of the accounts, see models/crew_identity.go. Older versions stay: what
// was written with them can only be read with the public key of that time.
var crewIdentityDDL = []string{`
	CREATE TABLE IF NOT EXISTS crew_identities (
		user_id CHAR(36) NOT NULL,
		version INT NOT NULL,
		public_key VARCHAR(100) NOT NULL,
		secret TEXT NOT NULL,
		recovery TEXT NOT NULL,
		created_at DATETIME(3) NOT NULL,
		PRIMARY KEY (user_id, version)
	)` + crewOptions, `
	CREATE TABLE IF NOT EXISTS crew_key_passes (
		user_id CHAR(36) PRIMARY KEY,
		slot TEXT NOT NULL,
		valid_until DATETIME(3) NOT NULL
	)` + crewOptions,
	// They stayed until December 30, 2026, see AddIdentity
	`UPDATE crew_identities i JOIN (SELECT user_id, MAX(version) AS version FROM crew_identities GROUP BY user_id) newest ON newest.user_id = i.user_id
		SET i.secret = '', i.recovery = '' WHERE i.version < newest.version AND i.secret <> ''`,
}

// ErrCrewKeysMoved: another device was faster, or this one has old keys.
var ErrCrewKeysMoved = errors.New("crew: other keys by now")

func (r *CrewRepository) ensureIdentitySchema() error {
	for _, ddl := range crewIdentityDDL {
		if _, err := r.db.Exec(ddl); err != nil {
			return fmt.Errorf("failed to ensure crew identity schema: %w", err)
		}
	}
	return nil
}

// Identity is the newest one of an account, nil without any.
func (r *CrewRepository) Identity(userID string) (*models.CrewIdentity, error) {
	var row struct {
		Version  int    `db:"version"`
		Public   string `db:"public_key"`
		Secret   string `db:"secret"`
		Recovery string `db:"recovery"`
	}
	err := r.db.Get(&row, `SELECT version, public_key, secret, recovery FROM crew_identities WHERE user_id = ? ORDER BY version DESC LIMIT 1`, userID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	identity := &models.CrewIdentity{CrewPublicIdentity: models.CrewPublicIdentity{Version: row.Version, Public: row.Public}}
	if err == nil {
		err = errors.Join(json.Unmarshal([]byte(row.Secret), &identity.Secret), json.Unmarshal([]byte(row.Recovery), &identity.Recovery))
	}
	if err != nil {
		return nil, fmt.Errorf("crew identity: %w", err)
	}
	return identity, nil
}

// inKeysTx looks only at rows that exist. The usual level also locks the empty
// place where new ones would go, and two people who set up their keys at the same
// moment got in each other's way there.
func (r *CrewRepository) inKeysTx(what string, run func(tx *sqlx.Tx) error) error {
	return r.inTxAt(what, sql.LevelReadCommitted, run)
}

func crewJSON(value any) string {
	data, _ := json.Marshal(value) // plain texts and numbers, that cannot fail
	return string(data)
}

// AddIdentity stores new keys. They have to follow the newest ones directly:
// two devices that begin at the same time must not both succeed.
func (r *CrewRepository) AddIdentity(userID string, identity models.CrewIdentity) error {
	return r.inKeysTx("add identity", func(tx *sqlx.Tx) error {
		var newest int
		if err := tx.Get(&newest, `SELECT COALESCE(MAX(version), 0) FROM crew_identities WHERE user_id = ? FOR UPDATE`, userID); err != nil {
			return err
		}
		if newest >= models.CrewMaxIdentities {
			return ErrCrewTooMany
		}
		if identity.Version != newest+1 {
			return ErrCrewKeysMoved
		}
		result, err := tx.Exec(`INSERT IGNORE INTO crew_identities (user_id, version, public_key, secret, recovery, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
			userID, identity.Version, identity.Public, crewJSON(identity.Secret), crewJSON(identity.Recovery), time.Now())
		if err != nil {
			return err
		}
		if n, err := result.RowsAffected(); err != nil || n == 0 {
			return errors.Join(ErrCrewKeysMoved, err)
		}
		// Nobody can open the ones before any more, except whoever finds the old code and has a copy of the database
		if _, err := tx.Exec(`UPDATE crew_identities SET secret = '', recovery = '' WHERE user_id = ? AND version < ?`, userID, identity.Version); err != nil {
			return err
		}
		// It would open the keys from before
		_, err = tx.Exec(`DELETE FROM crew_key_passes WHERE user_id = ?`, userID)
		return err
	})
}

// SetRecovery replaces the slot of the recovery code. The code from before opens nothing any more.
func (r *CrewRepository) SetRecovery(userID string, version int, slot models.CrewSlot) error {
	return r.newestOnly("set recovery", userID, version, func(tx *sqlx.Tx) error {
		_, err := tx.Exec(`UPDATE crew_identities SET recovery = ? WHERE user_id = ? AND version = ?`, crewJSON(slot), userID, version)
		return err
	})
}

func (r *CrewRepository) newestOnly(what, userID string, version int, change func(tx *sqlx.Tx) error) error {
	return r.inKeysTx(what, func(tx *sqlx.Tx) error {
		var newest int
		if err := tx.Get(&newest, `SELECT COALESCE(MAX(version), 0) FROM crew_identities WHERE user_id = ? FOR UPDATE`, userID); err != nil {
			return err
		}
		if newest == 0 || newest != version {
			return ErrCrewKeysMoved
		}
		return change(tx)
	})
}

// ---- The code for another device

func (r *CrewRepository) KeepPass(userID string, version int, slot models.CrewSlot, until time.Time) error {
	return r.newestOnly("keep pass", userID, version, func(tx *sqlx.Tx) error {
		_, err := tx.Exec(`REPLACE INTO crew_key_passes (user_id, slot, valid_until) VALUES (?, ?, ?)`, userID, crewJSON(slot), until)
		return err
	})
}

// PassUntil says how long a code is still valid, nil without one.
func (r *CrewRepository) PassUntil(userID string, now time.Time) (*time.Time, error) {
	var until time.Time
	err := r.db.Get(&until, `SELECT valid_until FROM crew_key_passes WHERE user_id = ? AND valid_until > ?`, userID, now)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("crew pass: %w", err)
	}
	return &until, nil
}

func (r *CrewRepository) DropPass(userID string) error {
	if _, err := r.db.Exec(`DELETE FROM crew_key_passes WHERE user_id = ?`, userID); err != nil {
		return fmt.Errorf("crew drop pass: %w", err)
	}
	return nil
}

// ClaimPass hands the slot out and forgets it, so that a code only works once. nil without one.
func (r *CrewRepository) ClaimPass(userID string, now time.Time) (*models.CrewSlot, error) {
	var slot *models.CrewSlot
	err := r.inKeysTx("claim pass", func(tx *sqlx.Tx) error {
		var data string
		err := tx.Get(&data, `SELECT slot FROM crew_key_passes WHERE user_id = ? AND valid_until > ? FOR UPDATE`, userID, now)
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		if err == nil {
			err = json.Unmarshal([]byte(data), &slot)
		}
		if err != nil {
			return err
		}
		_, err = tx.Exec(`DELETE FROM crew_key_passes WHERE user_id = ?`, userID)
		return err
	})
	return slot, err
}

// SweepPasses removes those whose time is over.
func (r *CrewRepository) SweepPasses(now time.Time) error {
	if _, err := r.db.Exec(`DELETE FROM crew_key_passes WHERE valid_until <= ?`, now); err != nil {
		return fmt.Errorf("crew sweep passes: %w", err)
	}
	return nil
}

// ---- Between two people

// PeerIdentities are the public keys of the other person in a direct channel, the
// newest first, none without any. Only for somebody in it: a key for a name
// would tell that there is such an account. The other one may be gone, what was
// written to them can still be read with their old keys.
func (r *CrewRepository) PeerIdentities(channelID, userID string) (peerID string, identities []models.CrewPublicIdentity, err error) {
	var pair string
	err = r.db.Get(&pair, `SELECT c.pair FROM crew_members me JOIN crew_channels c ON c.id = me.channel_id AND c.kind = 'direct'
		WHERE me.channel_id = ? AND me.user_id = ?`, channelID, userID)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil, ErrCrewNotFound
	}
	if err != nil {
		return "", nil, fmt.Errorf("crew peer: %w", err)
	}
	peerID, other, _ := strings.Cut(pair, ":")
	if peerID == userID {
		peerID = other
	}
	identities = []models.CrewPublicIdentity{}
	if err := r.db.Select(&identities, `SELECT version, public_key FROM crew_identities WHERE user_id = ? ORDER BY version DESC`, peerID); err != nil {
		return "", nil, fmt.Errorf("crew peer: %w", err)
	}
	return peerID, identities, nil
}

// HasKeys: whoever has some keeps the use of them, whatever CREW_ENCRYPTION says by now.
func (r *CrewRepository) HasKeys(userID string) (has bool, err error) {
	if err = r.db.Get(&has, `SELECT EXISTS (SELECT 1 FROM crew_identities WHERE user_id = ?)`, userID); err != nil {
		err = fmt.Errorf("crew has keys: %w", err)
	}
	return has, err
}

// KeyPartners are those who have to hear of new keys: everybody the account has
// a conversation with that has really begun.
func (r *CrewRepository) KeyPartners(userID string) ([]string, error) {
	ids := []string{}
	if err := r.db.Select(&ids, `SELECT DISTINCT other.user_id FROM crew_members me
		JOIN crew_channels c ON c.id = me.channel_id AND c.kind = 'direct' AND c.last_message_id > 0
		JOIN crew_members other ON other.channel_id = c.id AND other.user_id <> me.user_id WHERE me.user_id = ?`, userID); err != nil {
		return nil, fmt.Errorf("crew key partners: %w", err)
	}
	return ids, nil
}
