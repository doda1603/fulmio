package repository

import (
	"cmp"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/jmoiron/sqlx"

	"fulmio/backend/internal/models"
)

var (
	ErrCrewNoAccount = errors.New("crew: the server has no account of its own")
	// ErrCrewKeyUnread: the owner of the key would get to read a private channel
	// they are not in, and nobody there has agreed
	ErrCrewKeyUnread = errors.New("crew: private channel without consent to the key of the owner")
	// ErrCrewOwnConsent: nobody agrees to what they get to read themselves
	ErrCrewOwnConsent = errors.New("crew: the consent has to come from somebody else")
)

// Whoever locks a server and its account does it in this order: server,
// account, channels.
var crewServerAIDDL = []string{`
	CREATE TABLE IF NOT EXISTS crew_server_ai (
		server_id CHAR(36) PRIMARY KEY,
		owner_id CHAR(36) NOT NULL,
		sealed_key VARCHAR(500) NOT NULL,
		key_tail VARCHAR(8) NOT NULL,
		paused BOOLEAN NOT NULL,
		daily_total_usd DOUBLE NOT NULL,
		daily_user_usd DOUBLE NOT NULL,
		auto_daily INT NOT NULL,
		zdr_only BOOLEAN NOT NULL,
		connected_at DATETIME(3) NOT NULL
	)` + crewOptions,
	`ALTER TABLE crew_server_ai ADD COLUMN IF NOT EXISTS preset VARCHAR(8) NOT NULL DEFAULT 'balanced'`,
	`ALTER TABLE crew_server_ai ADD COLUMN IF NOT EXISTS guests BOOLEAN NOT NULL DEFAULT TRUE`,
	`ALTER TABLE crew_server_ai ADD COLUMN IF NOT EXISTS guest_internet BOOLEAN NOT NULL DEFAULT TRUE`,
	// The same as crew_models, for one server
	`CREATE TABLE IF NOT EXISTS crew_server_models (
		server_id CHAR(36) NOT NULL,
		id VARCHAR(120) NOT NULL,
		name VARCHAR(160) NOT NULL,
		prompt_price DOUBLE NOT NULL DEFAULT 0,
		completion_price DOUBLE NOT NULL DEFAULT 0,
		context_length INT NOT NULL DEFAULT 0,
		images BOOLEAN NOT NULL DEFAULT FALSE,
		user_choice BOOLEAN NOT NULL DEFAULT FALSE,
		score INT NOT NULL DEFAULT 0,
		top_score INT NOT NULL DEFAULT 0,
		expires VARCHAR(10) NOT NULL DEFAULT '',
		gone BOOLEAN NOT NULL DEFAULT FALSE,
		added_at DATETIME(3) NOT NULL,
		PRIMARY KEY (server_id, id)
	)` + crewOptions,
	// Whose key may read this private channel through the agents, see AllowOwnKey
	`ALTER TABLE crew_channels ADD COLUMN IF NOT EXISTS key_ok_for CHAR(36) NOT NULL DEFAULT ''`,
	// The server whose key has paid, empty for the one of the superadmin
	`ALTER TABLE crew_runs ADD COLUMN IF NOT EXISTS key_server CHAR(36) NOT NULL DEFAULT ''`,
}

func (r *CrewRepository) ensureServerAISchema() error {
	for _, ddl := range crewServerAIDDL {
		if _, err := r.db.Exec(ddl); err != nil {
			return fmt.Errorf("failed to ensure crew server ai schema: %w", err)
		}
	}
	return nil
}

const crewServerLimitColumns = `a.preset, a.paused, a.daily_total_usd, a.daily_user_usd, a.auto_daily, a.zdr_only, a.guests, a.guest_internet`

// A key only counts while the server still belongs to whoever has left it there.
const crewServerAIFrom = ` FROM crew_server_ai a JOIN crew_server_members o ON o.server_id = a.server_id AND o.user_id = a.owner_id AND o.role = 'owner'`

