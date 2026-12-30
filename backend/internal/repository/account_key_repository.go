package repository

import (
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"strings"

	"github.com/go-sql-driver/mysql"
	"github.com/jmoiron/sqlx"
	"golang.org/x/crypto/bcrypt"

	"fulmio/backend/internal/models"
)

// Passwords, recovery codes and the account key. They change together or not at
// all: a password that signs in but does not open the messages would be worse
// than none.

const (
	accountKeysTable = `CREATE TABLE IF NOT EXISTS account_keys (
	user_id VARCHAR(36) NOT NULL PRIMARY KEY,
	key_id VARCHAR(32) NOT NULL,
	proof_hash VARCHAR(64) NOT NULL,
	password_slot TEXT NOT NULL,
	recovery_slot TEXT NOT NULL,
	updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`

	vaultPassword = "password"
	vaultSlot     = "slot"
)

// ErrKeysMoved: another device was faster, or this one has an old key.
var ErrKeysMoved = errors.New("account key: another one by now")

// UseVault has to come before EnsureSchema.
func (r *UserRepository) UseVault(vault *PasswordVault) { r.vault = vault }

func (r *UserRepository) ensureKeySchema() error {
	if _, err := r.db.Exec(`ALTER TABLE users ADD COLUMN IF NOT EXISTS password_salt VARCHAR(32) NOT NULL DEFAULT ''`); err != nil {
		return fmt.Errorf("failed to add password_salt column: %w", err)
	}
	if _, err := r.db.Exec(accountKeysTable); err != nil {
		return fmt.Errorf("failed to create account_keys table: %w", err)
	}
	return r.sealOld()
}

// sealOld encrypts what was stored before there was a PASSWORD_SECRET, and says
// so if the secret is not the one from before.
func (r *UserRepository) sealOld() error {
	for _, place := range []struct{ table, id, column, what string }{
		{"users", "id", "password", vaultPassword},
		{"account_keys", "user_id", "password_slot", vaultSlot},
	} {
		var rows []struct {
			ID     string `db:"id"`
			Stored string `db:"stored"`
		}
		if err := r.db.Select(&rows, `SELECT `+place.id+` AS id, `+place.column+` AS stored FROM `+place.table+` WHERE `+place.column+` <> ''`); err != nil {
			return fmt.Errorf("failed to read %s: %w", place.table, err)
		}
		shut := 0
		for _, row := range rows {
			if strings.HasPrefix(row.Stored, vaultForm) {
				if _, err := r.vault.Open(row.ID, place.what, row.Stored); err != nil {
					shut++
				}
				continue
			}
			sealed, err := r.vault.Seal(row.ID, place.what, row.Stored)
			if err != nil {
				return err
			}
			if sealed == row.Stored {
				continue
			}
			if _, err := r.db.Exec(`UPDATE `+place.table+` SET `+place.column+` = ?, updated_at = updated_at WHERE `+place.id+` = ? AND `+place.column+` = ?`, sealed, row.ID, row.Stored); err != nil {
				return fmt.Errorf("failed to seal %s: %w", place.table, err)
			}
		}
		if shut > 0 {
			log.Printf("[WARN] %d entries in %s do not open: PASSWORD_SECRET is not the one they were stored with. These accounts only get in with their recovery code.", shut, place.table)
		}
	}
	return nil
}

// ---- Recognising somebody

func bcryptOf(secret string) (string, error) {
	hash, err := bcrypt.GenerateFromPassword([]byte(secret), bcrypt.DefaultCost)
	if err != nil {
		return "", fmt.Errorf("failed to hash: %w", err)
	}
	return string(hash), nil
}

const oldSaltLength = 29 // "$2a$10$" and 22 characters

// OldSalt is what a device needs to show the password of an account from before
// December 30, 2026 without sending it: the salt of its hash. Empty for all others.
func (r *UserRepository) OldSalt(user *models.User) (string, error) {
	if user.PasswordSalt != "" {
		return "", nil
	}
	hash, err := r.vault.Open(user.ID, vaultPassword, user.Password)
	if err != nil || len(hash) < oldSaltLength {
		return "", errors.Join(err, errIf(err == nil, "password: no hash"))
	}
	return hash[:oldSaltLength], nil
}

func errIf(bad bool, text string) error {
	if bad {
		return errors.New(text)
	}
	return nil
}

// Knows says whether somebody has the password, going by the proof of their
// device. For an old account that is the hash itself, see OldSalt.
func (r *UserRepository) Knows(user *models.User, proof string) (bool, error) {
	hash, err := r.vault.Open(user.ID, vaultPassword, user.Password)
	if err != nil {
		return false, err
	}
	if user.PasswordSalt == "" {
		// Takes as long as the others, so that nobody can tell old accounts from new ones
		_ = bcrypt.CompareHashAndPassword([]byte(hash), []byte("x"))
		return strings.HasPrefix(hash, "$2") && subtle.ConstantTimeCompare([]byte(hash), []byte(proof)) == 1, nil
	}
	return bcrypt.CompareHashAndPassword([]byte(hash), []byte(proof)) == nil, nil
}

