package repository

import (
	"crypto/rand"
	"database/sql"
	"encoding/base32"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jmoiron/sqlx"

	"fulmio/backend/internal/i18n"
	"fulmio/backend/internal/models"
)

var (
	ErrCrewTooManyServers = errors.New("crew: too many servers")
	ErrCrewOpenChannel    = errors.New("crew: open channels are for the whole server")
	ErrCrewNotInServer    = errors.New("crew: not in the server")
	ErrCrewSelf           = errors.New("crew: that is you")
)

// Whoever changes who is in a server locks its row first, then the channels.
// Everything else locks a single channel, so nobody waits in a circle.
var crewServersDDL = []string{`
	CREATE TABLE IF NOT EXISTS crew_servers (
		id CHAR(36) PRIMARY KEY,
		name VARCHAR(60) NOT NULL,
		invite_code VARCHAR(32) NULL,
		invite_expires_at DATETIME NULL,
		invite_by CHAR(36) NOT NULL DEFAULT '',
		created_at DATETIME(3) NOT NULL,
		UNIQUE KEY uq_crew_server_invite (invite_code)
	)` + crewOptions, `
	CREATE TABLE IF NOT EXISTS crew_server_members (
		server_id CHAR(36) NOT NULL,
		user_id CHAR(36) NOT NULL,
		role VARCHAR(8) NOT NULL DEFAULT 'member',
		notify VARCHAR(8) NOT NULL DEFAULT 'all',
		joined_at DATETIME(3) NOT NULL,
		PRIMARY KEY (server_id, user_id),
		KEY idx_crew_server_member_user (user_id)
	)` + crewOptions, `
	CREATE TABLE IF NOT EXISTS crew_server_invites (
		server_id CHAR(36) NOT NULL,
		user_id CHAR(36) NOT NULL,
		by_id CHAR(36) NOT NULL,
		created_at DATETIME(3) NOT NULL,
		PRIMARY KEY (server_id, user_id),
		KEY idx_crew_server_invite_user (user_id)
	)` + crewOptions,
	`ALTER TABLE crew_channels ADD COLUMN IF NOT EXISTS server_id CHAR(36) NOT NULL DEFAULT ''`,
	`ALTER TABLE crew_channels ADD INDEX IF NOT EXISTS idx_crew_channel_server (server_id)`,
	// How good voice, camera and screen may get, see models.CrewMedia
	`ALTER TABLE crew_servers ADD COLUMN IF NOT EXISTS max_voice INT NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS max_camera INT NOT NULL DEFAULT 0,
		ADD COLUMN IF NOT EXISTS max_screen INT NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS max_frames INT NOT NULL DEFAULT 0`,
	`ALTER TABLE crew_channels ADD COLUMN IF NOT EXISTS max_voice INT NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS max_camera INT NOT NULL DEFAULT 0,
		ADD COLUMN IF NOT EXISTS max_screen INT NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS max_frames INT NOT NULL DEFAULT 0`,
}

func (r *CrewRepository) ensureServerSchema() error {
	for _, ddl := range crewServersDDL {
		if _, err := r.db.Exec(ddl); err != nil {
			return fmt.Errorf("failed to ensure crew server schema: %w", err)
		}
	}
	return r.moveIntoServers()
}

