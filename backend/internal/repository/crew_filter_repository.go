package repository

import (
	"database/sql"
	"errors"
	"fmt"

	"github.com/jmoiron/sqlx"

	"fulmio/backend/internal/models"
)

// CrewFilteredError: the owner of the server does not want this there. Word is
// the part the filter has found, as it was written.
type CrewFilteredError struct{ Word string }

func (e *CrewFilteredError) Error() string { return "crew: filtered" }

// Without a row somebody has never changed anything
var crewFilterDDL = []string{`
	CREATE TABLE IF NOT EXISTS crew_filters (
		user_id CHAR(36) PRIMARY KEY,
		texts BOOLEAN NOT NULL,
		pictures VARCHAR(10) NOT NULL
	)` + crewOptions, `
	CREATE TABLE IF NOT EXISTS crew_words (
		word VARCHAR(60) NOT NULL,
		kind VARCHAR(8) NOT NULL,
		PRIMARY KEY (kind, word)
	)` + crewOptions,
	`ALTER TABLE crew_servers ADD COLUMN IF NOT EXISTS strict BOOLEAN NOT NULL DEFAULT FALSE`,
	`ALTER TABLE crew_members ADD COLUMN IF NOT EXISTS show_pictures BOOLEAN NOT NULL DEFAULT FALSE`,
}

func (r *CrewRepository) ensureFilterSchema() error {
	for _, ddl := range crewFilterDDL {
		if _, err := r.db.Exec(ddl); err != nil {
			return fmt.Errorf("failed to ensure crew filter schema: %w", err)
		}
	}
	add, allow, err := r.Words()
	if err == nil {
		models.SetCrewWords(add, allow)
	}
	return err
}

// refuses says no to what the filter finds, on servers whose owner wants that.
func refuses(tx *sqlx.Tx, serverID string, texts ...string) error {
	for _, text := range texts {
		word := models.CrewOffence(text)
		if word == "" || serverID == "" {
			continue
		}
		var strict bool
		if err := tx.Get(&strict, `SELECT strict FROM crew_servers WHERE id = ?`, serverID); err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if strict {
			return &CrewFilteredError{Word: word}
		}
		return nil
	}
	return nil
}

func (r *CrewRepository) SetStrict(serverID, ownerID string, strict bool) error {
	return r.inServerTx("set strict", func(tx *sqlx.Tx) error {
		if _, err := lockServerAs(tx, serverID, ownerID, ownsServer); err != nil {
			return err
		}
		_, err := tx.Exec(`UPDATE crew_servers SET strict = ? WHERE id = ?`, strict, serverID)
		return err
	})
}

// FilterOf is what somebody has chosen to be hidden.
func (r *CrewRepository) FilterOf(userID string) (models.CrewFilter, error) {
	filter := models.CrewFilterDefault
	err := r.db.Get(&filter, `SELECT texts, pictures FROM crew_filters WHERE user_id = ?`, userID)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return filter, fmt.Errorf("crew filter: %w", err)
	}
	return filter, nil
}

func (r *CrewRepository) SetFilter(userID string, filter models.CrewFilter) error {
	if _, err := r.db.Exec(`INSERT INTO crew_filters (user_id, texts, pictures) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE texts = VALUES(texts), pictures = VALUES(pictures)`,
		userID, filter.Texts, filter.Pictures); err != nil {
		return fmt.Errorf("crew set filter: %w", err)
	}
	return nil
}

// Unfiltered are those of some accounts who read everything as it was written.
func (r *CrewRepository) Unfiltered(userIDs []string) (map[string]bool, error) {
	open := map[string]bool{}
	if len(userIDs) == 0 {
		return open, nil
	}
	ids := []string{}
	if err := r.selectIn(&ids, `SELECT user_id FROM crew_filters WHERE texts = FALSE AND user_id IN (?)`, userIDs); err != nil {
		return nil, fmt.Errorf("crew unfiltered: %w", err)
	}
	for _, id := range ids {
		open[id] = true
	}
	return open, nil
}

// ShowPictures uncovers the pictures of one channel for one member, for good.
func (r *CrewRepository) ShowPictures(channelID, userID string, show bool) error {
	return r.touchMember(channelID, userID, "show pictures", `UPDATE crew_members SET show_pictures = ? WHERE channel_id = ? AND user_id = ?`, show)
}

// Words are what the superadmin has added to the list, and taken from it.
func (r *CrewRepository) Words() (add, allow []string, err error) {
	add, allow = []string{}, []string{}
	if err = r.db.Select(&add, `SELECT word FROM crew_words WHERE kind = ? ORDER BY word`, models.CrewWordAdd); err == nil {
		err = r.db.Select(&allow, `SELECT word FROM crew_words WHERE kind = ? ORDER BY word`, models.CrewWordAllow)
	}
	if err != nil {
		return nil, nil, fmt.Errorf("crew words: %w", err)
	}
	return add, allow, nil
}

func (r *CrewRepository) SetWords(add, allow []string) error {
	err := r.inTx("set words", func(tx *sqlx.Tx) error {
		if _, err := tx.Exec(`DELETE FROM crew_words`); err != nil {
			return err
		}
		for kind, words := range map[string][]string{models.CrewWordAdd: add, models.CrewWordAllow: allow} {
			for _, word := range words {
				// Different for the filter, the same for the collation: one is enough
				if _, err := tx.Exec(`INSERT IGNORE INTO crew_words (word, kind) VALUES (?, ?)`, word, kind); err != nil {
					return err
				}
			}
		}
		return nil
	})
	if err == nil {
		models.SetCrewWords(add, allow)
	}
	return err
}