// KnowsPassword is the same for apps that still send the password itself.
func (r *UserRepository) KnowsPassword(user *models.User, password string) (bool, error) {
	if user.PasswordSalt != "" {
		proof, err := models.SignInProof(password, user.PasswordSalt)
		if err != nil {
			return false, err
		}
		return r.Knows(user, proof)
	}
	hash, err := r.vault.Open(user.ID, vaultPassword, user.Password)
	return err == nil && bcrypt.CompareHashAndPassword([]byte(hash), []byte(password)) == nil, err
}

func (r *UserRepository) hashed(userID, proof string) (string, error) {
	hash, err := bcryptOf(proof)
	if err != nil {
		return "", err
	}
	return r.vault.Seal(userID, vaultPassword, hash)
}

// Renew recognises the same password in the new way from now on. Sessions go on.
func (r *UserRepository) Renew(user *models.User, next models.SignIn) error {
	stored, err := r.hashed(user.ID, next.Proof)
	if err != nil {
		return err
	}
	if _, err := r.db.Exec(`UPDATE users SET password = ?, password_salt = ? WHERE id = ? AND password = ?`, stored, next.Salt, user.ID, user.Password); err != nil {
		return fmt.Errorf("failed to renew password: %w", err)
	}
	return nil
}

// ---- The account key

func keyHash(proof string) string {
	sum := sha256.Sum256([]byte(proof))
	return hex.EncodeToString(sum[:])
}

// Keys is what a device gets after the right password.
func (r *UserRepository) Keys(userID string) (models.KeysAnswer, error) {
	var row struct {
		ID       string `db:"key_id"`
		Password string `db:"password_slot"`
		Recovery string `db:"recovery_slot"`
	}
	answer := models.KeysAnswer{}
	err := r.db.Get(&row, `SELECT key_id, password_slot, recovery_slot FROM account_keys WHERE user_id = ?`, userID)
	if errors.Is(err, sql.ErrNoRows) {
		err = r.db.Get(&answer.CrewOnly, `SELECT EXISTS (SELECT 1 FROM crew_identities WHERE user_id = ? AND key_id = '')`, userID)
		if err != nil {
			return answer, fmt.Errorf("account key: %w", err)
		}
		return answer, nil
	}
	if err != nil {
		return answer, fmt.Errorf("account key: %w", err)
	}
	password, err := r.vault.Open(userID, vaultSlot, row.Password)
	if err != nil {
		// A device that still has the key wraps it again, just as after a new password
		log.Printf("[WARN] account key: %v", err)
		password = ""
	}
	answer.Key = &models.KeptKey{ID: row.ID, Password: slotFrom(password), Recovery: slotFrom(row.Recovery)}
	return answer, nil
}

func slotFrom(text string) *models.KeySlot {
	slot := &models.KeySlot{}
	if text == "" || json.Unmarshal([]byte(text), slot) != nil {
		return nil
	}
	return slot
}

func slotText(slot *models.KeySlot) string {
	if slot == nil {
		return ""
	}
	return crewJSON(slot)
}

func (r *UserRepository) sealedSlot(userID string, slot *models.KeySlot) (string, error) {
	return r.vault.Seal(userID, vaultSlot, slotText(slot))
}

func (r *UserRepository) inTx(run func(tx *sqlx.Tx) error) error {
	tx, err := r.db.Beginx()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := run(tx); err != nil {
		return err
	}
	return tx.Commit()
}

// one is ErrKeysMoved if a change has not met exactly one row.
func one(result sql.Result, err error) error {
	if err != nil {
		var clash *mysql.MySQLError
		if errors.As(err, &clash) && clash.Number == 1062 {
			return ErrKeysMoved
		}
		return err
	}
	if n, err := result.RowsAffected(); err != nil || n != 1 {
		return errors.Join(ErrKeysMoved, err)
	}
	return nil
}

func (r *UserRepository) insertKey(tx *sqlx.Tx, userID string, key *models.AccountKey) error {
	slot, err := r.sealedSlot(userID, key.Password)
	if err != nil {
		return err
	}
	return one(tx.Exec(`INSERT INTO account_keys (user_id, key_id, proof_hash, password_slot, recovery_slot) VALUES (?, ?, ?, ?, ?)`,
		userID, key.ID, keyHash(key.Proof), slot, slotText(key.Recovery)))
}

// PutKey stores the key of an account that has none, or a new one in place of
// `was`. With a code, that one resets the password from now on.
func (r *UserRepository) PutKey(userID, was string, key *models.AccountKey, code string) error {
	return r.inTx(func(tx *sqlx.Tx) error {
		if was != "" {
			if err := one(tx.Exec(`DELETE FROM account_keys WHERE user_id = ? AND key_id = ?`, userID, was)); err != nil {
				return err
			}
		}
		if err := r.insertKey(tx, userID, key); err != nil || code == "" {
			return err
		}
		return setCode(tx, userID, code)
	})
}

func setCode(tx *sqlx.Tx, userID, code string) error {
	hash, err := bcryptOf(code)
	if err != nil {
		return err
	}
	return one(tx.Exec(`UPDATE users SET recovery_code_hash = ? WHERE id = ?`, hash, userID))
}