// moveIntoServers gives channels from before there were servers a home: those
// of one owner come together in a server that belongs to them. Nobody loses a
// channel, and nobody gets to see a private one.
func (r *CrewRepository) moveIntoServers() error {
	var owners []struct {
		ID   string `db:"id"`
		Name string `db:"name"`
	}
	if err := r.db.Select(&owners, `SELECT DISTINCT c.owner_id AS id, COALESCE(u.username, '') AS name FROM crew_channels c LEFT JOIN users u ON u.id = c.owner_id
		WHERE c.server_id = '' AND c.kind <> 'direct'`); err != nil {
		return fmt.Errorf("crew homeless channels: %w", err)
	}
	for _, owner := range owners {
		if err := r.inServerTx("move into server", func(tx *sqlx.Tx) error {
			var id string
			err := tx.Get(&id, `SELECT s.id FROM crew_servers s JOIN crew_server_members m ON m.server_id = s.id
				WHERE m.user_id = ? AND m.role = 'owner' ORDER BY s.created_at, s.id LIMIT 1`, owner.ID)
			if errors.Is(err, sql.ErrNoRows) {
				name := "Server"
				if owner.Name != "" {
					name += " von " + owner.Name
				}
				id, err = insertServer(tx, owner.ID, name)
			}
			if err != nil {
				return err
			}
			for _, query := range []string{
				`INSERT INTO crew_server_members (server_id, user_id, joined_at) SELECT ?, m.user_id, MIN(m.joined_at) FROM crew_members m JOIN crew_channels c ON c.id = m.channel_id
					WHERE c.owner_id = ? AND c.server_id = '' AND c.kind <> 'direct' GROUP BY m.user_id ON DUPLICATE KEY UPDATE server_id = VALUES(server_id)`,
				// Links into a single channel end with this
				`UPDATE crew_channels SET server_id = ?, invite_code = NULL, invite_expires_at = NULL WHERE owner_id = ? AND server_id = '' AND kind <> 'direct'`,
			} {
				if _, err := tx.Exec(query, id, owner.ID); err != nil {
					return err
				}
			}
			// In open channels they have not chosen, only mentions make a sound
			_, err = tx.Exec(crewIntoOpen+`'mentions', ? FROM crew_channels c JOIN crew_server_members s ON s.server_id = c.server_id
				WHERE c.server_id = ? AND c.is_public = TRUE`+crewAlreadyIn, time.Now(), id)
			return err
		}); err != nil {
			return err
		}
	}
	return nil
}

// What was there before counts as read, otherwise joining shows hundreds of unread messages.
const crewIntoOpen = `INSERT INTO crew_members (channel_id, user_id, visible_from, last_read_id, notify, joined_at)
	SELECT c.id, s.user_id, c.public_from, c.last_message_id, `

const crewAlreadyIn = ` ON DUPLICATE KEY UPDATE channel_id = VALUES(channel_id)`

// fillOpen puts everybody of the server into an open channel.
func fillOpen(tx *sqlx.Tx, channelID string) error {
	_, err := tx.Exec(crewIntoOpen+`s.notify, ? FROM crew_channels c JOIN crew_server_members s ON s.server_id = c.server_id
		WHERE c.id = ? AND c.is_public = TRUE`+crewAlreadyIn, time.Now(), channelID)
	return err
}

func insertServer(tx *sqlx.Tx, ownerID, name string) (string, error) {
	id, now := uuid.New().String(), time.Now()
	if _, err := tx.Exec(`INSERT INTO crew_servers (id, name, created_at) VALUES (?, ?, ?)`, id, name, now); err != nil {
		return "", err
	}
	_, err := tx.Exec(`INSERT INTO crew_server_members (server_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)`, id, ownerID, models.CrewRoleOwner, now)
	return id, err
}

func lockServer(tx *sqlx.Tx, serverID string) error {
	var id string
	err := tx.Get(&id, `SELECT id FROM crew_servers WHERE id = ? FOR UPDATE`, serverID)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrCrewNotFound
	}
	return err
}

// roleIn is empty for somebody who is not in the server.
func roleIn(db sqlx.Queryer, serverID, userID string) (string, error) {
	var role string
	err := sqlx.Get(db, &role, `SELECT role FROM crew_server_members WHERE server_id = ? AND user_id = ?`, serverID, userID)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return role, err
}

// lockServerAs answers outsiders as if there were no such server.
func lockServerAs(tx *sqlx.Tx, serverID, userID string, may func(role string) bool) (string, error) {
	if err := lockServer(tx, serverID); err != nil {
		return "", err
	}
	role, err := roleIn(tx, serverID, userID)
	switch {
	case err != nil:
		return "", err
	case role == "":
		return "", ErrCrewNotFound
	case !may(role):
		return role, ErrCrewForbidden
	}
	return role, nil
}

func ownsServer(role string) bool { return role == models.CrewRoleOwner }
func anyRole(string) bool         { return true }

