package repository

import (
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/jmoiron/sqlx"

	"fulmio/backend/internal/models"
)

// A conversation is written down when it begins, not only when it ends: after a
// restart of the server it goes on counting from there. Once it is over
// message_id names its line in the channel.
var crewCallsDDL = []string{
	`CREATE TABLE IF NOT EXISTS crew_calls (
		id CHAR(36) PRIMARY KEY,
		channel_id CHAR(36) NOT NULL,
		caller_id CHAR(36) NOT NULL,
		pair_call BOOLEAN NOT NULL DEFAULT FALSE,
		server CHAR(36) NOT NULL,
		started_at DATETIME(3) NOT NULL,
		answered_at DATETIME(3) NULL,
		seen_at DATETIME(3) NOT NULL,
		ended_at DATETIME(3) NULL,
		seconds INT NOT NULL DEFAULT 0,
		message_id BIGINT NULL,
		KEY idx_crew_call_channel (channel_id),
		KEY idx_crew_call_message (message_id),
		KEY idx_crew_call_open (ended_at, seen_at)
	)` + crewOptions,
	`CREATE TABLE IF NOT EXISTS crew_call_people (
		call_id CHAR(36) NOT NULL,
		user_id CHAR(36) NOT NULL,
		place INT NOT NULL,
		PRIMARY KEY (call_id, user_id),
		KEY idx_crew_call_user (user_id)
	)` + crewOptions,
}

// crewSaid leaves out the lines of the system, except those about calls: they
// belong to what goes on between people.
const crewSaid = `(m.author_kind <> 'system' OR m.body IN ('` + models.CrewSystemCall + `', '` + models.CrewSystemMissed + `'))`

func (r *CrewRepository) ensureCallsSchema() error {
	for _, ddl := range crewCallsDDL {
		if _, err := r.db.Exec(ddl); err != nil {
			return fmt.Errorf("failed to ensure crew calls schema: %w", err)
		}
	}
	return nil
}

func orNull(at time.Time) any {
	if at.IsZero() {
		return nil
	}
	return at
}

// writeCall adds a call and whoever is new in it. An account that has been
// deleted meanwhile does not get back in.
func writeCall(tx *sqlx.Tx, call models.CrewCall, known string) error {
	if _, err := tx.Exec(`INSERT INTO crew_calls (id, channel_id, caller_id, pair_call, server, started_at, answered_at, seen_at)
		VALUES (?, ?, COALESCE((SELECT u.id FROM users u WHERE u.id = ?), ''), ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE `+known,
		call.ID, call.ChannelID, call.CallerID, call.Pair, call.Server, call.Started, orNull(call.Answered), time.Now()); err != nil {
		return err
	}
	for place, userID := range call.People {
		if _, err := tx.Exec(`INSERT IGNORE INTO crew_call_people (call_id, user_id, place) SELECT ?, u.id, ? FROM users u WHERE u.id = ?`, call.ID, place, userID); err != nil {
			return err
		}
	}
	return nil
}

func forgetCall(tx *sqlx.Tx, id string) error {
	if _, err := tx.Exec(`DELETE FROM crew_call_people WHERE call_id = ?`, id); err != nil {
		return err
	}
	_, err := tx.Exec(`DELETE FROM crew_calls WHERE id = ?`, id)
	return err
}

// KeepCall writes down that a call has begun, or that somebody has come in. From
// then on it belongs to the process that says so.
func (r *CrewRepository) KeepCall(call models.CrewCall) error {
	return r.inTx("keep call", func(tx *sqlx.Tx) error {
		return writeCall(tx, call, `server = VALUES(server), answered_at = VALUES(answered_at), seen_at = VALUES(seen_at)`)
	})
}

// EndCall closes a call and leaves a line in its channel. Fresh is false if
// there is nothing to say: it was not worth a line, or another process has taken
// it over or closed it.
func (r *CrewRepository) EndCall(call models.CrewCall) (CrewSent, error) {
	sent := CrewSent{}
	// The heartbeat writes in the same row, see inServerTx
	err := r.inTxAt("end call", sql.LevelReadCommitted, func(tx *sqlx.Tx) error {
		channel, err := lockChannel(tx, call.ChannelID)
		if errors.Is(err, ErrCrewNotFound) {
			return forgetCall(tx, call.ID)
		}
		if err != nil {
			return err
		}
		// Normally it is there already. Not if the database was away when it began.
		if err := writeCall(tx, call, `seen_at = seen_at`); err != nil {
			return err
		}
		result, err := tx.Exec(`UPDATE crew_calls SET answered_at = ?, ended_at = ?, seconds = ? WHERE id = ? AND server = ? AND ended_at IS NULL`,
			orNull(call.Answered), call.Ended, call.Seconds(), call.ID, call.Server)
		if err != nil {
			return err
		}
		if n, err := result.RowsAffected(); err != nil || n == 0 {
			return err
		}
		if !call.Worth() {
			return forgetCall(tx, call.ID)
		}
		if err := tx.Select(&sent.Members, crewReadersQuery, channel.ID); err != nil {
			return err
		}
		if sent.Deaf, err = blockersOf(tx, call.CallerID); err != nil {
			return err
		}
		// Empty if the account is gone since
		var caller string
		if err := tx.Get(&caller, `SELECT caller_id FROM crew_calls WHERE id = ?`, call.ID); err != nil {
			return err
		}
		if err := addSystem(tx, &channel, caller, call.Line()); err != nil {
			return err
		}
		if _, err := tx.Exec(`UPDATE crew_calls SET message_id = ? WHERE id = ?`, channel.LastMessageID, call.ID); err != nil {
			return err
		}
		if _, err := tx.Exec(`UPDATE crew_channels SET last_message_at = ? WHERE id = ?`, time.Now(), channel.ID); err != nil {
			return err
		}
		sent.Channel, sent.Fresh = channel, true
		return nil
	})
	if err != nil || !sent.Fresh {
		return CrewSent{}, err
	}
	if sent.Message, err = r.message(sent.Channel.LastMessageID); err != nil {
		return CrewSent{}, fmt.Errorf("crew end call: %w", err)
	}
	return sent, nil
}

