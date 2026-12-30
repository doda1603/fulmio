package repository

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jmoiron/sqlx"

	"fulmio/backend/internal/models"
)

// CrewRepository keeps the channels, members and messages of Crew.
type CrewRepository struct {
	db *sqlx.DB
}

func NewCrewRepository(db *sqlx.DB) *CrewRepository {
	return &CrewRepository{db: db}
}

var (
	// ErrCrewNotFound also stands for a private channel of others: nobody
	// learns that it exists.
	ErrCrewNotFound  = errors.New("crew: not found")
	ErrCrewForbidden = errors.New("crew: not allowed")
	ErrCrewNotMember = errors.New("crew: not a member")
	ErrCrewFull      = errors.New("crew: too many members")
	ErrCrewTooMany   = errors.New("crew: too many channels")
	ErrCrewBadImage  = errors.New("crew: unknown image")
	ErrCrewNoUser    = errors.New("crew: no such user")
)

const crewOptions = ` ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`

// is_public means open for everybody in the server. invite_code and
// invite_expires_at are from the time before servers, nobody uses them any more.
//
// Every change in a channel raises crew_channels.rev, and the message it
// touched keeps that number. A device that was offline asks for everything
// above the last number it knows and misses neither edits nor reactions.
const crewChannelsDDL = `
	CREATE TABLE IF NOT EXISTS crew_channels (
		id CHAR(36) PRIMARY KEY,
		kind VARCHAR(8) NOT NULL DEFAULT 'text',
		name VARCHAR(60) NOT NULL,
		topic VARCHAR(300) NOT NULL DEFAULT '',
		is_public BOOLEAN NOT NULL DEFAULT FALSE,
		public_from BIGINT NOT NULL DEFAULT 0,
		owner_id CHAR(36) NOT NULL,
		rev BIGINT NOT NULL DEFAULT 0,
		last_message_id BIGINT NOT NULL DEFAULT 0,
		last_message_at DATETIME(3) NULL,
		invite_code VARCHAR(32) NULL,
		invite_expires_at DATETIME NULL,
		created_at DATETIME(3) NOT NULL,
		UNIQUE KEY uq_crew_invite (invite_code),
		KEY idx_crew_owner (owner_id)
	)` + crewOptions

const crewMembersDDL = `
	CREATE TABLE IF NOT EXISTS crew_members (
		channel_id CHAR(36) NOT NULL,
		user_id CHAR(36) NOT NULL,
		visible_from BIGINT NOT NULL DEFAULT 0,
		last_read_id BIGINT NOT NULL DEFAULT 0,
		notify VARCHAR(8) NOT NULL DEFAULT 'all',
		joined_at DATETIME(3) NOT NULL,
		PRIMARY KEY (channel_id, user_id),
		KEY idx_crew_member_user (user_id)
	)` + crewOptions

const crewMessagesDDL = `
	CREATE TABLE IF NOT EXISTS crew_messages (
		id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
		channel_id CHAR(36) NOT NULL,
		author_id CHAR(36) NOT NULL,
		author_kind VARCHAR(8) NOT NULL DEFAULT 'user',
		author_label VARCHAR(40) NULL,
		author_avatar VARCHAR(64) NOT NULL DEFAULT '',
		sources TEXT NULL,
		client_id CHAR(36) NOT NULL,
		body TEXT NOT NULL,
		reply_to BIGINT NULL,
		rev BIGINT NOT NULL,
		created_at DATETIME(3) NOT NULL,
		edited_at DATETIME(3) NULL,
		deleted_at DATETIME(3) NULL,
		UNIQUE KEY uq_crew_client (author_id, client_id),
		KEY idx_crew_message_channel (channel_id, id),
		KEY idx_crew_message_rev (channel_id, rev)
	)` + crewOptions

const crewReactionsDDL = `
	CREATE TABLE IF NOT EXISTS crew_reactions (
		message_id BIGINT NOT NULL,
		user_id CHAR(36) NOT NULL,
		reaction VARCHAR(16) NOT NULL,
		created_at DATETIME(3) NOT NULL,
		PRIMARY KEY (message_id, reaction, user_id)
	)` + crewOptions

const crewMentionsDDL = `
	CREATE TABLE IF NOT EXISTS crew_mentions (
		user_id CHAR(36) NOT NULL,
		channel_id CHAR(36) NOT NULL,
		message_id BIGINT NOT NULL,
		PRIMARY KEY (user_id, channel_id, message_id),
		KEY idx_crew_mention_message (message_id)
	)` + crewOptions

const crewImagesDDL = `
	CREATE TABLE IF NOT EXISTS crew_images (
		id CHAR(36) PRIMARY KEY,
		channel_id CHAR(36) NOT NULL,
		uploader_id CHAR(36) NOT NULL,
		message_id BIGINT NULL,
		storage_key VARCHAR(255) NOT NULL,
		mime VARCHAR(40) NOT NULL,
		width INT NOT NULL,
		height INT NOT NULL,
		size BIGINT NOT NULL,
		created_at DATETIME(3) NOT NULL,
		KEY idx_crew_image_message (message_id),
		KEY idx_crew_image_channel (channel_id)
	)` + crewOptions