// ServersFor lists the servers of an account in the order it has joined them.
func (r *CrewRepository) ServersFor(userID string) ([]models.CrewServer, error) {
	servers := []models.CrewServer{}
	err := r.db.Select(&servers, `SELECT s.id, s.name, s.created_at, s.strict, me.role, me.notify, `+crewServerMedia+`,
			COALESCE((SELECT u.username`+crewServerAIFrom+` JOIN users u ON u.id = a.owner_id WHERE a.server_id = s.id), '') AS ai_owner,
			COALESCE((SELECT a.preset`+crewServerAIFrom+` WHERE a.server_id = s.id), '') AS ai_preset,
			COALESCE((SELECT a.guests`+crewServerAIFrom+` WHERE a.server_id = s.id), FALSE) AS ai_guests,
			(SELECT COUNT(*) FROM crew_server_members x WHERE x.server_id = s.id) AS member_count
		FROM crew_server_members me JOIN crew_servers s ON s.id = me.server_id WHERE me.user_id = ? ORDER BY me.joined_at, s.id`, userID)
	if err != nil {
		return nil, fmt.Errorf("crew servers: %w", err)
	}
	return servers, nil
}

func (r *CrewRepository) CreateServer(ownerID, name string, max int) (id, channelID string, err error) {
	err = r.inServerTx("create server", func(tx *sqlx.Tx) error {
		var owned int
		if err := tx.Get(&owned, `SELECT COUNT(*) FROM crew_server_members WHERE user_id = ? AND role = 'owner'`, ownerID); err != nil {
			return err
		}
		if owned >= max {
			return ErrCrewTooManyServers
		}
		if id, err = insertServer(tx, ownerID, name); err != nil {
			return err
		}
		var language string
		if err := tx.Get(&language, `SELECT COALESCE(MAX(language), '') FROM users WHERE id = ?`, ownerID); err != nil {
			return err
		}
		channelID, err = insertChannel(tx, id, ownerID, models.CrewKindText, i18n.In(language)(models.CrewFirstChannel), "", true)
		return err
	})
	return id, channelID, err
}

func (r *CrewRepository) RenameServer(serverID, ownerID, name string) error {
	return r.inServerTx("rename server", func(tx *sqlx.Tx) error {
		if _, err := lockServerAs(tx, serverID, ownerID, ownsServer); err != nil {
			return err
		}
		_, err := tx.Exec(`UPDATE crew_servers SET name = ? WHERE id = ?`, name, serverID)
		return err
	})
}

// removeServer deletes a server with all of its channels, and names them.
func removeServer(tx *sqlx.Tx, serverID string) ([]string, error) {
	if err := forgetServerAI(tx, serverID); err != nil {
		return nil, err
	}
	channels := []string{}
	if err := tx.Select(&channels, `SELECT id FROM crew_channels WHERE server_id = ? ORDER BY id FOR UPDATE`, serverID); err != nil {
		return nil, err
	}
	for _, id := range channels {
		if err := removeChannel(tx, id); err != nil {
			return nil, err
		}
	}
	for _, query := range []string{
		`DELETE FROM crew_agents WHERE server_id = ?`,
		`DELETE FROM crew_server_models WHERE server_id = ?`,
		`DELETE FROM crew_skills WHERE channel_id = ?`,
		`DELETE FROM crew_server_invites WHERE server_id = ?`,
		`DELETE FROM crew_server_members WHERE server_id = ?`,
		`DELETE FROM crew_servers WHERE id = ?`,
	} {
		if _, err := tx.Exec(query, serverID); err != nil {
			return nil, err
		}
	}
	return channels, nil
}

// DeleteServer names the channels that went with it.
func (r *CrewRepository) DeleteServer(serverID, ownerID string) (channels []string, err error) {
	err = r.inServerTx("delete server", func(tx *sqlx.Tx) error {
		if _, err := lockServerAs(tx, serverID, ownerID, ownsServer); err != nil {
			return err
		}
		channels, err = removeServer(tx, serverID)
		return err
	})
	return channels, err
}

// ServerRole is empty for somebody who is not in the server.
func (r *CrewRepository) ServerRole(serverID, userID string) (string, error) {
	role, err := roleIn(r.db, serverID, userID)
	if err != nil {
		return "", fmt.Errorf("crew server role: %w", err)
	}
	return role, nil
}

