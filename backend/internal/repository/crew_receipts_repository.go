package repository

import (
	"database/sql"
	"errors"
	"fmt"
)

// Between two people each sees how far the other one has read. Who does not want
// that stands in crew_receipts_off, and does not see it of others either.
//
// What may be seen lies apart from what was read (shown_read_id, last_read_id):
// it only moves while both want it and neither has blocked the other. So nothing
// read in the meantime comes out later, and nobody can tell from old ticks that
// go away that somebody has switched it off or blocked them.
var crewReceiptsDDL = []string{
	`CREATE TABLE IF NOT EXISTS crew_receipts_off (
		user_id CHAR(36) PRIMARY KEY
	)` + crewOptions,
	`ALTER TABLE crew_members ADD COLUMN IF NOT EXISTS shown_read_id BIGINT NOT NULL DEFAULT 0`,
}

// crewPeerRead is how far the other person pm has read, as me may see it
const crewPeerRead = `IF(c.kind = 'direct' AND NOT EXISTS (SELECT 1 FROM crew_receipts_off o WHERE o.user_id = me.user_id), COALESCE(pm.shown_read_id, 0), 0)`

func (r *CrewRepository) ensureReceiptsSchema() error {
	for _, ddl := range crewReceiptsDDL {
		if _, err := r.db.Exec(ddl); err != nil {
			return fmt.Errorf("failed to ensure crew receipts schema: %w", err)
		}
	}
	return nil
}

func (r *CrewRepository) ShowsReads(userID string) (bool, error) {
	var off bool
	if err := r.db.Get(&off, `SELECT EXISTS (SELECT 1 FROM crew_receipts_off WHERE user_id = ?)`, userID); err != nil {
		return false, fmt.Errorf("crew shows reads: %w", err)
	}
	return !off, nil
}

func (r *CrewRepository) SetReads(userID string, on bool) error {
	query := `INSERT IGNORE INTO crew_receipts_off (user_id) VALUES (?)`
	if on {
		query = `DELETE FROM crew_receipts_off WHERE user_id = ?`
	}
	if _, err := r.db.Exec(query, userID); err != nil {
		return fmt.Errorf("crew set reads: %w", err)
	}
	return nil
}

// ShowRead lets the other person of a conversation see how far somebody has
// read. The peer is empty if there is nothing new to see, or nobody who may.
func (r *CrewRepository) ShowRead(channelID, userID string, messageID int64) (peerID string, readID int64, err error) {
	// The number comes from the device, further than the last message nobody has read
	result, err := r.db.Exec(`UPDATE crew_members me
		JOIN crew_channels c ON c.id = me.channel_id AND c.kind = 'direct'
		JOIN crew_members pm ON pm.channel_id = me.channel_id AND pm.user_id <> me.user_id
		SET me.shown_read_id = LEAST(?, c.last_message_id)
		WHERE me.channel_id = ? AND me.user_id = ? AND LEAST(?, c.last_message_id) > me.shown_read_id
			AND NOT EXISTS (SELECT 1 FROM crew_receipts_off o WHERE o.user_id IN (me.user_id, pm.user_id))
			AND NOT EXISTS (SELECT 1 FROM crew_blocks b WHERE (b.user_id = me.user_id AND b.blocked_id = pm.user_id) OR (b.user_id = pm.user_id AND b.blocked_id = me.user_id))`,
		messageID, channelID, userID, messageID)
	if err != nil {
		return "", 0, fmt.Errorf("crew show read: %w", err)
	}
	if changed, err := result.RowsAffected(); err != nil || changed == 0 {
		return "", 0, err
	}
	var row struct {
		PeerID string `db:"peer_id"`
		ReadID int64  `db:"read_id"`
	}
	err = r.db.Get(&row, `SELECT pm.user_id AS peer_id, me.shown_read_id AS read_id FROM crew_members me
		JOIN crew_members pm ON pm.channel_id = me.channel_id AND pm.user_id <> me.user_id WHERE me.channel_id = ? AND me.user_id = ?`, channelID, userID)
	if errors.Is(err, sql.ErrNoRows) {
		return "", 0, nil
	}
	if err != nil {
		return "", 0, fmt.Errorf("crew show read: %w", err)
	}
	return row.PeerID, row.ReadID, nil
}
