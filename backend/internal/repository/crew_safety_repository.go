package repository

import (
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jmoiron/sqlx"

	"fulmio/backend/internal/models"
)

var (
	// ErrCrewBlocked: one of the two does not want to hear from the other
	ErrCrewBlocked          = errors.New("crew: blocked")
	ErrCrewAsked            = errors.New("crew: asked already")
	ErrCrewTooManyRequests  = errors.New("crew: too many requests")
	ErrCrewTooManyBlocks    = errors.New("crew: too many blocks")
	crewRequestKeepsWaiting = models.CrewRequestDays * 24 * time.Hour
)

var crewSafetyDDL = []string{`
	CREATE TABLE IF NOT EXISTS crew_requests (
		id CHAR(36) PRIMARY KEY,
		from_id CHAR(36) NOT NULL,
		to_id CHAR(36) NOT NULL DEFAULT '',
		to_name VARCHAR(64) NOT NULL,
		body TEXT NOT NULL,
		declined BOOLEAN NOT NULL DEFAULT FALSE,
		withdrawn BOOLEAN NOT NULL DEFAULT FALSE,
		created_at DATETIME(3) NOT NULL,
		UNIQUE KEY uq_crew_request (from_id, to_name),
		KEY idx_crew_request_to (to_id)
	)` + crewOptions, `
	CREATE TABLE IF NOT EXISTS crew_blocks (
		user_id CHAR(36) NOT NULL,
		blocked_id CHAR(36) NOT NULL,
		created_at DATETIME(3) NOT NULL,
		PRIMARY KEY (user_id, blocked_id),
		KEY idx_crew_block_blocked (blocked_id)
	)` + crewOptions,
	// The name as it was typed. An invitation to nobody looks like any other.
	`ALTER TABLE crew_server_invites ADD COLUMN IF NOT EXISTS name VARCHAR(64) NOT NULL DEFAULT ''`,
	crewReportsDDL,
}

func (r *CrewRepository) ensureSafetySchema() error {
	for _, ddl := range crewSafetyDDL {
		if _, err := r.db.Exec(ddl); err != nil {
			return fmt.Errorf("failed to ensure crew safety schema: %w", err)
		}
	}
	return nil
}

// ---- Requests of strangers

// Knows says whether two people may write to each other without asking: they
// share a server, or have written with each other before.
func (r *CrewRepository) Knows(userID, peerID string) (knows bool, err error) {
	err = r.db.Get(&knows, `SELECT EXISTS (SELECT 1 FROM crew_server_members a JOIN crew_server_members b ON b.server_id = a.server_id WHERE a.user_id = ? AND b.user_id = ?)
		OR EXISTS (SELECT 1 FROM crew_channels WHERE pair = ? AND last_message_id > 0)`, userID, peerID, models.CrewPair(userID, peerID))
	if err != nil {
		err = fmt.Errorf("crew knows: %w", err)
	}
	return knows, err
}