const crewRoleOrder = `FIELD(%s.role, 'owner', 'mod', 'member')`

func (r *CrewRepository) ServerMembers(serverID string) ([]models.CrewServerMember, error) {
	members := []models.CrewServerMember{}
	if err := r.db.Select(&members, `SELECT m.user_id, u.username, m.role FROM crew_server_members m JOIN users u ON u.id = m.user_id
		WHERE m.server_id = ? ORDER BY `+fmt.Sprintf(crewRoleOrder, "m")+`, u.username`, serverID); err != nil {
		return nil, fmt.Errorf("crew server members: %w", err)
	}
	return members, nil
}

func (r *CrewRepository) ServerMemberIDs(serverID string) ([]string, error) {
	ids := []string{}
	if err := r.db.Select(&ids, `SELECT user_id FROM crew_server_members WHERE server_id = ?`, serverID); err != nil {
		return nil, fmt.Errorf("crew server member ids: %w", err)
	}
	return ids, nil
}

// ServerName of the server a channel belongs to, empty for a direct one.
func (r *CrewRepository) ServerName(channelID string) (string, error) {
	var name string
	err := r.db.Get(&name, `SELECT s.name FROM crew_servers s JOIN crew_channels c ON c.server_id = s.id WHERE c.id = ?`, channelID)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return "", fmt.Errorf("crew server name: %w", err)
	}
	return name, nil
}

// welcome is the channel that tells who comes and goes: the oldest open one.
func welcome(tx *sqlx.Tx, serverID string) (channel models.CrewChannel, found bool, err error) {
	var id string
	err = tx.Get(&id, `SELECT id FROM crew_channels WHERE server_id = ? AND is_public = TRUE ORDER BY kind = 'text' DESC, created_at, id LIMIT 1`, serverID)
	if errors.Is(err, sql.ErrNoRows) {
		return channel, false, nil
	}
	if err == nil {
		channel, err = lockChannel(tx, id)
	}
	return channel, err == nil, err
}

// sayInWelcome writes the line and names the channel it stands in.
func sayInWelcome(tx *sqlx.Tx, serverID, userID, what string) (string, error) {
	channel, found, err := welcome(tx, serverID)
	if err != nil || !found {
		return "", err
	}
	return channel.ID, addSystem(tx, &channel, userID, what)
}

// CrewArrival is what follows from somebody joining a server.
type CrewArrival struct {
	ServerID string
	// ChannelID is where they are named, and where they begin
	ChannelID string
	// Fresh is false if they were in already
	Fresh bool
}

// joinServer runs under the lock of the server.
func joinServer(tx *sqlx.Tx, serverID, userID string) (CrewArrival, error) {
	arrival := CrewArrival{ServerID: serverID}
	if _, err := tx.Exec(`DELETE FROM crew_server_invites WHERE server_id = ? AND user_id = ?`, serverID, userID); err != nil {
		return arrival, err
	}
	var state struct {
		Members int  `db:"members"`
		Already bool `db:"already"`
	}
	if err := tx.Get(&state, `SELECT COUNT(*) AS members, COALESCE(SUM(user_id = ?), 0) > 0 AS already FROM crew_server_members WHERE server_id = ?`, userID, serverID); err != nil {
		return arrival, err
	}
	if state.Already {
		channel, _, err := welcome(tx, serverID)
		arrival.ChannelID = channel.ID
		return arrival, err
	}
	if state.Members >= models.CrewMaxMembers {
		return arrival, ErrCrewFull
	}
	now, notify := time.Now(), models.CrewNotifyAll
	if state.Members >= models.CrewLargeServer {
		// Otherwise the phone would ring all day after joining
		notify = models.CrewNotifyMentions
	}
	if _, err := tx.Exec(`INSERT INTO crew_server_members (server_id, user_id, notify, joined_at) VALUES (?, ?, ?, ?)`, serverID, userID, notify, now); err != nil {
		return arrival, err
	}
	if _, err := tx.Exec(crewIntoOpen+`s.notify, ? FROM crew_channels c JOIN crew_server_members s ON s.server_id = c.server_id
		WHERE c.server_id = ? AND c.is_public = TRUE AND s.user_id = ?`+crewAlreadyIn, now, serverID, userID); err != nil {
		return arrival, err
	}
	var err error
	arrival.Fresh = true
	arrival.ChannelID, err = sayInWelcome(tx, serverID, userID, models.CrewSystemJoined)
	return arrival, err
}

