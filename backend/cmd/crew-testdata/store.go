package main

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jmoiron/sqlx"
	"golang.org/x/crypto/bcrypt"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
)

// insert writes many rows with few statements, the database is far away.
func insert(db *sqlx.DB, table, columns string, rows [][]any) error {
	if len(rows) == 0 {
		return nil
	}
	width := len(rows[0])
	one := "(" + strings.TrimSuffix(strings.Repeat("?,", width), ",") + ")"
	for part := range slices.Chunk(rows, 10000/width) {
		args := make([]any, 0, len(part)*width)
		for _, row := range part {
			args = append(args, row...)
		}
		query := `INSERT INTO ` + table + ` (` + columns + `) VALUES ` + strings.TrimSuffix(strings.Repeat(one+",", len(part)), ",")
		if _, err := db.Exec(query, args...); err != nil {
			return fmt.Errorf("%s: %w", table, err)
		}
	}
	return nil
}

func nullable[T comparable](value T) any {
	var none T
	if value == none {
		return nil
	}
	return value
}

// write puts the world into the database. The real account only becomes a
// member, its own row stays as it is.
func write(db *sqlx.DB, w *world, say func(string, ...any)) error {
	// Nobody knows this password. An admin can set one in the app to sign in as somebody.
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return err
	}
	password, err := bcrypt.GenerateFromPassword([]byte(hex.EncodeToString(secret)), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	may := models.SelfRegisterPermissions()
	modules := models.User{ModulePermissions: may, EnabledModules: may}

	rows := [][]any{}
	for _, p := range w.people {
		rows = append(rows, []any{p.id, p.name, string(password), false, false, "system", "best_match", false,
			modules.ModulePermissionsJSON(), modules.EnabledModulesJSON(), 0, p.since, p.since, p.seen})
	}
	if err := insert(db, "users", `id, username, password, is_admin, shares_default_list, theme_preference, weather_model, use_gps_default,
		module_permissions, enabled_modules, token_version, created_at, updated_at, last_activity`, rows); err != nil {
		return err
	}
	say("%d Konten", len(rows))

	servers, members, invites := [][]any{}, [][]any{}, [][]any{}
	for _, s := range w.servers {
		servers = append(servers, []any{s.id, s.name, s.created})
		for _, m := range s.members {
			members = append(members, []any{s.id, m.id, m.role, m.notify, m.since})
		}
		if s.invited {
			invites = append(invites, []any{s.id, w.me.id, s.members[0].id, w.me.name, w.now.Add(-20 * time.Hour)})
		}
	}
	for _, step := range []struct {
		table, columns string
		rows           [][]any
	}{
		{"crew_servers", "id, name, created_at", servers},
		{"crew_server_members", "server_id, user_id, role, notify, joined_at", members},
		{"crew_server_invites", "server_id, user_id, by_id, name, created_at", invites},
	} {
		if err := insert(db, step.table, step.columns, step.rows); err != nil {
			return err
		}
	}
	say("%d Server mit %d Mitgliedschaften", len(servers), len(members))

	var first int64
	if err := db.Get(&first, `SELECT GREATEST(COALESCE((SELECT AUTO_INCREMENT FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'crew_messages'), 1),
		COALESCE((SELECT MAX(id) + 1 FROM crew_messages), 1))`); err != nil {
		return fmt.Errorf("next message: %w", err)
	}
	placed := w.messagesInOrder(first)

	channels, readers := [][]any{}, [][]any{}
	for _, c := range w.channels {
		serverID, ownerID, pair := "", "", any(nil)
		if c.server != nil {
			serverID, ownerID = c.server.id, c.owner.id
		} else {
			pair = models.CrewPair(c.members[0].id, c.members[1].id)
		}
		lastID, lastAt := int64(0), any(nil)
		if n := len(c.messages); n > 0 {
			lastID = c.messages[n-1].id
		}
		// Lines of the system move nothing up in the list
		for _, m := range slices.Backward(c.messages) {
			if !m.system {
				lastAt = m.at
				break
			}
		}
		channels = append(channels, []any{c.id, serverID, c.kind, c.name, c.topic, c.open, ownerID, len(c.messages), lastID, lastAt, c.created, pair})
		for _, r := range c.members {
			read, closed := int64(0), int64(-1)
			if r.read > 0 {
				read = c.messages[r.read-1].id
			}
			if c.closedByMe && r.person == w.me {
				read, closed = lastID, lastID
			}
			readers = append(readers, []any{c.id, r.id, read, r.notify, r.since, closed})
		}
	}
	if err := insert(db, "crew_channels", "id, server_id, kind, name, topic, is_public, owner_id, rev, last_message_id, last_message_at, created_at, pair", channels); err != nil {
		return err
	}
	if err := insert(db, "crew_members", "channel_id, user_id, last_read_id, notify, joined_at, closed_at_id", readers); err != nil {
		return err
	}
	say("%d Kanäle und Unterhaltungen", len(channels))

	names := map[*channel][]models.CrewMember{}
	for _, c := range w.channels {
		for _, r := range c.members {
			names[c] = append(names[c], models.CrewMember{UserID: r.id, Username: r.name})
		}
	}
	messages, reactions, mentions := [][]any{}, [][]any{}, [][]any{}
	for _, m := range placed {
		kind, body, edited, deleted, answers := models.CrewAuthorUser, m.body, any(nil), any(nil), any(nil)
		if m.system {
			kind = models.CrewAuthorSystem
		}
		if m.answers != nil {
			answers = m.answers.id
		}
		soon := m.at.Add(45 * time.Second)
		if soon.After(w.now) {
			soon = w.now
		}
		if m.edited {
			edited = soon
		}
		if m.deleted {
			body, edited, deleted = "", nil, soon
		}
		messages = append(messages, []any{m.id, m.in.id, m.author.id, kind, uuid.New().String(), body, answers, m.rev, m.at, edited, deleted})
		if m.deleted || m.system {
			continue
		}
		for _, r := range m.reactions {
			reactions = append(reactions, []any{m.id, r.by.id, r.key, soon})
		}
		if strings.Contains(body, "@") {
			for _, id := range models.CrewMentioned(body, names[m.in]) {
				if id != m.author.id && !(id == w.me.id && m.author == w.blocked) {
					mentions = append(mentions, []any{id, m.in.id, m.id})
				}
			}
		}
	}
	for part := range slices.Chunk(messages, 20000) {
		if err := insert(db, "crew_messages", "id, channel_id, author_id, author_kind, client_id, body, reply_to, rev, created_at, edited_at, deleted_at", part); err != nil {
			return err
		}
		say("  … %d Nachrichten", len(part))
	}
	if err := insert(db, "crew_reactions", "message_id, user_id, reaction, created_at", reactions); err != nil {
		return err
	}
	if err := insert(db, "crew_mentions", "user_id, channel_id, message_id", mentions); err != nil {
		return err
	}
	say("%d Nachrichten, %d Reaktionen, %d Erwähnungen", len(messages), len(reactions), len(mentions))

	requests := [][]any{}
	for _, r := range w.requests {
		to := ""
		if r.to != nil {
			to = r.to.id
		}
		requests = append(requests, []any{r.id, r.from.id, to, r.name, r.body, r.at})
	}
	if err := insert(db, "crew_requests", "id, from_id, to_id, to_name, body, created_at", requests); err != nil {
		return err
	}
	return insert(db, "crew_blocks", "user_id, blocked_id, created_at", [][]any{{w.me.id, w.blocked.id, w.now.Add(-100 * time.Hour)}})
}

