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
		key_id VARCHAR(32) NOT NULL DEFAULT '',
		created_at DATETIME(3) NOT NULL,
		PRIMARY KEY (user_id, version)
	)` + crewOptions, `ALTER TABLE crew_identities ADD COLUMN IF NOT EXISTS key_id VARCHAR(32) NOT NULL DEFAULT ''`,
	// For a few days another device came in with a code, now it only has to sign in
	`DROP TABLE IF EXISTS crew_key_passes`,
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

// Identity is the newest one of an account, nil without any, and the account key
// that counts now, empty without one.
func (r *CrewRepository) Identity(userID string) (identity *models.CrewIdentity, account string, err error) {
	if err := r.db.Get(&account, `SELECT COALESCE((SELECT key_id FROM account_keys WHERE user_id = ?), '')`, userID); err != nil {
		return nil, "", fmt.Errorf("crew identity: %w", err)
	}
	var row struct {
		Version  int    `db:"version"`
		Public   string `db:"public_key"`
		Secret   string `db:"secret"`
		KeyID    string `db:"key_id"`
		Recovery string `db:"recovery"`
	}
	err = r.db.Get(&row, `SELECT version, public_key, secret, key_id, recovery FROM crew_identities WHERE user_id = ? ORDER BY version DESC LIMIT 1`, userID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, account, nil
	}
	identity = &models.CrewIdentity{CrewPublicIdentity: models.CrewPublicIdentity{Version: row.Version, Public: row.Public}, KeyID: row.KeyID, Recovery: json.RawMessage(row.Recovery)}
	if err == nil {
		err = json.Unmarshal([]byte(row.Secret), &identity.Secret)
	}
	if err != nil {
		return nil, "", fmt.Errorf("crew identity: %w", err)
	}
	return identity, account, nil
}

// showsKey is false for a session without the account key, a stolen one for
// example: it must not put keys in place that others then encrypt for.
func showsKey(tx *sqlx.Tx, userID, keyID, proof string) (shows bool, err error) {
	err = tx.Get(&shows, `SELECT EXISTS (SELECT 1 FROM account_keys WHERE user_id = ? AND key_id = ? AND proof_hash = ?)`, userID, keyID, keyHash(proof))
	return shows, err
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
func (r *CrewRepository) AddIdentity(userID string, identity models.CrewIdentity, proof string) error {
	return r.inKeysTx("add identity", func(tx *sqlx.Tx) error {
		if shows, err := showsKey(tx, userID, identity.KeyID, proof); err != nil || !shows {
			return errors.Join(err, errMoved(shows))
		}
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
		result, err := tx.Exec(`INSERT IGNORE INTO crew_identities (user_id, version, public_key, secret, recovery, key_id, created_at) VALUES (?, ?, ?, ?, '', ?, ?)`,
			userID, identity.Version, identity.Public, crewJSON(identity.Secret), identity.KeyID, time.Now())
		if err != nil {
			return err
		}
		if n, err := result.RowsAffected(); err != nil || n == 0 {
			return errors.Join(ErrCrewKeysMoved, err)
		}
		// What could still be opened of them lies in the new secret. The old one would go on opening
		// with an old password or code, for whoever has a copy of the database.
		_, err = tx.Exec(`UPDATE crew_identities SET secret = '', recovery = '' WHERE user_id = ? AND version < ?`, userID, identity.Version)
		return err
	})
}

func errMoved(shows bool) error {
	if shows {
		return nil
	}
	return ErrCrewKeysMoved
}

// SetSecret replaces the private keys of the newest identity: a device knew
// earlier ones that were missing, or there is another account key. `was` is the
// iv of the one the device has seen, so that two devices do not overwrite each other.
func (r *CrewRepository) SetSecret(userID string, identity models.CrewIdentity, was, proof string) error {
	return r.inKeysTx("set secret", func(tx *sqlx.Tx) error {
		if shows, err := showsKey(tx, userID, identity.KeyID, proof); err != nil || !shows {
			return errors.Join(err, errMoved(shows))
		}
		var row struct {
			Version int    `db:"version"`
			Public  string `db:"public_key"`
			Secret  string `db:"secret"`
		}
		err := tx.Get(&row, `SELECT version, public_key, secret FROM crew_identities WHERE user_id = ? ORDER BY version DESC LIMIT 1 FOR UPDATE`, userID)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrCrewKeysMoved
		}
		var before models.CrewSealed
		if err == nil {
			err = json.Unmarshal([]byte(row.Secret), &before)
		}
		if err != nil {
			return err
		}
		if row.Version != identity.Version || row.Public != identity.Public || before.IV != was {
			return ErrCrewKeysMoved
		}
		_, err = tx.Exec(`UPDATE crew_identities SET secret = ?, key_id = ?, recovery = '' WHERE user_id = ? AND version = ?`, crewJSON(identity.Secret), identity.KeyID, userID, identity.Version)
		return err
	})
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