// Rewrap stores the key for the password that counts now, sent by a device that still has it.
func (r *UserRepository) Rewrap(userID string, key models.KeyShown, slot *models.KeySlot) error {
	text, err := r.sealedSlot(userID, slot)
	if err != nil {
		return err
	}
	return one(r.db.Exec(`UPDATE account_keys SET password_slot = ? WHERE user_id = ? AND key_id = ? AND proof_hash = ?`, text, userID, key.ID, keyHash(key.Proof)))
}

// SetCode replaces the recovery code. Without the key it only resets the password.
func (r *UserRepository) SetCode(userID, code string, key *models.KeyShown, slot *models.KeySlot) error {
	return r.inTx(func(tx *sqlx.Tx) error {
		if err := setCode(tx, userID, code); err != nil {
			return err
		}
		if key == nil {
			// The code from before must not go on opening it
			_, err := tx.Exec(`UPDATE account_keys SET recovery_slot = '' WHERE user_id = ?`, userID)
			return err
		}
		return one(tx.Exec(`UPDATE account_keys SET recovery_slot = ? WHERE user_id = ? AND key_id = ? AND proof_hash = ?`, slotText(slot), userID, key.ID, keyHash(key.Proof)))
	})
}

// ReplacePassword sets a new password and ends every session of the account.
// Without the key it opens nothing until a device that has the key signs in.
func (r *UserRepository) ReplacePassword(userID string, next models.SignIn, key *models.AccountKey) error {
	return r.changePassword(userID, next, func(tx *sqlx.Tx) error {
		if key == nil {
			_, err := tx.Exec(`UPDATE account_keys SET password_slot = '' WHERE user_id = ?`, userID)
			return err
		}
		slot, err := r.sealedSlot(userID, key.Password)
		if err != nil {
			return err
		}
		return one(tx.Exec(`UPDATE account_keys SET password_slot = ? WHERE user_id = ? AND key_id = ? AND proof_hash = ?`, slot, userID, key.ID, keyHash(key.Proof)))
	})
}

// ErrCodeUsed: two resets with the same code, the other one was faster.
var ErrCodeUsed = errors.New("recovery code: used in between")

// ResetPassword sets a new password and a new recovery code and ends every
// session, only while oldCodeHash is still the stored code. Password, code,
// sessions and key change together: a new code that does not work, or an old
// one that still does, must not happen.
func (r *UserRepository) ResetPassword(userID string, next models.SignIn, oldCodeHash, newCode string, key *models.AccountKey) error {
	hash, err := bcryptOf(newCode)
	if err != nil {
		return err
	}
	return r.changePassword(userID, next, func(tx *sqlx.Tx) error {
		if err := one(tx.Exec(`UPDATE users SET recovery_code_hash = ? WHERE id = ? AND recovery_code_hash = ?`, hash, userID, oldCodeHash)); errors.Is(err, ErrKeysMoved) {
			return ErrCodeUsed
		} else if err != nil {
			return err
		}
		if key == nil {
			_, err := tx.Exec(`UPDATE account_keys SET password_slot = '', recovery_slot = '' WHERE user_id = ?`, userID)
			return err
		}
		var has bool
		if err := tx.Get(&has, `SELECT EXISTS (SELECT 1 FROM account_keys WHERE user_id = ?)`, userID); err != nil {
			return err
		}
		if !has {
			return r.insertKey(tx, userID, key)
		}
		slot, err := r.sealedSlot(userID, key.Password)
		if err != nil {
			return err
		}
		return one(tx.Exec(`UPDATE account_keys SET password_slot = ?, recovery_slot = ? WHERE user_id = ? AND key_id = ? AND proof_hash = ?`,
			slot, slotText(key.Recovery), userID, key.ID, keyHash(key.Proof)))
	})
}

// changePassword also ends everything that works without the password: a phone
// somebody has lost must not go on showing messages, a copied widget token must
// not go on telling where they live. Either all of it happens or nothing.
// Devices that sign in again switch push on again by themselves
// (lib/push/device.ts), a widget needs a new token.
func (r *UserRepository) changePassword(userID string, next models.SignIn, also func(tx *sqlx.Tx) error) error {
	stored, err := r.hashed(userID, next.Proof)
	if err != nil {
		return err
	}
	return r.inTx(func(tx *sqlx.Tx) error {
		result, err := tx.Exec(`UPDATE users SET password = ?, password_salt = ?, token_version = token_version + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, stored, next.Salt, userID)
		if err != nil {
			return fmt.Errorf("failed to change password: %w", err)
		}
		if n, err := result.RowsAffected(); err != nil || n == 0 {
			return errors.Join(fmt.Errorf("failed to change password: user %s not found", userID), err)
		}
		for _, table := range []string{"push_subscriptions", "weather_widget_tokens"} {
			if _, err := tx.Exec(`DELETE FROM `+table+` WHERE user_id = ?`, userID); err != nil {
				return err
			}
		}
		return also(tx)
	})
}
