package repository

import (
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/jmoiron/sqlx"

	"fulmio/backend/internal/models"
)

var crewSealedDDL = []string{
	`ALTER TABLE crew_messages ADD COLUMN IF NOT EXISTS sealed TEXT NULL`,
	// Once encrypted, for good
	`ALTER TABLE crew_channels ADD COLUMN IF NOT EXISTS sealed BOOLEAN NOT NULL DEFAULT FALSE`,
	`ALTER TABLE crew_images ADD COLUMN IF NOT EXISTS sealed BOOLEAN NOT NULL DEFAULT FALSE`,
	`ALTER TABLE crew_reports ADD COLUMN IF NOT EXISTS sealed_files TEXT NOT NULL DEFAULT ''`,
}

var (
	// ErrCrewPlain: readable text where only encrypted text is allowed, mostly from an old app
	ErrCrewPlain = errors.New("crew: must be encrypted")
	// ErrCrewStaleKeys: encrypted with keys one of the two has replaced
	ErrCrewStaleKeys = errors.New("crew: encrypted with old keys")
	// ErrCrewNoProof: what was reported is not what the author has sent
	ErrCrewNoProof = errors.New("crew: not proven")
)

func (r *CrewRepository) ensureSealedSchema() error {
	for _, ddl := range crewSealedDDL {
		if _, err := r.db.Exec(ddl); err != nil {
			return fmt.Errorf("failed to ensure crew sealed schema: %w", err)
		}
	}
	return nil
}

// room is how many of the next messages fit into an answer, at most `most`. Only
// encrypted conversations have some that are so large, and quotes bring theirs along.
func (r *CrewRepository) room(channel models.CrewChannel, most int, tail string, args ...any) (int, error) {
	if !channel.Sealed {
		return most, nil
	}
	sizes := []int{}
	if err := r.db.Select(&sizes, `SELECT COALESCE(LENGTH(m.sealed), 0) + COALESCE(LENGTH(q.sealed), 0) FROM crew_messages m
		LEFT JOIN crew_messages q ON q.id = m.reply_to `+tail+` LIMIT ?`, append(slices.Clone(args), most)...); err != nil {
		return 0, err
	}
	total := 0
	for i, size := range sizes {
		if total += size; total > models.CrewSealedRoom && i > 0 {
			return i, nil
		}
	}
	return most, nil
}

// MustSeal says whether nothing readable may go into a channel any more. For
// attachments: they come before the text that decides about it.
func (r *CrewRepository) MustSeal(channel models.CrewChannel, userID string) (bool, error) {
	if channel.Kind != models.CrewKindDirect || channel.Sealed {
		return channel.Sealed, nil
	}
	mine, theirs, err := pairKeys(r.db, channel.ID, userID)
	if err != nil {
		return false, fmt.Errorf("crew must seal: %w", err)
	}
	return mine > 0 && theirs > 0, nil
}

// pairKeys are the newest versions of the keys of the two people in a direct
// channel, 0 without any. The other one may have no account any more.
func pairKeys(tx sqlx.Queryer, channelID, userID string) (mine, theirs int, err error) {
	var pair string
	if err := sqlx.Get(tx, &pair, `SELECT COALESCE(pair, '') FROM crew_channels WHERE id = ?`, channelID); err != nil {
		return 0, 0, err
	}
	a, b, _ := strings.Cut(pair, ":")
	rows := []struct {
		UserID  string `db:"user_id"`
		Version int    `db:"version"`
	}{}
	if err := sqlx.Select(tx, &rows, `SELECT user_id, MAX(version) AS version FROM crew_identities WHERE user_id IN (?, ?) GROUP BY user_id`, a, b); err != nil {
		return 0, 0, err
	}
	for _, row := range rows {
		if row.UserID == userID {
			mine = row.Version
		} else {
			theirs = row.Version
		}
	}
	return mine, theirs, nil
}