func (r *CrewRepository) EnsureSchema() error {
	for name, ddl := range map[string]string{
		"crew_channels": crewChannelsDDL, "crew_members": crewMembersDDL, "crew_messages": crewMessagesDDL,
		"crew_reactions": crewReactionsDDL, "crew_mentions": crewMentionsDDL, "crew_images": crewImagesDDL,
	} {
		if _, err := r.db.Exec(ddl); err != nil {
			return fmt.Errorf("failed to ensure %s schema: %w", name, err)
		}
	}
	if err := r.ensureAgentSchema(); err != nil {
		return err
	}
	if err := r.ensureServerSchema(); err != nil {
		return err
	}
	if err := r.ensureServerAISchema(); err != nil {
		return err
	}
	if err := r.ensureSafetySchema(); err != nil {
		return err
	}
	if err := r.ensureFilterSchema(); err != nil {
		return err
	}
	if err := r.ensureTypingSchema(); err != nil {
		return err
	}
	if err := r.ensureReceiptsSchema(); err != nil {
		return err
	}
	if err := r.ensureIdentitySchema(); err != nil {
		return err
	}
	if err := r.ensureSealedSchema(); err != nil {
		return err
	}
	if err := r.ensureCallsSchema(); err != nil {
		return err
	}
	if err := ensureAIConsentSchema(r.db); err != nil {
		return err
	}
	// Only now there is everything they need
	if err := r.fillFirst(); err != nil {
		return err
	}
	return r.furnishServers()
}

func (r *CrewRepository) inTx(what string, run func(tx *sqlx.Tx) error) error {
	return r.inTxAt(what, sql.LevelDefault, run)
}

// inServerTx is for whatever locks a server and then its channels. Every look
// is at the newest state: MariaDB otherwise gives up with "Record has changed
// since last read" if somebody has written in a channel between the two locks.
func (r *CrewRepository) inServerTx(what string, run func(tx *sqlx.Tx) error) error {
	return r.inTxAt(what, sql.LevelReadCommitted, run)
}