// ServerAI returns the account of a server and its sealed key, or
// ErrCrewNoAccount if it uses what the superadmin offers.
func (r *CrewRepository) ServerAI(serverID string) (models.CrewServerAI, string, error) {
	var row struct {
		models.CrewServerAI
		Sealed string `db:"sealed_key"`
	}
	err := r.db.Get(&row, `SELECT a.server_id, a.owner_id, a.key_tail, a.connected_at, a.sealed_key, `+crewServerLimitColumns+crewServerAIFrom+` WHERE a.server_id = ?`, serverID)
	if errors.Is(err, sql.ErrNoRows) {
		return row.CrewServerAI, "", ErrCrewNoAccount
	}
	if err != nil {
		return row.CrewServerAI, "", fmt.Errorf("crew server ai: %w", err)
	}
	return row.CrewServerAI, row.Sealed, nil
}

// ConnectServerAI leaves a sealed key for a server. A new key for the same
// server keeps the limits, and what the server had when it last had one.
func (r *CrewRepository) ConnectServerAI(serverID, ownerID, sealed, tail string) error {
	usual := models.DefaultCrewServerLimits()
	return r.inServerTx("connect server ai", func(tx *sqlx.Tx) error {
		if _, err := lockServerAs(tx, serverID, ownerID, ownsServer); err != nil {
			return err
		}
		_, err := tx.Exec(`INSERT INTO crew_server_ai (server_id, owner_id, sealed_key, key_tail, preset, paused, daily_total_usd, daily_user_usd, auto_daily, zdr_only, guests, guest_internet, connected_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			ON DUPLICATE KEY UPDATE owner_id = VALUES(owner_id), sealed_key = VALUES(sealed_key), key_tail = VALUES(key_tail), connected_at = VALUES(connected_at)`,
			serverID, ownerID, sealed, tail, usual.Preset, usual.Paused, usual.DailyTotalUSD, usual.DailyUserUSD, usual.AutoDaily, usual.ZDROnly, usual.Guests, usual.GuestInternet, time.Now())
		if err != nil {
			return err
		}
		return furnish(tx, serverID)
	})
}

// lockServerAI holds the account, so that counting and entering a run is one
// step for the whole server.
func lockServerAI(tx *sqlx.Tx, serverID string) (models.CrewServerLimits, error) {
	var limits models.CrewServerLimits
	err := tx.Get(&limits, `SELECT `+crewServerLimitColumns+` FROM crew_server_ai a WHERE a.server_id = ? FOR UPDATE`, serverID)
	if errors.Is(err, sql.ErrNoRows) {
		return limits, ErrCrewNoAccount
	}
	return limits, err
}

func (r *CrewRepository) SaveServerLimits(serverID, ownerID string, limits models.CrewServerLimits) error {
	return r.inServerTx("save server limits", func(tx *sqlx.Tx) error {
		if _, err := lockServerAs(tx, serverID, ownerID, ownsServer); err != nil {
			return err
		}
		if _, err := lockServerAI(tx, serverID); err != nil {
			return err
		}
		_, err := tx.Exec(`UPDATE crew_server_ai SET preset = ?, paused = ?, daily_total_usd = ?, daily_user_usd = ?, auto_daily = ?, zdr_only = ?, guests = ?, guest_internet = ? WHERE server_id = ?`,
			limits.Preset, limits.Paused, limits.DailyTotalUSD, limits.DailyUserUSD, limits.AutoDaily, limits.ZDROnly, limits.Guests, limits.GuestInternet, serverID)
		return err
	})
}

// DisconnectServerAI deletes the key. The server is back to what the superadmin
// offers, and everything there is as it was before: the agents of the server
// rest, with their places in the channels, until it has an account again.
func (r *CrewRepository) DisconnectServerAI(serverID, ownerID string) error {
	return r.inServerTx("disconnect server ai", func(tx *sqlx.Tx) error {
		if _, err := lockServerAs(tx, serverID, ownerID, ownsServer); err != nil {
			return err
		}
		return forgetServerAI(tx, serverID)
	})
}

// forgetServerAI also has to run whenever a server changes hands: nobody pays
// for the server of somebody else.
func forgetServerAI(tx *sqlx.Tx, serverID string) error {
	_, err := tx.Exec(`DELETE FROM crew_server_ai WHERE server_id = ?`, serverID)
	return err
}

// ServersWithAccount counts them, for the superadmin.
func (r *CrewRepository) ServersWithAccount() (int, error) {
	var n int
	if err := r.db.Get(&n, `SELECT COUNT(*)`+crewServerAIFrom); err != nil {
		return 0, fmt.Errorf("crew servers with account: %w", err)
	}
	return n, nil
}

