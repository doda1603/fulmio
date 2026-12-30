package repository

import "fmt"

// Who does not want others to see that they are writing. They do not see it of
// others either.
const crewTypingOffDDL = `
	CREATE TABLE IF NOT EXISTS crew_typing_off (
		user_id CHAR(36) PRIMARY KEY
	)` + crewOptions

func (r *CrewRepository) ensureTypingSchema() error {
	if _, err := r.db.Exec(crewTypingOffDDL); err != nil {
		return fmt.Errorf("failed to ensure crew_typing_off schema: %w", err)
	}
	return nil
}

func (r *CrewRepository) ShowsTyping(userID string) (bool, error) {
	var off bool
	if err := r.db.Get(&off, `SELECT EXISTS (SELECT 1 FROM crew_typing_off WHERE user_id = ?)`, userID); err != nil {
		return false, fmt.Errorf("crew shows typing: %w", err)
	}
	return !off, nil
}

func (r *CrewRepository) SetTyping(userID string, on bool) error {
	query := `INSERT IGNORE INTO crew_typing_off (user_id) VALUES (?)`
	if on {
		query = `DELETE FROM crew_typing_off WHERE user_id = ?`
	}
	if _, err := r.db.Exec(query, userID); err != nil {
		return fmt.Errorf("crew set typing: %w", err)
	}
	return nil
}

// TypingAudience are those who may see that somebody is writing in a channel:
// the other members, unless one of the two has blocked the other or does not
// want it. Nobody for somebody who is not a member. Between two people only from
// the first message on, before that the other one does not know of the channel.
func (r *CrewRepository) TypingAudience(channelID, userID string) (userIDs []string, direct bool, err error) {
	rows := []struct {
		UserID string `db:"user_id"`
		Direct bool   `db:"direct"`
	}{}
	err = r.db.Select(&rows, `SELECT m.user_id, c.kind = 'direct' AS direct
		FROM crew_members me JOIN crew_channels c ON c.id = me.channel_id JOIN crew_members m ON m.channel_id = me.channel_id AND m.user_id <> me.user_id
		WHERE me.channel_id = ? AND me.user_id = ? AND (c.kind <> 'direct' OR c.last_message_id > 0)
			AND m.user_id NOT IN (SELECT blocked_id FROM crew_blocks WHERE user_id = me.user_id)
			AND m.user_id NOT IN (SELECT user_id FROM crew_blocks WHERE blocked_id = me.user_id)
			AND NOT EXISTS (SELECT 1 FROM crew_typing_off o WHERE o.user_id IN (m.user_id, me.user_id))`, channelID, userID)
	if err != nil {
		return nil, false, fmt.Errorf("crew typing audience: %w", err)
	}
	for _, row := range rows {
		userIDs, direct = append(userIDs, row.UserID), row.Direct
	}
	return userIDs, direct, nil
}