func (r *CrewRepository) inTxAt(what string, level sql.IsolationLevel, run func(tx *sqlx.Tx) error) error {
	tx, err := r.db.BeginTxx(context.Background(), &sql.TxOptions{Isolation: level})
	if err != nil {
		return fmt.Errorf("crew %s: %w", what, err)
	}
	defer tx.Rollback()
	if err := run(tx); err != nil {
		return fmt.Errorf("crew %s: %w", what, err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("crew %s: %w", what, err)
	}
	return nil
}

const crewChannelColumns = `c.id, c.server_id, c.kind, c.name, c.topic, c.is_public, c.public_from, c.owner_id, c.rev,
	c.last_message_id, c.last_message_at, c.created_at, c.memory_on, c.keep_days, c.keep_from, c.sealed`

// lockChannel holds the channel until the transaction ends. All writes go
// through it, so numbers and messages appear in the same order for everybody.
func lockChannel(tx *sqlx.Tx, channelID string) (models.CrewChannel, error) {
	var channel models.CrewChannel
	err := tx.Get(&channel, `SELECT `+crewChannelColumns+` FROM crew_channels c WHERE c.id = ? FOR UPDATE`, channelID)
	if errors.Is(err, sql.ErrNoRows) {
		return channel, ErrCrewNotFound
	}
	return channel, err
}

// managesTx says whether somebody runs a channel, and whether they are in it at all.
func managesTx(tx *sqlx.Tx, channel models.CrewChannel, userID string) (manages, member bool, err error) {
	var state struct {
		Member bool   `db:"member"`
		Role   string `db:"role"`
	}
	err = tx.Get(&state, `SELECT EXISTS (SELECT 1 FROM crew_members WHERE channel_id = ? AND user_id = ?) AS member,
		COALESCE((SELECT role FROM crew_server_members WHERE server_id = ? AND user_id = ?), '') AS role`, channel.ID, userID, channel.ServerID, userID)
	return state.Member && models.CrewManages(channel, userID, state.Role), state.Member, err
}

// lockManaged lets those in who run the channel (see CrewManages).
func lockManaged(tx *sqlx.Tx, channelID, userID string) (models.CrewChannel, error) {
	channel, err := lockChannel(tx, channelID)
	if err != nil {
		return channel, err
	}
	manages, member, err := managesTx(tx, channel, userID)
	switch {
	case err != nil:
		return channel, err
	case !member:
		// Outsiders of a private channel must not learn from the answer that it exists
		return channel, ErrCrewNotFound
	case !manages:
		return channel, ErrCrewForbidden
	}
	return channel, nil
}

// addSystem writes a line such as "Anna ist beigetreten".
func addSystem(tx *sqlx.Tx, channel *models.CrewChannel, userID, what string) error {
	channel.Rev++
	result, err := tx.Exec(`INSERT INTO crew_messages (channel_id, author_id, author_kind, client_id, body, rev, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)`, channel.ID, userID, models.CrewAuthorSystem, uuid.New().String(), what, channel.Rev, time.Now())
	if err != nil {
		return err
	}
	if channel.LastMessageID, err = result.LastInsertId(); err != nil {
		return err
	}
	_, err = tx.Exec(`UPDATE crew_channels SET rev = ?, last_message_id = ? WHERE id = ?`, channel.Rev, channel.LastMessageID, channel.ID)
	return err
}

// Access says what the account may do in the channel, or ErrCrewNotFound.
func (r *CrewRepository) Access(channelID, userID string) (models.CrewAccess, error) {
	var row struct {
		models.CrewChannel
		VisibleFrom int64  `db:"visible_from"`
		Role        string `db:"role"`
	}
	err := r.db.Get(&row, `SELECT `+crewChannelColumns+`, m.visible_from, COALESCE(s.role, '') AS role
		FROM crew_channels c JOIN crew_members m ON m.channel_id = c.id AND m.user_id = ?
		LEFT JOIN crew_server_members s ON s.server_id = c.server_id AND s.user_id = m.user_id
		WHERE c.id = ?`, userID, channelID)
	if errors.Is(err, sql.ErrNoRows) {
		return models.CrewAccess{}, ErrCrewNotFound
	}
	if err != nil {
		return models.CrewAccess{}, fmt.Errorf("crew access: %w", err)
	}
	return models.CrewAccess{Channel: row.CrewChannel, Member: true, Manages: models.CrewManages(row.CrewChannel, userID, row.Role), VisibleFrom: row.VisibleFrom}, nil
}

// Whole opens any channel from its first message. It is for the server itself,
// which has agents answer and calls ring, never for what an account asks for.
func (r *CrewRepository) Whole(channelID string) (models.CrewAccess, error) {
	var channel models.CrewChannel
	err := r.db.Get(&channel, `SELECT `+crewChannelColumns+` FROM crew_channels c WHERE c.id = ?`, channelID)
	if errors.Is(err, sql.ErrNoRows) {
		return models.CrewAccess{}, ErrCrewNotFound
	}
	if err != nil {
		return models.CrewAccess{}, fmt.Errorf("crew channel: %w", err)
	}
	return models.CrewAccess{Channel: channel}, nil
}

const crewViewColumns = `c.id, c.server_id, COALESCE(s.name, '') AS server_name, c.kind, c.topic, c.is_public, c.public_from > 0 AS history_hidden, me.visible_from = 0 AS knows_past, c.owner_id,
	COALESCE(o.username, '') AS owner_name, c.rev, c.last_message_id, c.last_message_at, c.keep_days, c.keep_from, c.sealed, ` + crewChannelMedia + `,
	(SELECT COUNT(*) FROM crew_members x WHERE x.channel_id = c.id) AS member_count`

// crewIsNews says whether a message m is new for the member me of the channel c. A missed call is.
const crewIsNews = `m.channel_id = c.id AND m.id > me.last_read_id AND m.id >= me.visible_from
				AND m.deleted_at IS NULL AND (m.author_kind <> 'system' OR m.body = '` + models.CrewSystemMissed + `') AND m.author_id <> me.user_id
				AND m.author_id NOT IN (SELECT b.blocked_id FROM crew_blocks b WHERE b.user_id = me.user_id)`

const crewNewMentions = `(SELECT COUNT(*) FROM crew_mentions n
				WHERE n.user_id = me.user_id AND n.channel_id = c.id
				AND n.message_id > me.last_read_id AND n.message_id >= me.visible_from)`

// Waiting is asked for every single push message, so it only counts where the
// number matters. Muted channels do not wait for anybody.
func (r *CrewRepository) Waiting(userID string) (models.CrewWaiting, error) {
	news := []models.CrewNews{}
	if err := r.db.Select(&news, `SELECT c.id, c.kind, `+crewNewMentions+` AS mentions,
			IF(c.kind = 'direct', (SELECT COUNT(*) FROM crew_messages m WHERE `+crewIsNews+`), EXISTS (SELECT 1 FROM crew_messages m WHERE `+crewIsNews+`)) AS unread
		FROM crew_members me JOIN crew_channels c ON c.id = me.channel_id
		WHERE me.user_id = ? AND me.notify <> 'none' AND c.last_message_id > me.last_read_id
			AND NOT (c.kind = 'direct' AND me.closed_at_id >= c.last_message_id)`, userID); err != nil {
		return models.CrewWaiting{}, fmt.Errorf("crew waiting: %w", err)
	}
	invitations, err := r.Invitations(userID)
	if err != nil {
		return models.CrewWaiting{}, err
	}
	requests, err := r.Requests(userID)
	if err != nil {
		return models.CrewWaiting{}, err
	}
	return models.CrewWaitingOf(news, invitations, requests), nil
}

// OwnAmong picks those of the channels an account is a member of.
func (r *CrewRepository) OwnAmong(userID string, channelIDs []string) ([]string, error) {
	own := []string{}
	if len(channelIDs) == 0 {
		return own, nil
	}
	query, args, err := sqlx.In(`SELECT channel_id FROM crew_members WHERE user_id = ? AND channel_id IN (?)`, userID, channelIDs)
	if err != nil {
		return nil, fmt.Errorf("crew own channels: %w", err)
	}
	if err := r.db.Select(&own, query, args...); err != nil {
		return nil, fmt.Errorf("crew own channels: %w", err)
	}
	return own, nil
}

// ChannelsFor lists the channels an account is in.
func (r *CrewRepository) ChannelsFor(userID string) ([]models.CrewChannelView, error) {
	channels := []models.CrewChannelView{}
	err := r.db.Select(&channels, `SELECT `+crewViewColumns+`,
			IF(c.kind = 'direct', COALESCE(pu.username, ''), c.name) AS name, COALESCE(pu.id, '') AS peer_id,
			c.kind = 'direct' AND me.closed_at_id >= c.last_message_id AS closed, me.show_pictures,
			c.kind = 'direct' AND NOT EXISTS (SELECT 1 FROM crew_server_members a JOIN crew_server_members b ON b.server_id = a.server_id
				WHERE a.user_id = me.user_id AND b.user_id = pm.user_id) AS stranger,
			`+crewOwnKeyState+` AS own_key, TRUE AS member, c.kind <> 'direct' AND (c.owner_id = me.user_id OR COALESCE(sm.role, '') IN ('owner', 'mod')) AS manages,
			me.last_read_id, `+crewPeerRead+` AS peer_read_id, me.notify,
			(SELECT COUNT(*) FROM crew_messages m WHERE `+crewIsNews+`) AS unread, `+crewNewMentions+` AS mentions
		FROM crew_members me JOIN crew_channels c ON c.id = me.channel_id
		LEFT JOIN crew_servers s ON s.id = c.server_id
		LEFT JOIN crew_server_members sm ON sm.server_id = c.server_id AND sm.user_id = me.user_id
		LEFT JOIN crew_members pm ON c.kind = 'direct' AND pm.channel_id = c.id AND pm.user_id <> me.user_id
		LEFT JOIN users pu ON pu.id = pm.user_id
		LEFT JOIN users o ON o.id = c.owner_id
		WHERE me.user_id = ?
		ORDER BY c.created_at, c.id`, userID)
	if err != nil {
		return nil, fmt.Errorf("crew channels: %w", err)
	}
	return channels, nil
}

var crewMembersQuery = `SELECT m.user_id, u.username, COALESCE(s.role, '') AS role
	FROM crew_members m JOIN users u ON u.id = m.user_id JOIN crew_channels c ON c.id = m.channel_id
	LEFT JOIN crew_server_members s ON s.server_id = c.server_id AND s.user_id = m.user_id
	WHERE m.channel_id = ? ORDER BY ` + fmt.Sprintf(crewRoleOrder, "s") + `, u.username`

func (r *CrewRepository) Members(channelID string) ([]models.CrewMember, error) {
	members := []models.CrewMember{}
	if err := r.db.Select(&members, crewMembersQuery, channelID); err != nil {
		return nil, fmt.Errorf("crew members: %w", err)
	}
	return members, nil
}

func (r *CrewRepository) MemberIDs(channelID string) ([]string, error) {
	ids := []string{}
	if err := r.db.Select(&ids, `SELECT user_id FROM crew_members WHERE channel_id = ?`, channelID); err != nil {
		return nil, fmt.Errorf("crew member ids: %w", err)
	}
	return ids, nil
}

// insertChannel makes a channel. An open one has everybody of the server in it
// from the start, a private one only whoever makes it.
func insertChannel(tx *sqlx.Tx, serverID, ownerID, kind, name, topic string, public bool) (string, error) {
	id, now := uuid.New().String(), time.Now()
	if _, err := tx.Exec(`INSERT INTO crew_channels (id, server_id, kind, name, topic, is_public, owner_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		id, serverID, kind, name, topic, public, ownerID, now); err != nil {
		return "", err
	}
	if public {
		return id, fillOpen(tx, id)
	}
	_, err := tx.Exec(`INSERT INTO crew_members (channel_id, user_id, notify, joined_at) SELECT ?, user_id, notify, ? FROM crew_server_members WHERE server_id = ? AND user_id = ?`,
		id, now, serverID, ownerID)
	return id, err
}

func (r *CrewRepository) CreateChannel(serverID, userID, kind, name, topic string, public bool, max int) (id string, err error) {
	err = r.inServerTx("create channel", func(tx *sqlx.Tx) error {
		if _, err := lockServerAs(tx, serverID, userID, models.CrewLeads); err != nil {
			return err
		}
		var state struct {
			Here  int `db:"here"`
			Owned int `db:"owned"`
		}
		if err := tx.Get(&state, `SELECT (SELECT COUNT(*) FROM crew_channels WHERE server_id = ?) AS here, (SELECT COUNT(*) FROM crew_channels WHERE owner_id = ?) AS owned`, serverID, userID); err != nil {
			return err
		}
		if state.Here >= models.CrewMaxServerChannels || state.Owned >= max {
			return ErrCrewTooMany
		}
		id, err = insertChannel(tx, serverID, userID, kind, name, topic, public)
		return err
	})
	return id, err
}

// OpenDirect gives back the one channel two people share, and makes it if there
// is none yet. The other person sees nothing of it until something is written.
func (r *CrewRepository) OpenDirect(userID, peerID string) (id string, err error) {
	pair := models.CrewPair(userID, peerID)
	err = r.inTx("open direct", func(tx *sqlx.Tx) error {
		now := time.Now()
		// Both may begin at the same moment, the pair lets only one channel in
		if _, err := tx.Exec(`INSERT INTO crew_channels (id, kind, name, owner_id, pair, created_at) VALUES (?, ?, '', '', ?, ?)
			ON DUPLICATE KEY UPDATE pair = pair`, uuid.New().String(), models.CrewKindDirect, pair, now); err != nil {
			return err
		}
		if err := tx.Get(&id, `SELECT id FROM crew_channels WHERE pair = ? FOR UPDATE`, pair); err != nil {
			return err
		}
		if _, err := tx.Exec(`INSERT INTO crew_members (channel_id, user_id, notify, joined_at, closed_at_id) VALUES (?, ?, ?, ?, -1), (?, ?, ?, ?, 0)
			ON DUPLICATE KEY UPDATE channel_id = VALUES(channel_id)`,
			id, userID, models.CrewNotifyAll, now, id, peerID, models.CrewNotifyAll, now); err != nil {
			return err
		}
		_, err := tx.Exec(`UPDATE crew_members SET closed_at_id = -1 WHERE channel_id = ? AND user_id = ?`, id, userID)
		return err
	})
	return id, err
}

// CloseDirect puts a direct channel away for one of the two, until the next message.
func (r *CrewRepository) CloseDirect(channelID, userID string) error {
	_, err := r.db.Exec(`UPDATE crew_members m JOIN crew_channels c ON c.id = m.channel_id SET m.closed_at_id = c.last_message_id
		WHERE m.channel_id = ? AND m.user_id = ? AND c.kind = 'direct'`, channelID, userID)
	if err != nil {
		return fmt.Errorf("crew close direct: %w", err)
	}
	return nil
}

// Acquaintances are the people an account shares a server with, or has written
// with. Everybody else has to be known by name: who has an account is nobody's business.
func (r *CrewRepository) Acquaintances(userID string) ([]models.CrewPerson, error) {
	people := []models.CrewPerson{}
	err := r.db.Select(&people, `SELECT u.id AS user_id, u.username FROM users u WHERE u.id <> ? AND (
			u.id IN (SELECT other.user_id FROM crew_server_members me JOIN crew_server_members other ON other.server_id = me.server_id WHERE me.user_id = ?)
			OR u.id IN (SELECT other.user_id FROM crew_members me JOIN crew_channels c ON c.id = me.channel_id AND c.kind = 'direct' AND c.last_message_id > 0
				JOIN crew_members other ON other.channel_id = me.channel_id WHERE me.user_id = ?)
		) AND u.id NOT IN (SELECT blocked_id FROM crew_blocks WHERE user_id = ?) ORDER BY u.username LIMIT 300`, userID, userID, userID, userID)
	if err != nil {
		return nil, fmt.Errorf("crew acquaintances: %w", err)
	}
	return people, nil
}

func (r *CrewRepository) RenameChannel(channelID, userID, name, topic string) error {
	return r.inTx("rename channel", func(tx *sqlx.Tx) error {
		if _, err := lockManaged(tx, channelID, userID); err != nil {
			return err
		}
		_, err := tx.Exec(`UPDATE crew_channels SET name = ?, topic = ? WHERE id = ?`, name, topic, channelID)
		return err
	})
}

// lockServerOf comes before the lock of the channel wherever members change.
func lockServerOf(tx *sqlx.Tx, channelID string) error {
	var serverID string
	err := tx.Get(&serverID, `SELECT server_id FROM crew_channels WHERE id = ?`, channelID)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrCrewNotFound
	}
	if err != nil || serverID == "" { // a direct channel belongs to no server
		return err
	}
	return lockServer(tx, serverID)
}

// SetVisibility opens a channel for the whole server or closes it. What was
// written while it was private stays with its members, unless it is released.
// That also holds for people who come to the server later. Once closed, those
// who are in it stay, nobody else gets in by themselves any more.
func (r *CrewRepository) SetVisibility(channelID, ownerID string, public, releaseHistory bool) error {
	return r.inServerTx("set visibility", func(tx *sqlx.Tx) error {
		if err := lockServerOf(tx, channelID); err != nil {
			return err
		}
		channel, err := lockManaged(tx, channelID, ownerID)
		if err != nil {
			return err
		}
		if public && !channel.IsPublic {
			channel.PublicFrom = channel.LastMessageID + 1
			if channel.LastMessageID == 0 {
				channel.PublicFrom = 0
			}
			if err := hideNotes(tx, channelID, true); err != nil {
				return err
			}
		}
		release := releaseHistory && public && channel.PublicFrom > 0
		if release {
			var from int64
			if err := tx.Get(&from, `SELECT visible_from FROM crew_members WHERE channel_id = ? AND user_id = ?`, channelID, ownerID); err != nil {
				return err
			}
			if !(models.CrewAccess{VisibleFrom: from}).KnowsPast() {
				return ErrCrewForbidden
			}
			channel.PublicFrom = 0
			if err := hideNotes(tx, channelID, false); err != nil {
				return err
			}
			if _, err := tx.Exec(`UPDATE crew_members SET visible_from = 0 WHERE channel_id = ?`, channelID); err != nil {
				return err
			}
		}
		if _, err := tx.Exec(`UPDATE crew_channels SET is_public = ?, public_from = ? WHERE id = ?`, public, channel.PublicFrom, channelID); err != nil {
			return err
		}
		if public {
			if err := fillOpen(tx, channelID); err != nil {
				return err
			}
		}
		if public != channel.IsPublic {
			what := models.CrewSystemPrivate
			if public {
				what = models.CrewSystemPublic
			}
			if err := addSystem(tx, &channel, ownerID, what); err != nil {
				return err
			}
		}
		if release {
			return addSystem(tx, &channel, ownerID, models.CrewSystemHistory)
		}
		return nil
	})
}

// removeChannel deletes everything of a channel.
func removeChannel(tx *sqlx.Tx, channelID string) error {
	if err := dropFiles(tx, `channel_id = ?`, channelID); err != nil {
		return err
	}
	for _, query := range []string{
		`DELETE x FROM crew_reactions x JOIN crew_messages m ON m.id = x.message_id WHERE m.channel_id = ?`,
		`DELETE FROM crew_mentions WHERE channel_id = ?`,
		`DELETE FROM crew_channel_agents WHERE channel_id = ?`,
		`DELETE FROM crew_jobs WHERE channel_id = ?`,
		`DELETE FROM crew_memories WHERE channel_id = ?`,
		`DELETE FROM crew_skills WHERE channel_id = ?`,
		`DELETE p FROM crew_call_people p JOIN crew_calls c ON c.id = p.call_id WHERE c.channel_id = ?`,
		`DELETE FROM crew_calls WHERE channel_id = ?`,
		`DELETE FROM crew_messages WHERE channel_id = ?`,
		`DELETE FROM crew_members WHERE channel_id = ?`,
		`DELETE FROM crew_channels WHERE id = ?`,
	} {
		if _, err := tx.Exec(query, channelID); err != nil {
			return err
		}
	}
	return nil
}

func (r *CrewRepository) DeleteChannel(channelID, userID string) error {
	return r.inTx("delete channel", func(tx *sqlx.Tx) error {
		if _, err := lockManaged(tx, channelID, userID); err != nil {
			return err
		}
		return removeChannel(tx, channelID)
	})
}

// addMember reports false if the account was in already.
func addMember(tx *sqlx.Tx, channel *models.CrewChannel, userID string, visibleFrom int64) (bool, error) {
	var state struct {
		Members int  `db:"members"`
		Already bool `db:"already"`
	}
	if err := tx.Get(&state, `SELECT COUNT(*) AS members, COALESCE(SUM(user_id = ?), 0) > 0 AS already
		FROM crew_members WHERE channel_id = ?`, userID, channel.ID); err != nil {
		return false, err
	}
	if state.Already {
		return false, nil
	}
	if state.Members >= models.CrewMaxMembers {
		return false, ErrCrewFull
	}
	// What was there before counts as read, otherwise joining shows hundreds of unread messages
	if _, err := tx.Exec(`INSERT INTO crew_members (channel_id, user_id, visible_from, last_read_id, notify, joined_at)
		SELECT ?, user_id, ?, ?, notify, ? FROM crew_server_members WHERE server_id = ? AND user_id = ?`,
		channel.ID, visibleFrom, channel.LastMessageID, time.Now(), channel.ServerID, userID); err != nil {
		return false, err
	}
	return true, addSystem(tx, channel, userID, models.CrewSystemJoined)
}

// AddMember brings somebody from the server into a private channel. In open ones everybody is.
func (r *CrewRepository) AddMember(channelID, managerID, userID string) (joined bool, err error) {
	err = r.inServerTx("add member", func(tx *sqlx.Tx) error {
		if err := lockServerOf(tx, channelID); err != nil {
			return err
		}
		channel, err := lockManaged(tx, channelID, managerID)
		if err != nil {
			return err
		}
		role, err := roleIn(tx, channel.ServerID, userID)
		if err != nil {
			return err
		}
		if role == "" {
			return ErrCrewNotInServer
		}
		joined, err = addMember(tx, &channel, userID, channel.PublicFrom)
		return err
	})
	return joined, err
}

// RemoveMember takes somebody out of a private channel. Out of an open one
// leads only the way out of the server.
func (r *CrewRepository) RemoveMember(channelID, managerID, userID string) error {
	return r.inTx("remove member", func(tx *sqlx.Tx) error {
		channel, err := lockManaged(tx, channelID, managerID)
		if err != nil {
			return err
		}
		if channel.IsPublic {
			return ErrCrewOpenChannel
		}
		actor, err := roleIn(tx, channel.ServerID, managerID)
		if err != nil {
			return err
		}
		target, err := roleIn(tx, channel.ServerID, userID)
		if err != nil {
			return err
		}
		// Whoever has made the channel decides about everybody but the owner of the server
		if channel.OwnerID == managerID {
			actor = models.CrewRoleOwner
		}
		if userID == managerID || !models.CrewMayRemove(actor, target) {
			return ErrCrewForbidden
		}
		_, err = leaveChannel(tx, &channel, userID, models.CrewSystemRemoved)
		return err
	})
}

func eraseMember(tx *sqlx.Tx, channelID, userID string) error {
	for _, table := range []string{"crew_members", "crew_mentions"} {
		if _, err := tx.Exec(`DELETE FROM `+table+` WHERE channel_id = ? AND user_id = ?`, channelID, userID); err != nil {
			return err
		}
	}
	return nil
}

// leaveChannel takes somebody out, with a line for the others. If whoever has
// made the channel goes, the member who has been there longest takes over. The
// last one takes the channel along.
func leaveChannel(tx *sqlx.Tx, channel *models.CrewChannel, userID, what string) (removed bool, err error) {
	var member int
	if err := tx.Get(&member, `SELECT COUNT(*) FROM crew_members WHERE channel_id = ? AND user_id = ?`, channel.ID, userID); err != nil {
		return false, err
	}
	if member == 0 {
		return false, ErrCrewNotFound
	}
	if err := eraseMember(tx, channel.ID, userID); err != nil {
		return false, err
	}
	if err := addSystem(tx, channel, userID, what); err != nil {
		return false, err
	}
	if err := takeAgentsAlong(tx, channel, userID); err != nil {
		return false, err
	}
	if channel.OwnerID != userID {
		return false, nil
	}
	return handOver(tx, channel.ID)
}

// Leave is for private channels. An open one belongs to everybody in the
// server, and a direct one can only be closed.
func (r *CrewRepository) Leave(channelID, userID string) (removed bool, err error) {
	err = r.inTx("leave channel", func(tx *sqlx.Tx) error {
		channel, err := lockChannel(tx, channelID)
		if err != nil {
			return err
		}
		if channel.Kind == models.CrewKindDirect {
			return ErrCrewForbidden
		}
		if channel.IsPublic {
			return ErrCrewOpenChannel
		}
		removed, err = leaveChannel(tx, &channel, userID, models.CrewSystemLeft)
		return err
	})
	return removed, err
}

// leaveDirect keeps the conversation for the other person, until they are gone too.
func leaveDirect(tx *sqlx.Tx, channelID, userID string) error {
	if _, err := tx.Exec(`DELETE FROM crew_members WHERE channel_id = ? AND user_id = ?`, channelID, userID); err != nil {
		return err
	}
	var left int
	if err := tx.Get(&left, `SELECT COUNT(*) FROM crew_members WHERE channel_id = ?`, channelID); err != nil || left > 0 {
		return err
	}
	return removeChannel(tx, channelID)
}

// handOver says true if nobody was left and the channel is gone.
func handOver(tx *sqlx.Tx, channelID string) (removed bool, err error) {
	var heir string
	err = tx.Get(&heir, `SELECT m.user_id FROM crew_members m JOIN users u ON u.id = m.user_id
		WHERE m.channel_id = ? ORDER BY m.joined_at, m.user_id LIMIT 1`, channelID)
	if errors.Is(err, sql.ErrNoRows) {
		return true, removeChannel(tx, channelID)
	}
	if err != nil {
		return false, err
	}
	_, err = tx.Exec(`UPDATE crew_channels SET owner_id = ? WHERE id = ?`, heir, channelID)
	return false, err
}

// DeleteUserData runs when an account is deleted. What it wrote and uploaded
// disappears for everybody, servers and channels it owned pass on as if it had
// left. What agents remember because of it goes, and so do its own agents. All of
// it can run again if it broke off.
func (r *CrewRepository) DeleteUserData(userID string) error {
	if err := r.eraseWords(userID); err != nil {
		return err
	}
	servers, err := r.ServersFor(userID)
	if err != nil {
		return err
	}
	for _, server := range servers {
		if _, err := r.LeaveServer(server.ID, userID); err != nil && !errors.Is(err, ErrCrewNotFound) {
			return err
		}
	}
	directs := []string{}
	if err := r.db.Select(&directs, `SELECT channel_id FROM crew_members WHERE user_id = ?`, userID); err != nil {
		return fmt.Errorf("crew delete user: %w", err)
	}
	for _, id := range directs {
		if err := r.inTx("leave direct", func(tx *sqlx.Tx) error {
			if _, err := lockChannel(tx, id); err != nil {
				return err
			}
			return leaveDirect(tx, id, userID)
		}); err != nil && !errors.Is(err, ErrCrewNotFound) {
			return err
		}
	}
	for _, query := range []string{
		`UPDATE crew_runs SET status = '` + models.CrewRunStopped + `' WHERE asked_by = ? AND status IN ('` + models.CrewRunQueued + `', '` + models.CrewRunRunning + `')`,
		`UPDATE crew_runs SET prompt = '' WHERE asked_by = ?`, // may quote what they asked
		`UPDATE crew_servers SET invite_code = NULL, invite_expires_at = NULL WHERE invite_by = ?`,
		`DELETE FROM crew_jobs WHERE created_by = ?`,
		`DELETE FROM crew_skills WHERE by_id = ? AND proposed = TRUE`,
		`DELETE FROM crew_memories WHERE by_id = ?`, `DELETE FROM crew_server_invites WHERE user_id = ?`, `DELETE FROM crew_server_invites WHERE by_id = ?`,
		`DELETE FROM crew_requests WHERE from_id = ?`, `DELETE FROM crew_requests WHERE to_id = ?`, `DELETE FROM crew_blocks WHERE user_id = ?`, `DELETE FROM crew_blocks WHERE blocked_id = ?`} {
		if _, err := r.db.Exec(query, userID); err != nil {
			return fmt.Errorf("crew delete user: %w", err)
		}
	}
	if err := r.forgetKeys(userID); err != nil {
		return err
	}
	agents := []string{}
	if err := r.db.Select(&agents, `SELECT id FROM crew_agents WHERE owner_id = ?`, userID); err != nil {
		return fmt.Errorf("crew delete user: %w", err)
	}
	for _, id := range agents {
		if _, err := r.DeleteAgent(id); err != nil {
			return err
		}
	}
	return nil
}

// eraseWords empties every message somebody wrote and takes back their files and
// reactions, also in channels they have left. The rows stay, as with Delete. All
// changes in a channel share one number: a device that is behind gets them
// together, or starts anew if there are too many.
func (r *CrewRepository) eraseWords(userID string) error {
	channels, err := r.SpokeIn(userID)
	if err != nil {
		return err
	}
	for _, id := range channels {
		if err := r.inTx("erase words", func(tx *sqlx.Tx) error { return eraseWordsIn(tx, id, userID) }); err != nil && !errors.Is(err, ErrCrewNotFound) {
			return err
		}
	}
	return r.inTx("erase files", func(tx *sqlx.Tx) error {
		// Left over from a channel that is gone itself: nobody can read it, but it is there
		if _, err := tx.Exec(`DELETE m FROM crew_messages m LEFT JOIN crew_channels c ON c.id = m.channel_id
			WHERE m.author_id = ? AND m.author_kind = 'user' AND c.id IS NULL`, userID); err != nil {
			return err
		}
		// Also what was uploaded and never sent
		return dropFiles(tx, `uploader_id = ?`, userID)
	})
}

// SpokeIn lists the channels in which somebody has written or reacted.
func (r *CrewRepository) SpokeIn(userID string) ([]string, error) {
	channels := []string{}
	if err := r.db.Select(&channels, `SELECT channel_id FROM crew_messages WHERE author_id = ? AND author_kind = 'user' AND deleted_at IS NULL
		UNION SELECT m.channel_id FROM crew_reactions x JOIN crew_messages m ON m.id = x.message_id WHERE x.user_id = ?`, userID, userID); err != nil {
		return nil, fmt.Errorf("crew spoke in: %w", err)
	}
	return channels, nil
}

func eraseWordsIn(tx *sqlx.Tx, channelID, userID string) error {
	channel, err := lockChannel(tx, channelID)
	if err != nil {
		return err
	}
	const theirs = `SELECT id FROM crew_messages WHERE channel_id = ? AND author_id = ? AND author_kind = 'user' AND deleted_at IS NULL`
	if err := dropFiles(tx, `message_id IN (`+theirs+`)`, channelID, userID); err != nil {
		return err
	}
	rev := channel.Rev + 1
	for _, step := range []struct {
		query string
		args  []any
	}{
		{`UPDATE crew_messages m JOIN crew_reactions x ON x.message_id = m.id SET m.rev = ? WHERE m.channel_id = ? AND x.user_id = ?`, []any{rev, channelID, userID}},
		{`DELETE x FROM crew_reactions x JOIN crew_messages m ON m.id = x.message_id WHERE m.channel_id = ? AND x.user_id = ?`, []any{channelID, userID}},
		{`DELETE FROM crew_reactions WHERE message_id IN (` + theirs + `)`, []any{channelID, userID}},
		{`DELETE FROM crew_mentions WHERE message_id IN (` + theirs + `)`, []any{channelID, userID}},
		{`UPDATE crew_messages SET body = '', sealed = NULL, deleted_at = ?, rev = ? WHERE channel_id = ? AND author_id = ? AND author_kind = 'user' AND deleted_at IS NULL`,
			[]any{time.Now(), rev, channelID, userID}},
		{`UPDATE crew_channels SET rev = ? WHERE id = ?`, []any{rev, channelID}},
	} {
		if _, err := tx.Exec(step.query, step.args...); err != nil {
			return err
		}
	}
	return nil
}

func (r *CrewRepository) SetNotify(channelID, userID, level string) error {
	return r.touchMember(channelID, userID, "notify", `UPDATE crew_members SET notify = ? WHERE channel_id = ? AND user_id = ?`, level)
}

// MarkRead only moves forward: a slow request must not bring messages back as unread.
func (r *CrewRepository) MarkRead(channelID, userID string, messageID int64) error {
	return r.touchMember(channelID, userID, "mark read", `UPDATE crew_members SET last_read_id = GREATEST(last_read_id, ?) WHERE channel_id = ? AND user_id = ?`, messageID)
}

func (r *CrewRepository) touchMember(channelID, userID, what, query string, value any) error {
	if _, err := r.db.Exec(query, value, channelID, userID); err != nil {
		return fmt.Errorf("crew %s: %w", what, err)
	}
	return nil
}