// CrewParting is what follows from somebody leaving a server.
type CrewParting struct {
	// Lost are the channels they are no longer in, Removed those that are gone altogether
	Lost    []string
	Removed []string
	// ChannelID is where the line about it stands
	ChannelID string
}

// partFromServer runs under the lock of the server. If the owner goes, the
// moderator who has been there longest takes over, otherwise the member. The
// last one takes the server along.
func partFromServer(tx *sqlx.Tx, serverID, userID, role, what string) (CrewParting, error) {
	parting := CrewParting{Lost: []string{}, Removed: []string{}}
	if err := tx.Select(&parting.Lost, `SELECT m.channel_id FROM crew_members m JOIN crew_channels c ON c.id = m.channel_id
		WHERE c.server_id = ? AND m.user_id = ? ORDER BY m.channel_id`, serverID, userID); err != nil {
		return parting, err
	}
	if _, err := tx.Exec(`DELETE FROM crew_server_members WHERE server_id = ? AND user_id = ?`, serverID, userID); err != nil {
		return parting, err
	}
	if role == models.CrewRoleOwner {
		if err := forgetServerAI(tx, serverID); err != nil {
			return parting, err
		}
	}
	owner, err := serverOwner(tx, serverID, role == models.CrewRoleOwner)
	if err != nil {
		return parting, err
	}
	if owner == "" {
		parting.Removed, err = removeServer(tx, serverID)
		return parting, err
	}
	for _, id := range parting.Lost {
		channel, err := lockChannel(tx, id)
		if err != nil {
			return parting, err
		}
		removed, err := partFromChannel(tx, &channel, userID, owner, what)
		if err != nil {
			return parting, err
		}
		if removed {
			parting.Removed = append(parting.Removed, id)
		}
	}
	parting.ChannelID, err = sayInWelcome(tx, serverID, userID, what)
	return parting, err
}

// serverOwner names the owner, or with heir makes the next one. Empty if nobody is left.
func serverOwner(tx *sqlx.Tx, serverID string, heir bool) (string, error) {
	var id string
	order := fmt.Sprintf(crewRoleOrder, "m") + `, m.joined_at, m.user_id`
	err := tx.Get(&id, `SELECT m.user_id FROM crew_server_members m JOIN users u ON u.id = m.user_id WHERE m.server_id = ? ORDER BY `+order+` LIMIT 1`, serverID)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	if err == nil && heir {
		_, err = tx.Exec(`UPDATE crew_server_members SET role = ? WHERE server_id = ? AND user_id = ?`, models.CrewRoleOwner, serverID, id)
	}
	return id, err
}

// partFromChannel takes somebody who leaves the server out of one of its
// channels. In a private one the others are told, and one of them takes over.
func partFromChannel(tx *sqlx.Tx, channel *models.CrewChannel, userID, serverOwner, what string) (removed bool, err error) {
	if !channel.IsPublic {
		return leaveChannel(tx, channel, userID, what)
	}
	if err := eraseMember(tx, channel.ID, userID); err != nil {
		return false, err
	}
	if err := takeAgentsAlong(tx, channel, userID); err != nil {
		return false, err
	}
	return false, passOpenChannels(tx, `id = ?`, channel.ID, userID, serverOwner)
}

// passOpenChannels: an open channel belongs to the server. Whoever has made it
// and no longer leads there hands it to the owner.
func passOpenChannels(tx *sqlx.Tx, where, id, from, to string) error {
	_, err := tx.Exec(`UPDATE crew_channels SET owner_id = ? WHERE `+where+` AND owner_id = ? AND is_public = TRUE`, to, id, from)
	return err
}