// sealing decides whether a text may go into a channel the way it is. As soon as
// both people have keys only encrypted text gets in, and the first one changes
// the conversation over for good. `open` lets the request of a stranger through,
// which becomes the first message: it was readable for the filter anyway.
func sealing(tx *sqlx.Tx, channel *models.CrewChannel, authorID string, sealed *models.CrewEnvelope, open bool) error {
	if channel.Kind != models.CrewKindDirect {
		if sealed != nil {
			return ErrCrewForbidden
		}
		return nil
	}
	mine, theirs, err := pairKeys(tx, channel.ID, authorID)
	if err != nil {
		return err
	}
	if sealed == nil {
		if channel.Sealed || mine > 0 && theirs > 0 && !open {
			return ErrCrewPlain
		}
		return nil
	}
	if sealed.By != mine || sealed.To != theirs {
		return ErrCrewStaleKeys
	}
	if channel.Sealed {
		return nil
	}
	channel.Sealed = true
	if _, err := tx.Exec(`UPDATE crew_channels SET sealed = TRUE WHERE id = ?`, channel.ID); err != nil {
		return err
	}
	return addSystem(tx, channel, authorID, models.CrewSystemSealed)
}

// sealedAlike: an encrypted text comes with encrypted attachments, a readable one with readable ones.
func sealedAlike(tx *sqlx.Tx, messageID int64, sealed bool) error {
	var others int
	if err := tx.Get(&others, `SELECT COUNT(*) FROM crew_images WHERE message_id = ? AND sealed <> ?`, messageID, sealed); err != nil {
		return err
	}
	if others > 0 {
		return ErrCrewPlain
	}
	return nil
}

// SealedLines hands out the encrypted texts of a channel, the newest first, for
// a device that looks for something. The server cannot do that for it.
func (r *CrewRepository) SealedLines(access models.CrewAccess, before int64) (lines []models.CrewSealedLine, more bool, err error) {
	lines = []models.CrewSealedLine{}
	// In a large channel it would go through everything to find nothing
	if !access.Channel.Sealed {
		return lines, false, nil
	}
	where, args := `WHERE m.channel_id = ? AND m.id >= ? AND m.sealed IS NOT NULL AND m.deleted_at IS NULL`, []any{access.Channel.ID, access.VisibleFrom}
	if before > 0 {
		where, args = where+` AND m.id < ?`, append(args, before)
	}
	where += ` ORDER BY m.id DESC`
	fits, err := r.room(access.Channel, models.CrewSealedBatch, where, args...)
	if err == nil {
		err = r.db.Select(&lines, `SELECT m.id, m.author_id, COALESCE(m.author_label, u.username, '') AS author_name, m.client_id, m.created_at, m.sealed`+crewMessageFrom+
			where+` LIMIT ?`, append(args, fits+1)...)
	}
	if err != nil {
		return nil, false, fmt.Errorf("crew sealed lines: %w", err)
	}
	if len(lines) > fits {
		lines, more = lines[:fits], true
	}
	return lines, more, nil
}

// The keys of a deleted account that somebody still needs to read what they have
// written to it. Its private ones and its codes are gone.
const crewKeysNeeded = `EXISTS (SELECT 1 FROM crew_channels c WHERE c.sealed = TRUE AND (c.pair LIKE CONCAT(i.user_id, ':%') OR c.pair LIKE CONCAT('%:', i.user_id)))`

// forgetKeys leaves of the keys of an account only the public ones, and those
// only as long as the other person keeps an encrypted conversation.
func (r *CrewRepository) forgetKeys(userID string) error {
	for _, step := range []struct {
		query string
		args  []any
	}{
		{`UPDATE crew_identities SET secret = '', recovery = '' WHERE user_id = ?`, []any{userID}},
		// Also those of others who went before, if this was the last one who kept something
		{`DELETE i FROM crew_identities i WHERE i.secret = '' AND NOT ` + crewKeysNeeded, nil},
	} {
		if _, err := r.db.Exec(step.query, step.args...); err != nil {
			return fmt.Errorf("crew forget keys: %w", err)
		}
	}
	return nil
}