// Ask puts a request to a name. peerID is empty if there is nobody the sender
// may learn about, quiet if the other one does not want to hear from them. The
// answer is the same every time.
func (r *CrewRepository) Ask(fromID, peerID, name, body string, quiet bool) error {
	err := r.inTx("ask", func(tx *sqlx.Tx) error {
		now := time.Now()
		if _, err := tx.Exec(`DELETE FROM crew_requests WHERE from_id = ? AND created_at < ?`, fromID, now.Add(-crewRequestKeepsWaiting)); err != nil {
			return err
		}
		var before struct {
			ID        string `db:"id"`
			Withdrawn bool   `db:"withdrawn"`
		}
		err := tx.Get(&before, `SELECT id, withdrawn FROM crew_requests WHERE from_id = ? AND to_name = ? FOR UPDATE`, fromID, name)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if err == nil && !before.Withdrawn {
			return ErrCrewAsked
		}
		var open int
		if err := tx.Get(&open, `SELECT COUNT(*) FROM crew_requests WHERE from_id = ? AND withdrawn = FALSE`, fromID); err != nil {
			return err
		}
		if open >= models.CrewMaxRequests {
			return ErrCrewTooManyRequests
		}
		if before.ID != "" {
			// Declined, taken back and sent again: it still does not get through. It
			// looks like a new one, the old id would tell that it was declined.
			_, err := tx.Exec(`UPDATE crew_requests SET id = ?, withdrawn = FALSE, body = ?, created_at = ? WHERE id = ?`, uuid.New().String(), body, now, before.ID)
			return err
		}
		_, err = tx.Exec(`INSERT INTO crew_requests (id, from_id, to_id, to_name, body, declined, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
			uuid.New().String(), fromID, peerID, name, body, quiet, now)
		return err
	})
	if errors.Is(crewNameTaken(err), ErrCrewNameTaken) {
		return ErrCrewAsked // two devices at the same moment
	}
	return err
}

const crewOpenRequest = ` AND q.declined = FALSE AND q.withdrawn = FALSE AND q.created_at > ?`

// Requests lists the strangers who wait for an answer of the account.
func (r *CrewRepository) Requests(userID string) ([]models.CrewRequest, error) {
	list := []models.CrewRequest{}
	if err := r.db.Select(&list, `SELECT q.id, q.from_id, u.username AS from_name, q.body, q.created_at FROM crew_requests q JOIN users u ON u.id = q.from_id
		WHERE q.to_id = ?`+crewOpenRequest+` ORDER BY q.created_at DESC`, userID, time.Now().Add(-crewRequestKeepsWaiting)); err != nil {
		return nil, fmt.Errorf("crew requests: %w", err)
	}
	return list, nil
}

func (r *CrewRepository) SentRequests(userID string) ([]models.CrewSentRequest, error) {
	list := []models.CrewSentRequest{}
	if err := r.db.Select(&list, `SELECT id, to_name, created_at FROM crew_requests WHERE from_id = ? AND withdrawn = FALSE AND created_at > ? ORDER BY created_at DESC`,
		userID, time.Now().Add(-crewRequestKeepsWaiting)); err != nil {
		return nil, fmt.Errorf("crew sent requests: %w", err)
	}
	return list, nil
}

// RequestFrom finds the request of somebody the account is about to write to, empty without one.
func (r *CrewRepository) RequestFrom(userID, fromID string) (string, error) {
	var id string
	err := r.db.Get(&id, `SELECT q.id FROM crew_requests q WHERE q.to_id = ? AND q.from_id = ?`+crewOpenRequest+` LIMIT 1`, userID, fromID, time.Now().Add(-crewRequestKeepsWaiting))
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return "", fmt.Errorf("crew request from: %w", err)
	}
	return id, nil
}

// AcceptRequest makes a conversation of it, with the request as its first
// message. The request names the message, so accepting twice writes it once.
func (r *CrewRepository) AcceptRequest(id, userID string) (channelID string, sent CrewSent, err error) {
	var request models.CrewRequest
	err = r.db.Get(&request, `SELECT q.id, q.from_id, u.username AS from_name, q.body, q.created_at FROM crew_requests q JOIN users u ON u.id = q.from_id
		WHERE q.id = ? AND q.to_id = ?`+crewOpenRequest, id, userID, time.Now().Add(-crewRequestKeepsWaiting))
	if errors.Is(err, sql.ErrNoRows) {
		return "", sent, ErrCrewNotFound
	}
	if err != nil {
		return "", sent, fmt.Errorf("crew accept request: %w", err)
	}
	if channelID, err = r.OpenDirect(userID, request.FromID); err != nil {
		return "", sent, err
	}
	sent, err = r.Send(CrewDraft{ChannelID: channelID, AuthorID: request.FromID, ClientID: request.ID, Body: request.Body, Asked: true})
	if errors.Is(err, ErrCrewPlain) {
		// The two have met elsewhere meanwhile and write encrypted already, nobody needs the introduction
		sent, err = CrewSent{Message: models.CrewMessage{AuthorID: request.FromID}}, nil
	}
	if err != nil {
		return "", sent, err
	}
	if _, err := r.db.Exec(`DELETE FROM crew_requests WHERE id = ?`, id); err != nil {
		return "", sent, fmt.Errorf("crew accept request: %w", err)
	}
	return channelID, sent, nil
}

func (r *CrewRepository) DeclineRequest(id, userID string) error {
	if _, err := r.db.Exec(`UPDATE crew_requests SET declined = TRUE WHERE id = ? AND to_id = ?`, id, userID); err != nil {
		return fmt.Errorf("crew decline request: %w", err)
	}
	return nil
}

// WithdrawRequest: one that was declined stays in the dark, otherwise taking it
// back and sending it again would bring it up once more.
func (r *CrewRepository) WithdrawRequest(id, fromID string) error {
	for _, query := range []string{
		`DELETE FROM crew_requests WHERE id = ? AND from_id = ? AND declined = FALSE`,
		`UPDATE crew_requests SET withdrawn = TRUE WHERE id = ? AND from_id = ?`,
	} {
		if _, err := r.db.Exec(query, id, fromID); err != nil {
			return fmt.Errorf("crew withdraw request: %w", err)
		}
	}
	return nil
}

// ---- Blocking

// Block ends contact between two people. Their conversation leaves the list,
// what the other one has asked for counts as declined. It names that
// conversation, empty without one.
func (r *CrewRepository) Block(userID, blockedID string) (channelID string, err error) {
	err = r.inTx("block", func(tx *sqlx.Tx) error {
		var known int
		if err := tx.Get(&known, `SELECT COUNT(*) FROM crew_blocks WHERE user_id = ?`, userID); err != nil {
			return err
		}
		if known >= models.CrewMaxBlocks {
			return ErrCrewTooManyBlocks
		}
		err := tx.Get(&channelID, `SELECT id FROM crew_channels WHERE pair = ?`, models.CrewPair(userID, blockedID))
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		for _, step := range []struct {
			query string
			args  []any
		}{
			{`INSERT IGNORE INTO crew_blocks (user_id, blocked_id, created_at) SELECT ?, id, ? FROM users WHERE id = ?`, []any{userID, time.Now(), blockedID}},
			{`UPDATE crew_requests SET declined = TRUE WHERE from_id = ? AND to_id = ?`, []any{blockedID, userID}},
			{`DELETE FROM crew_requests WHERE from_id = ? AND to_id = ?`, []any{userID, blockedID}},
			{`UPDATE crew_server_invites i ` + crewToNobody + ` WHERE i.user_id = ? AND i.by_id = ?`, []any{userID, blockedID}},
			{`DELETE n FROM crew_mentions n JOIN crew_messages m ON m.id = n.message_id WHERE n.user_id = ? AND m.author_id = ?`, []any{userID, blockedID}},
			{`UPDATE crew_members m JOIN crew_channels c ON c.id = m.channel_id SET m.closed_at_id = c.last_message_id, m.last_read_id = GREATEST(m.last_read_id, c.last_message_id)
				WHERE c.id = ? AND m.user_id = ?`, []any{channelID, userID}},
		} {
			if _, err := tx.Exec(step.query, step.args...); err != nil {
				return err
			}
		}
		return nil
	})
	return channelID, err
}

func (r *CrewRepository) Unblock(userID, blockedID string) error {
	if _, err := r.db.Exec(`DELETE FROM crew_blocks WHERE user_id = ? AND blocked_id = ?`, userID, blockedID); err != nil {
		return fmt.Errorf("crew unblock: %w", err)
	}
	return nil
}

func (r *CrewRepository) Blocked(userID string) ([]models.CrewPerson, error) {
	people := []models.CrewPerson{}
	if err := r.db.Select(&people, `SELECT b.blocked_id AS user_id, u.username FROM crew_blocks b JOIN users u ON u.id = b.blocked_id WHERE b.user_id = ? ORDER BY u.username`, userID); err != nil {
		return nil, fmt.Errorf("crew blocked: %w", err)
	}
	return people, nil
}

// HasBlocked says whether the first does not want to hear from the second.
func (r *CrewRepository) HasBlocked(userID, otherID string) (blocked bool, err error) {
	err = r.db.Get(&blocked, `SELECT EXISTS (SELECT 1 FROM crew_blocks WHERE user_id = ? AND blocked_id = ?)`, userID, otherID)
	if err != nil {
		err = fmt.Errorf("crew has blocked: %w", err)
	}
	return blocked, err
}

// blockersOf are the accounts that do not want to hear from an author.
func blockersOf(db sqlx.Queryer, authorID string) (map[string]bool, error) {
	ids := []string{}
	if err := sqlx.Select(db, &ids, `SELECT user_id FROM crew_blocks WHERE blocked_id = ?`, authorID); err != nil {
		return nil, err
	}
	set := make(map[string]bool, len(ids))
	for _, id := range ids {
		set[id] = true
	}
	return set, nil
}

// BlockersOf is for push messages and calls.
func (r *CrewRepository) BlockersOf(authorID string) (map[string]bool, error) {
	set, err := blockersOf(r.db, authorID)
	if err != nil {
		return nil, fmt.Errorf("crew blockers: %w", err)
	}
	return set, nil
}

func pairBlocked(db sqlx.Queryer, channelID string) (blocked bool, err error) {
	err = sqlx.Get(db, &blocked, `SELECT EXISTS (SELECT 1 FROM crew_members a JOIN crew_members b ON b.channel_id = a.channel_id
		JOIN crew_blocks x ON x.user_id = a.user_id AND x.blocked_id = b.user_id WHERE a.channel_id = ?)`, channelID)
	return blocked, err
}

// PairBlocked says whether one of the two in a direct channel has blocked the other.
func (r *CrewRepository) PairBlocked(channelID string) (bool, error) {
	blocked, err := pairBlocked(r.db, channelID)
	if err != nil {
		return false, fmt.Errorf("crew pair blocked: %w", err)
	}
	return blocked, nil
}

// ---- What the superadmin may delete: what somebody has reported, and what they
// read themselves as a member of a channel.

// ModerateMessage deletes a message of anybody, with a line that says who did it.
func (r *CrewRepository) ModerateMessage(messageID int64, userID string) (CrewSent, error) {
	sent := CrewSent{Fresh: true}
	var channelID string
	err := r.db.Get(&channelID, `SELECT channel_id FROM crew_messages WHERE id = ?`, messageID)
	if errors.Is(err, sql.ErrNoRows) {
		return sent, ErrCrewNotFound
	}
	if err != nil {
		return sent, fmt.Errorf("crew moderate: %w", err)
	}
	reported, err := r.Reported(messageID)
	if err != nil {
		return sent, err
	}
	if !reported {
		access, err := r.Access(channelID, userID)
		if err != nil {
			return sent, err
		}
		if access.Channel.Kind == models.CrewKindDirect || messageID < access.VisibleFrom {
			return sent, ErrCrewNotFound
		}
	}
	err = r.inTx("moderate", func(tx *sqlx.Tx) error {
		if sent.Channel, err = lockChannel(tx, channelID); err != nil {
			return err
		}
		if err := tx.Select(&sent.Members, crewReadersQuery, channelID); err != nil {
			return err
		}
		var open int
		if err := tx.Get(&open, `SELECT COUNT(*) FROM crew_messages WHERE id = ? AND deleted_at IS NULL AND author_kind <> 'system'`, messageID); err != nil {
			return err
		}
		if open == 0 {
			return ErrCrewNotFound
		}
		if err := wipe(tx, messageID); err != nil {
			return err
		}
		if err := touch(tx, &sent.Channel, messageID); err != nil {
			return err
		}
		return addSystem(tx, &sent.Channel, userID, models.CrewSystemModerated)
	})
	if err != nil {
		return CrewSent{}, err
	}
	if sent.Message, err = r.message(messageID); err != nil {
		return CrewSent{}, fmt.Errorf("crew moderate: %w", err)
	}
	return sent, nil
}

// CrewPlace is a channel or a whole server the superadmin has deleted.
type CrewPlace struct {
	ServerID string
	Channels []string
	// Reporters of other messages in there, they hear of it as well
	Reporters []string
}

// ModeratePlace deletes the channel a report comes from, or the whole server.
// Without an open report there is no way to it, and none to what two people
// have between them. The other reports from there are settled with it, for what
// they are about is gone.
func (r *CrewRepository) ModeratePlace(report models.CrewReportCase, wholeServer bool) (CrewPlace, error) {
	place := CrewPlace{Channels: []string{report.ChannelID}, Reporters: []string{}}
	err := r.inServerTx("moderate place", func(tx *sqlx.Tx) error {
		if err := tx.Get(&place.ServerID, `SELECT c.server_id FROM crew_channels c JOIN crew_reports x ON x.channel_id = c.id
			WHERE x.id = ? AND x.decided_at IS NULL AND c.kind <> 'direct'`, report.ID); errors.Is(err, sql.ErrNoRows) {
			return ErrCrewNotFound
		} else if err != nil {
			return err
		}
		if err := lockServer(tx, place.ServerID); err != nil {
			return err
		}
		if wholeServer {
			channels, err := removeServer(tx, place.ServerID)
			if err != nil {
				return err
			}
			place.Channels = channels
		} else {
			if _, err := lockChannel(tx, report.ChannelID); err != nil {
				return err
			}
			if err := removeChannel(tx, report.ChannelID); err != nil {
				return err
			}
		}
		// The same message is settled together with the report itself
		others, args, err := sqlx.In(`message_id > 0 AND message_id <> ? AND decided_at IS NULL AND channel_id IN (?)`, report.MessageID, place.Channels)
		if err != nil {
			return err
		}
		if err := tx.Select(&place.Reporters, `SELECT DISTINCT reporter_id FROM crew_reports WHERE `+others+` FOR UPDATE`, args...); err != nil {
			return err
		}
		_, err = tx.Exec(`UPDATE crew_reports SET decision = ?, decided_at = ?, seen = FALSE, target_seen = FALSE, sealed_files = '' WHERE `+others,
			append([]any{models.CrewDecisionRemoved, time.Now()}, args...)...)
		return err
	})
	return place, err
}

// DropChannel takes out any channel, a conversation between two people as well.
// It is for the tool that makes the test data, no account gets to it.
func (r *CrewRepository) DropChannel(channelID string) error {
	return r.inTx("drop channel", func(tx *sqlx.Tx) error { return removeChannel(tx, channelID) })
}

// DropServer is for the same tool.
func (r *CrewRepository) DropServer(serverID string) error {
	return r.inServerTx("drop server", func(tx *sqlx.Tx) error {
		if err := lockServer(tx, serverID); err != nil {
			return err
		}
		_, err := removeServer(tx, serverID)
		return err
	})
}