func (r *CrewRepository) LeaveServer(serverID, userID string) (parting CrewParting, err error) {
	err = r.inServerTx("leave server", func(tx *sqlx.Tx) error {
		role, err := lockServerAs(tx, serverID, userID, anyRole)
		if err != nil {
			return err
		}
		parting, err = partFromServer(tx, serverID, userID, role, models.CrewSystemLeft)
		return err
	})
	return parting, err
}

// RemoveFromServer also ends the link: otherwise it would lead right back in.
func (r *CrewRepository) RemoveFromServer(serverID, actorID, userID string) (parting CrewParting, err error) {
	err = r.inServerTx("remove from server", func(tx *sqlx.Tx) error {
		actor, err := lockServerAs(tx, serverID, actorID, models.CrewLeads)
		if err != nil {
			return err
		}
		role, err := roleIn(tx, serverID, userID)
		if err != nil {
			return err
		}
		if role == "" {
			return ErrCrewNotFound
		}
		if !models.CrewMayRemove(actor, role) {
			return ErrCrewForbidden
		}
		if _, err := tx.Exec(`UPDATE crew_servers SET invite_code = NULL, invite_expires_at = NULL WHERE id = ?`, serverID); err != nil {
			return err
		}
		parting, err = partFromServer(tx, serverID, userID, role, models.CrewSystemRemoved)
		return err
	})
	return parting, err
}

// SetRole is for the owner. Making somebody else the owner leaves the one before as a moderator.
func (r *CrewRepository) SetRole(serverID, ownerID, userID, role string) error {
	return r.inServerTx("set role", func(tx *sqlx.Tx) error {
		if _, err := lockServerAs(tx, serverID, ownerID, ownsServer); err != nil {
			return err
		}
		if userID == ownerID {
			return ErrCrewSelf
		}
		known, err := roleIn(tx, serverID, userID)
		if err != nil {
			return err
		}
		if known == "" {
			return ErrCrewNotFound
		}
		set := func(userID, role string) error {
			_, err := tx.Exec(`UPDATE crew_server_members SET role = ? WHERE server_id = ? AND user_id = ?`, role, serverID, userID)
			return err
		}
		if err := set(userID, role); err != nil {
			return err
		}
		switch role {
		case models.CrewRoleOwner:
			if err := forgetServerAI(tx, serverID); err != nil {
				return err
			}
			return set(ownerID, models.CrewRoleMod)
		case models.CrewRoleMember:
			return passOpenChannels(tx, `server_id = ?`, serverID, userID, ownerID)
		}
		return nil
	})
}

// SetServerNotify holds for every channel of the server, also for those that come later.
func (r *CrewRepository) SetServerNotify(serverID, userID, level string) error {
	return r.inServerTx("set server notify", func(tx *sqlx.Tx) error {
		if _, err := tx.Exec(`UPDATE crew_server_members SET notify = ? WHERE server_id = ? AND user_id = ?`, level, serverID, userID); err != nil {
			return err
		}
		_, err := tx.Exec(`UPDATE crew_members m JOIN crew_channels c ON c.id = m.channel_id SET m.notify = ? WHERE c.server_id = ? AND m.user_id = ?`, level, serverID, userID)
		return err
	})
}

// ---- Invitations

func newInviteCode() (string, error) {
	raw := make([]byte, 15)
	if _, err := rand.Read(raw); err != nil {
		return "", err
	}
	return strings.ToLower(base32.StdEncoding.EncodeToString(raw)), nil
}

// CreateInvite makes a new link for a week. The one before stops working.
func (r *CrewRepository) CreateInvite(serverID, userID string) (link models.CrewInviteLink, err error) {
	err = r.inServerTx("create invite", func(tx *sqlx.Tx) error {
		if _, err := lockServerAs(tx, serverID, userID, models.CrewLeads); err != nil {
			return err
		}
		if link.Code, err = newInviteCode(); err != nil {
			return err
		}
		link.ExpiresAt.Valid, link.ExpiresAt.Time = true, time.Now().Add(models.CrewInviteHours*time.Hour)
		_, err := tx.Exec(`UPDATE crew_servers SET invite_code = ?, invite_expires_at = ?, invite_by = ? WHERE id = ?`, link.Code, link.ExpiresAt, userID, serverID)
		return err
	})
	return link, err
}