const crewCallQuery = `SELECT id, channel_id, caller_id, pair_call, server, started_at, answered_at, seen_at FROM crew_calls WHERE ended_at IS NULL AND `

// openCalls reads calls that are not closed. Ended is when they were last seen.
func (r *CrewRepository) openCalls(where string, args ...any) ([]models.CrewCall, error) {
	rows := []struct {
		ID         string          `db:"id"`
		ChannelID  string          `db:"channel_id"`
		CallerID   string          `db:"caller_id"`
		Pair       bool            `db:"pair_call"`
		Server     string          `db:"server"`
		StartedAt  time.Time       `db:"started_at"`
		AnsweredAt models.NullTime `db:"answered_at"`
		SeenAt     time.Time       `db:"seen_at"`
	}{}
	if err := r.db.Select(&rows, crewCallQuery+where, args...); err != nil {
		return nil, fmt.Errorf("crew open calls: %w", err)
	}
	calls := make([]models.CrewCall, len(rows))
	for i, row := range rows {
		calls[i] = models.CrewCall{ID: row.ID, ChannelID: row.ChannelID, CallerID: row.CallerID, Pair: row.Pair, Server: row.Server,
			Started: row.StartedAt, Answered: row.AnsweredAt.Time, Ended: row.SeenAt}
		if err := r.db.Select(&calls[i].People, `SELECT user_id FROM crew_call_people WHERE call_id = ? ORDER BY place`, row.ID); err != nil {
			return nil, fmt.Errorf("crew open calls: %w", err)
		}
	}
	return calls, nil
}

// OpenCall finds the call that was going on in a channel when its server was
// restarted, nil without one.
func (r *CrewRepository) OpenCall(channelID string, now time.Time) (*models.CrewCall, error) {
	calls, err := r.openCalls(`channel_id = ? AND seen_at > ? ORDER BY started_at DESC LIMIT 1`, channelID, now.Add(-models.CrewCallLost))
	if err != nil || len(calls) == 0 {
		return nil, err
	}
	calls[0].Ended = time.Time{}
	return &calls[0], nil
}

// LostCalls are over, but the server they ran on could not say so any more.
func (r *CrewRepository) LostCalls(now time.Time) ([]models.CrewCall, error) {
	return r.openCalls(`seen_at <= ? ORDER BY started_at LIMIT 50`, now.Add(-models.CrewCallLost))
}

// SeeCalls notes that the calls of a process still go on.
func (r *CrewRepository) SeeCalls(server string, ids []string, now time.Time) error {
	if len(ids) == 0 {
		return nil
	}
	query, args, err := sqlx.In(`UPDATE crew_calls SET seen_at = ? WHERE server = ? AND ended_at IS NULL AND id IN (?)`, now, server, ids)
	if err == nil {
		_, err = r.db.Exec(query, args...)
	}
	if err != nil {
		return fmt.Errorf("crew see calls: %w", err)
	}
	return nil
}

// callsOf reads what became of the calls behind some messages.
func (r *CrewRepository) callsOf(messageIDs []int64) (map[int64]*models.CrewCallLine, error) {
	byID := map[int64]*models.CrewCallLine{}
	if len(messageIDs) == 0 {
		return byID, nil
	}
	lines := []models.CrewCallLine{}
	if err := r.selectIn(&lines, `SELECT message_id, started_at, ended_at, seconds, answered_at IS NOT NULL AS answered FROM crew_calls
		WHERE message_id IN (?) AND ended_at IS NOT NULL`, messageIDs); err != nil {
		return nil, err
	}
	for i := range lines {
		lines[i].People = []models.CrewPerson{}
		byID[lines[i].MessageID] = &lines[i]
	}
	people := []struct {
		models.CrewPerson
		MessageID int64 `db:"message_id"`
	}{}
	if err := r.selectIn(&people, `SELECT c.message_id, u.id AS user_id, u.username FROM crew_calls c JOIN crew_call_people p ON p.call_id = c.id
		JOIN users u ON u.id = p.user_id WHERE c.message_id IN (?) ORDER BY c.message_id, p.place`, messageIDs); err != nil {
		return nil, err
	}
	for _, person := range people {
		line := byID[person.MessageID]
		if line == nil {
			continue
		}
		if line.Count++; line.Count <= models.CrewCallNames {
			line.People = append(line.People, person.CrewPerson)
		}
	}
	return byID, nil
}

// callsInto adds them to short lines, which say nothing else then.
func (r *CrewRepository) callsInto(replies ...*models.CrewReply) error {
	ids := []int64{}
	for _, reply := range replies {
		if reply.AuthorKind == models.CrewAuthorSystem {
			ids = append(ids, reply.ID)
		}
	}
	calls, err := r.callsOf(ids)
	if err != nil {
		return err
	}
	for _, reply := range replies {
		if reply.AuthorKind == models.CrewAuthorSystem {
			reply.Body, reply.Call = "", calls[reply.ID]
		}
	}
	return nil
}