// The owner k.id of a key is allowed to read all that agents read in a channel c.
const crewKeyReadsAnyway = `(c.is_public OR EXISTS (SELECT 1 FROM crew_members km WHERE km.channel_id = c.id AND km.user_id = k.id AND km.visible_from <= c.public_from))`

// crewOwnKeyState is CrewChannelView.OwnKey of a channel c.
const crewOwnKeyState = `COALESCE((SELECT IF(` + crewKeyReadsAnyway + `, '', IF(c.key_ok_for = k.id, 'yes', 'ask'))
	FROM (SELECT a.server_id, a.owner_id AS id` + crewServerAIFrom + `) k WHERE k.server_id = c.server_id), '')`

// KeyMayRead says whether agents may work in a channel with the key of ownerID.
// OpenRouter can show the owner of a key everything that was asked with it. So
// in a private channel they have to be in it themselves, from as far back as
// agents read, or the people there have agreed.
func (r *CrewRepository) KeyMayRead(channelID, ownerID string) (bool, error) {
	var may bool
	err := r.db.Get(&may, `SELECT c.key_ok_for = k.id OR `+crewKeyReadsAnyway+` FROM crew_channels c JOIN (SELECT ? AS id) k WHERE c.id = ?`, ownerID, channelID)
	if errors.Is(err, sql.ErrNoRows) {
		return false, ErrCrewNotFound
	}
	if err != nil {
		return false, fmt.Errorf("crew key may read: %w", err)
	}
	return may, nil
}

// AllowOwnKey is the consent to that, or its end. It comes from whoever runs the
// channel, never from the owner of the key, and only holds for this one person.
func (r *CrewRepository) AllowOwnKey(channelID, userID string, allow bool) error {
	return r.inServerTx("allow own key", func(tx *sqlx.Tx) error {
		channel, err := lockManaged(tx, channelID, userID)
		if err != nil {
			return err
		}
		var state struct {
			Owner string `db:"owner"`
			Now   string `db:"now_for"`
		}
		if err := tx.Get(&state, `SELECT COALESCE((SELECT a.owner_id`+crewServerAIFrom+` WHERE a.server_id = c.server_id), '') AS owner, c.key_ok_for AS now_for FROM crew_channels c WHERE c.id = ?`, channelID); err != nil {
			return err
		}
		switch {
		case allow && state.Owner == "":
			return ErrCrewNoAccount
		case allow && state.Owner == userID:
			return ErrCrewOwnConsent
		}
		next, line := "", models.CrewSystemNoKey
		if allow {
			next, line = state.Owner, models.CrewSystemOwnKey
		}
		if next == state.Now {
			return nil
		}
		if _, err := tx.Exec(`UPDATE crew_channels SET key_ok_for = ? WHERE id = ?`, next, channelID); err != nil {
			return err
		}
		return addSystem(tx, &channel, userID, line)
	})
}

// ServerSpend is what the account of a server has paid for, as its owner may see
// it: without the names of private channels they are not in, and of agents that
// belong to others.
func (r *CrewRepository) ServerSpend(serverID, ownerID, by, since string) ([]CrewSpend, error) {
	list, err := r.spend(by, since, serverID)
	if err != nil {
		return nil, err
	}
	switch by {
	case "channel":
		return r.withoutPrivate(list, ownerID, "Private Kanäle ohne dich")
	case "agent":
		var hidden []string
		if err := r.db.Select(&hidden, `SELECT id FROM crew_agents WHERE owner_id NOT IN ('', ?)`, ownerID); err != nil {
			return nil, fmt.Errorf("crew server spend: %w", err)
		}
		return foldSpend(list, hidden, "Eigene Agenten von Mitgliedern"), nil
	}
	return list, nil
}

// foldSpend puts the lines nobody may see one by one into a single one.
func foldSpend(list []CrewSpend, hidden []string, label string) []CrewSpend {
	open, folded := []CrewSpend{}, CrewSpend{Key: "hidden", Label: label}
	for _, line := range list {
		if !slices.Contains(hidden, line.Key) {
			open = append(open, line)
			continue
		}
		folded.Runs += line.Runs
		folded.Messages += line.Messages
		folded.Searches += line.Searches
		folded.Cost += line.Cost
	}
	if folded.Runs == 0 {
		return open
	}
	open = append(open, folded)
	slices.SortStableFunc(open, func(a, b CrewSpend) int { return cmp.Compare(b.Cost, a.Cost) })
	return open
}