func (r *CrewRepository) RevokeInvite(serverID, userID string) error {
	return r.inServerTx("revoke invite", func(tx *sqlx.Tx) error {
		if _, err := lockServerAs(tx, serverID, userID, models.CrewLeads); err != nil {
			return err
		}
		_, err := tx.Exec(`UPDATE crew_servers SET invite_code = NULL, invite_expires_at = NULL WHERE id = ?`, serverID)
		return err
	})
}

// InviteLink is the link that works right now, empty without one.
func (r *CrewRepository) InviteLink(serverID string, now time.Time) (models.CrewInviteLink, error) {
	var link models.CrewInviteLink
	err := r.db.Get(&link, `SELECT invite_code AS code, invite_expires_at AS expires_at FROM crew_servers WHERE id = ? AND invite_code IS NOT NULL AND invite_expires_at > ?`, serverID, now)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return link, fmt.Errorf("crew invite link: %w", err)
	}
	return link, nil
}

const crewInviteCount = `(SELECT COUNT(*) FROM crew_server_members x WHERE x.server_id = s.id) AS member_count`

// InviteInfo says where a link leads. ErrCrewNotFound for a wrong and for an expired one alike.
func (r *CrewRepository) InviteInfo(code, userID string) (models.CrewInviteInfo, error) {
	var info models.CrewInviteInfo
	err := r.db.Get(&info, `SELECT s.id AS server_id, s.name, COALESCE(u.username, '') AS by_name, `+crewInviteCount+`,
			EXISTS (SELECT 1 FROM crew_server_members m WHERE m.server_id = s.id AND m.user_id = ?) AS member
		FROM crew_servers s LEFT JOIN users u ON u.id = s.invite_by WHERE s.invite_code = ? AND s.invite_expires_at > ?`, userID, code, time.Now())
	if errors.Is(err, sql.ErrNoRows) {
		return info, ErrCrewNotFound
	}
	if err != nil {
		return info, fmt.Errorf("crew invite info: %w", err)
	}
	return info, nil
}

func (r *CrewRepository) JoinByInvite(code, userID string) (arrival CrewArrival, err error) {
	info, err := r.InviteInfo(code, userID)
	if err != nil {
		return arrival, err
	}
	err = r.inServerTx("join by invite", func(tx *sqlx.Tx) error {
		if err := lockServer(tx, info.ServerID); err != nil {
			return err
		}
		// Somebody may have ended the link a moment ago
		var valid int
		if err := tx.Get(&valid, `SELECT COUNT(*) FROM crew_servers WHERE id = ? AND invite_code = ?`, info.ServerID, code); err != nil {
			return err
		}
		if valid == 0 {
			return ErrCrewNotFound
		}
		arrival, err = joinServer(tx, info.ServerID, userID)
		return err
	})
	return arrival, err
}

// Invite asks somebody by name. userID is empty if there is nobody the inviter
// may learn about, the invitation then goes to nobody and looks like any other.
// fresh is false if that name has been asked already, member if they are in.
func (r *CrewRepository) Invite(serverID, byID, userID, name string) (fresh, member bool, err error) {
	err = r.inServerTx("invite", func(tx *sqlx.Tx) error {
		if _, err := lockServerAs(tx, serverID, byID, models.CrewLeads); err != nil {
			return err
		}
		if userID != "" {
			role, err := roleIn(tx, serverID, userID)
			if member = role != ""; err != nil || member {
				return err
			}
		}
		if _, err := tx.Exec(`DELETE FROM crew_server_invites WHERE server_id = ? AND created_at < ?`, serverID, time.Now().Add(-crewRequestKeepsWaiting)); err != nil {
			return err
		}
		var state struct {
			Open  int  `db:"open"`
			Asked bool `db:"asked"`
		}
		if err := tx.Get(&state, `SELECT COUNT(*) AS open, COALESCE(SUM(user_id = ? OR name = ?), 0) > 0 AS asked FROM crew_server_invites WHERE server_id = ?`, userID, name, serverID); err != nil {
			return err
		}
		if state.Asked {
			return nil
		}
		if state.Open >= models.CrewMaxInvitations {
			return ErrCrewFull
		}
		if userID == "" {
			userID = uuid.New().String()
		}
		fresh = true
		_, err := tx.Exec(`INSERT INTO crew_server_invites (server_id, user_id, by_id, name, created_at) VALUES (?, ?, ?, ?, ?)`, serverID, userID, byID, name, time.Now())
		return err
	})
	return fresh, member, err
}