// marked lists the ids of a table that belong to the test data.
func marked(db *sqlx.DB, table, where string) ([]string, error) {
	ids := []string{}
	err := db.Select(&ids, `SELECT id FROM `+table+` WHERE id LIKE '`+mark+`-%'`+where)
	return ids, err
}

// remove takes out what write has put in, and what has gathered around it
// since: whatever anybody has written in one of its channels goes as well.
func remove(db *sqlx.DB, crew *repository.CrewRepository, say func(string, ...any)) error {
	servers, err := marked(db, "crew_servers", "")
	if err != nil {
		return err
	}
	for _, id := range servers {
		if err := crew.DropServer(id); err != nil {
			return err
		}
	}
	say("%d Server", len(servers))
	directs, err := marked(db, "crew_channels", "")
	if err != nil {
		return err
	}
	for _, id := range directs {
		if err := crew.DropChannel(id); err != nil {
			return err
		}
	}
	say("%d Unterhaltungen", len(directs))
	people, err := marked(db, "users", "")
	if err != nil {
		return err
	}
	accounts := repository.NewAccountRepository(db)
	for _, id := range people {
		if err := crew.DeleteUserData(id); err != nil {
			return err
		}
		// Only somebody who has signed in as one can have left anything outside of Crew
		var used bool
		if err := db.Get(&used, `SELECT last_activity IS NOT NULL FROM users WHERE id = ?`, id); err != nil {
			return err
		}
		if used {
			err = accounts.Erase(id)
		} else {
			_, err = db.Exec(`DELETE FROM users WHERE id = ?`, id)
		}
		if err != nil {
			return err
		}
	}
	say("%d Konten", len(people))
	_, err = db.Exec(`DELETE FROM crew_requests WHERE id LIKE '` + mark + `-%'`)
	return err
}