// crewToNobody keeps an invitation on the list of the server while it no longer
// reaches anybody.
const crewToNobody = `SET i.name = IF(i.name = '', COALESCE((SELECT u.username FROM users u WHERE u.id = i.user_id), ''), i.name), i.user_id = UUID()`

// crewInviteToken stands for the invited account. Its real id would tell whether
// there is one. Nothing in it changes when somebody declines, see crewToNobody.
const crewInviteToken = `LEFT(SHA2(CONCAT(i.server_id, i.by_id, i.created_at), 256), 36)`

// Uninvite takes an invitation back and names who had it.
func (r *CrewRepository) Uninvite(serverID, byID, token string) (userID string, err error) {
	err = r.inServerTx("uninvite", func(tx *sqlx.Tx) error {
		if _, err := lockServerAs(tx, serverID, byID, models.CrewLeads); err != nil {
			return err
		}
		err := tx.Get(&userID, `SELECT i.user_id FROM crew_server_invites i WHERE i.server_id = ? AND `+crewInviteToken+` = ?`, serverID, token)
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		if err == nil {
			_, err = tx.Exec(`DELETE FROM crew_server_invites WHERE server_id = ? AND user_id = ?`, serverID, userID)
		}
		return err
	})
	return userID, err
}

// Invited lists who has not answered yet, under the names as they were typed.
// Whoever has declined stays on it.
func (r *CrewRepository) Invited(serverID string) ([]models.CrewPerson, error) {
	people := []models.CrewPerson{}
	if err := r.db.Select(&people, `SELECT `+crewInviteToken+` AS user_id, IF(i.name = '', COALESCE(u.username, ''), i.name) AS username FROM crew_server_invites i LEFT JOIN users u ON u.id = i.user_id
		WHERE i.server_id = ? AND i.created_at > ? ORDER BY username`, serverID, time.Now().Add(-crewRequestKeepsWaiting)); err != nil {
		return nil, fmt.Errorf("crew invited: %w", err)
	}
	return people, nil
}

// Invitations lists the servers that wait for an answer of the account.
func (r *CrewRepository) Invitations(userID string) ([]models.CrewInvitation, error) {
	list := []models.CrewInvitation{}
	if err := r.db.Select(&list, `SELECT s.id AS server_id, s.name, COALESCE(u.username, '') AS by_name, `+crewInviteCount+`
		FROM crew_server_invites i JOIN crew_servers s ON s.id = i.server_id LEFT JOIN users u ON u.id = i.by_id WHERE i.user_id = ? AND i.created_at > ? ORDER BY i.created_at`, userID, time.Now().Add(-crewRequestKeepsWaiting)); err != nil {
		return nil, fmt.Errorf("crew invitations: %w", err)
	}
	return list, nil
}

// AnswerInvitation is the only way in for somebody who was asked by name.
func (r *CrewRepository) AnswerInvitation(serverID, userID string, accept bool) (arrival CrewArrival, err error) {
	err = r.inServerTx("answer invitation", func(tx *sqlx.Tx) error {
		if err := lockServer(tx, serverID); err != nil {
			return err
		}
		// Declined it goes on waiting for nobody: the other side does not learn of it
		query := `UPDATE crew_server_invites i ` + crewToNobody + ` WHERE i.server_id = ? AND i.user_id = ?`
		if accept {
			query = `DELETE FROM crew_server_invites WHERE server_id = ? AND user_id = ?`
		}
		result, err := tx.Exec(query, serverID, userID)
		if err != nil {
			return err
		}
		if n, err := result.RowsAffected(); err != nil || n == 0 {
			return errors.Join(ErrCrewNotFound, err)
		}
		if accept {
			arrival, err = joinServer(tx, serverID, userID)
		}
		return err
	})
	return arrival, err
}
