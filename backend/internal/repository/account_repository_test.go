package repository

import (
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"fulmio/backend/internal/models"
)

var (
	createTable = regexp.MustCompile("(?s)CREATE TABLE IF NOT EXISTS\\s+`?(\\w+)`?\\s*\\((.*?)\\n\\s*\\)")
	textColumn  = regexp.MustCompile("(?mi)^\\s*`?(\\w+)`?\\s+(?:VAR)?CHAR\\((\\d+)\\)")
	alterTable  = regexp.MustCompile("ALTER TABLE (\\w+) ([^`\"]*)")
	addedColumn = regexp.MustCompile("(?i)ADD COLUMN (?:IF NOT EXISTS )?(\\w+)\\s+(?:VAR)?CHAR\\((\\d+)\\)")
	addedByCall = regexp.MustCompile("addColumnIfNotExists\\(\"(\\w+)\", \"(\\w+)\", \"(?:VAR)?CHAR\\((\\d+)\\)")
	namesPerson = regexp.MustCompile(`(^|_)(user|owner|author|uploader|blocked|reporter|target|caller)_id$|_by$|^(by|from|to)_id$|^(payer|pair|key_ok_for)$`)
)

// personColumns reads every column that can hold the ID of an account out of the
// statements that create the tables.
func personColumns(t *testing.T) map[string]bool {
	t.Helper()
	files, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatal(err)
	}
	found := map[string]bool{}
	note := func(table, column, length string) {
		if n, _ := strconv.Atoi(length); n >= 36 && namesPerson.MatchString(column) {
			found[table+"."+column] = true
		}
	}
	for _, file := range files {
		if strings.HasSuffix(file, "_test.go") {
			continue
		}
		source, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		for _, table := range createTable.FindAllStringSubmatch(string(source), -1) {
			for _, column := range textColumn.FindAllStringSubmatch(table[2], -1) {
				note(table[1], column[1], column[2])
			}
		}
		for _, change := range alterTable.FindAllStringSubmatch(string(source), -1) {
			for _, column := range addedColumn.FindAllStringSubmatch(change[2], -1) {
				note(change[1], column[1], column[2])
			}
		}
		for _, call := range addedByCall.FindAllStringSubmatch(string(source), -1) {
			note(call[1], call[2], call[3])
		}
	}
	return found
}

func TestAccountColumnsCoverSchema(t *testing.T) {
	found := personColumns(t)
	if len(found) < 40 {
		t.Fatalf("only %d columns found, the statements are no longer read right", len(found))
	}
	known := map[string]bool{}
	for _, c := range accountColumns {
		if known[c.table+"."+c.column] {
			t.Errorf("%s.%s is there twice", c.table, c.column)
		}
		known[c.table+"."+c.column] = true
	}
	for column := range found {
		if !known[column] {
			t.Errorf("%s holds an account, but accountColumns does not say what happens to it when the account is deleted", column)
		}
	}
	for column := range known {
		// The table of the favorites is not created by the code
		if !found[column] && column != "favorites.user_id" {
			t.Errorf("accountColumns names %s, which does not exist", column)
		}
	}
}

// Looks through the whole database for what is left of a deleted account.
func (f *crewFixture) traces(userID string) []string {
	f.Helper()
	columns := []struct {
		Table  string `db:"t"`
		Column string `db:"c"`
	}{}
	f.must(f.repo.db.Select(&columns, `SELECT c.TABLE_NAME AS t, c.COLUMN_NAME AS c FROM information_schema.COLUMNS c
		JOIN information_schema.TABLES x ON x.TABLE_SCHEMA = c.TABLE_SCHEMA AND x.TABLE_NAME = c.TABLE_NAME AND x.TABLE_TYPE = 'BASE TABLE'
		WHERE c.TABLE_SCHEMA = DATABASE() AND c.DATA_TYPE IN ('char', 'varchar', 'text', 'mediumtext', 'longtext') AND COALESCE(c.CHARACTER_MAXIMUM_LENGTH, 0) >= 36`))
	left := []string{}
	for _, c := range columns {
		var n int
		f.must(f.repo.db.Get(&n, "SELECT COUNT(*) FROM `"+c.Table+"` WHERE `"+c.Column+"` LIKE ?", "%"+userID+"%"))
		if n > 0 {
			left = append(left, c.Table+"."+c.Column)
		}
	}
	slices.Sort(left)
	return left
}

// fillRow puts a row for somebody into any table, with made-up values for what it needs.
func (f *crewFixture) fillRow(table, column, userID string) {
	f.Helper()
	columns := []struct {
		Name string `db:"n"`
		Type string `db:"t"`
		Size int    `db:"s"`
	}{}
	f.must(f.repo.db.Select(&columns, `SELECT COLUMN_NAME AS n, DATA_TYPE AS t, COALESCE(CHARACTER_MAXIMUM_LENGTH, 0) AS s FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?
		AND (COLUMN_NAME = ? OR (IS_NULLABLE = 'NO' AND COLUMN_DEFAULT IS NULL AND EXTRA NOT LIKE '%auto_increment%'))`, table, column))
	names, marks, values := []string{}, []string{}, []any{}
	for _, c := range columns {
		var value any = 1
		switch {
		case c.Name == column:
			value = userID
		case strings.Contains(c.Type, "char") || strings.Contains(c.Type, "text"):
			id := uuid.New().String()
			value = id[:min(c.Size, len(id))]
		case strings.Contains(c.Type, "date") || c.Type == "timestamp":
			value = time.Now()
		}
		names, marks, values = append(names, "`"+c.Name+"`"), append(marks, "?"), append(values, value)
	}
	if _, err := f.repo.db.Exec(`INSERT INTO `+table+` (`+strings.Join(names, ", ")+`) VALUES (`+strings.Join(marks, ", ")+`)`, values...); err != nil {
		f.Fatalf("fill %s: %v", table, err)
	}
}

func TestCrewAccountErase(t *testing.T) {
	f := crewTest(t, "anna", "ben", "carla")
	anna, ben, carla := f.users["anna"], f.users["ben"], f.users["carla"]
	conn := f.repo.db
	accounts, finance, lists := NewAccountRepository(conn), NewFinancePlanRepository(conn), NewShoppingListRepository(conn)
	for _, repo := range []interface{ EnsureSchema() error }{finance, lists, NewPushRepository(conn), NewConsumptionRepository(conn), NewCoursesRepository(conn),
		NewForexRepository(conn), NewAnalyticsRepository(conn), NewConsensusWeightsRepository(conn), NewInviteRepository(conn),
		NewFavoriteRepository(conn)} {
		f.must(repo.EnsureSchema())
	}
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := conn.Exec(query, args...); err != nil {
			t.Fatalf("%s: %v", query, err)
		}
	}
	exec(`CREATE TABLE IF NOT EXISTS favorites (id CHAR(36) PRIMARY KEY, user_id CHAR(36), name VARCHAR(100)) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
	// Left over from a module that is gone
	exec(`CREATE TABLE IF NOT EXISTS retired_journal (id CHAR(36) PRIMARY KEY, user_id CHAR(36), body TEXT) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
	t.Cleanup(func() { conn.Exec(`DROP TABLE retired_journal`) })
	exec(`INSERT INTO retired_journal VALUES (?, ?, 'geheim'), (?, ?, 'bleibt')`, uuid.New(), anna, uuid.New(), ben)

	// One row in every table the account can have one in
	for _, c := range accountColumns {
		if strings.HasPrefix(c.table, "crew_") || strings.HasPrefix(c.table, "shopping_") || strings.HasPrefix(c.table, "finance_plan") || c.action != eraseRow {
			continue
		}
		f.fillRow(c.table, c.column, anna)
		f.fillRow(c.table, c.column, ben)
	}

	// Shopping: a shared list, one only for anna and the one without a name
	annaUser, benUser := &models.User{ID: anna}, &models.User{ID: ben}
	shared, err := lists.CreateList(annaUser, &models.CreateShoppingListRequest{Name: "WG"})
	f.must(err)
	alone, err := lists.CreateList(annaUser, &models.CreateShoppingListRequest{Name: "Geschenke"})
	f.must(err)
	code, err := lists.GenerateShareCode(annaUser, shared.ID)
	f.must(err)
	_, err = lists.JoinListByCode(benUser, code.ShareCode)
	f.must(err)
	for _, list := range []string{shared.ID, alone.ID} {
		item, err := lists.CreateItemForList(annaUser, list, &models.CreateShoppingListItemRequest{Name: "Milch"})
		f.must(err)
		_, err = lists.SetPurchasedForUser(annaUser, item.ID, true, 0)
		f.must(err)
		_, err = lists.StartTrip(annaUser, list)
		f.must(err)
		_, err = lists.SaveTemplate(annaUser, uuid.New().String(), &models.SaveShoppingTemplateRequest{ListID: list, Name: "Pizza", Items: []models.ShoppingTemplateItem{{Name: "Mehl"}}})
		f.must(err)
	}
	_, err = lists.CreateItemForUser(annaUser, &models.CreateShoppingListItemRequest{Name: "Brot"})
	f.must(err)

	// Crew: a server of anna's with everybody on it, and a conversation between two
	channel := f.channel("anna", true)
	home := f.homes["anna"]
	f.role(home, "ben", models.CrewRoleMod) // moderators come first
	sent, files := f.post(channel, "anna", "Das ist von mir", 0, "", "Plan.pdf")
	mine, theirs := sent.Message.ID, f.send(channel, "ben", "Und das von ben").Message.ID
	unsent := models.CrewImage{ID: uuid.New().String(), ChannelID: channel, UploaderID: anna, StorageKey: "crew/" + uuid.New().String(), Mime: "image/jpeg", Width: 1, Height: 1, Size: 9, CreatedAt: time.Now()}
	f.must(f.repo.AddImage(unsent))
	_, err = f.repo.React(theirs, anna, "heart", true)
	f.must(err)
	_, err = f.repo.React(mine, ben, "thumb", true)
	f.must(err)
	direct, err := f.repo.OpenDirect(anna, ben)
	f.must(err)
	f.send(direct, "anna", "Nur für dich")
	f.send(direct, "ben", "Danke")
	_, err = f.repo.Block(carla, anna)
	f.must(err)
	before := f.view(channel, "ben").Rev
	// From a channel that has been deleted without its messages
	exec(`INSERT INTO crew_messages (channel_id, author_id, client_id, body, rev, created_at) VALUES (?, ?, ?, 'Übrig', 1, NOW())`, uuid.New(), anna, uuid.New())

	// Finance: a plan together with carla
	planID := uuid.New().String()
	exec(`INSERT INTO finance_plans (id, name, created_by, data_updated_by) VALUES (?, 'Haus', ?, ?)`, planID, anna, anna)
	exec(`INSERT INTO finance_plan_members (plan_id, user_id) VALUES (?, ?), (?, ?)`, planID, anna, planID, carla)

	f.must(f.repo.DeleteUserData(anna))
	f.must(finance.DeleteUserData(anna))
	f.must(accounts.Erase(anna))

	// Only as a number behind emptied messages, the lines that somebody came or went, and the key of conversations
	for _, trace := range f.traces(anna) {
		if !slices.Contains([]string{"crew_messages.author_id", "crew_channels.pair"}, trace) {
			t.Errorf("left behind: %s", trace)
		}
	}
	count := func(want int, what, query string, args ...any) {
		t.Helper()
		var n int
		f.must(conn.Get(&n, query, args...))
		if n != want {
			t.Errorf("%s: %d, want %d", what, n, want)
		}
	}
	count(0, "account", `SELECT COUNT(*) FROM users WHERE id = ?`, anna)
	count(0, "messages with text", `SELECT COUNT(*) FROM crew_messages WHERE author_id = ? AND author_kind = 'user' AND (body <> '' OR deleted_at IS NULL)`, anna)
	count(1, "message of ben", `SELECT COUNT(*) FROM crew_messages WHERE id = ? AND body = 'Und das von ben'`, theirs)
	count(0, "reactions on both", `SELECT COUNT(*) FROM crew_reactions WHERE message_id IN (?, ?)`, mine, theirs)
	count(1, "ben owns the server", `SELECT COUNT(*) FROM crew_server_members WHERE server_id = ? AND user_id = ? AND role = 'owner'`, home, ben)
	for _, file := range append(files, unsent) {
		if !f.trashed(file.StorageKey) {
			t.Error("a file stays in the storage")
		}
	}
	f.equal("ben still reads what he wrote", f.reads(channel, "ben"), []string{"Und das von ben"})
	f.equal("and in the conversation", f.reads(direct, "ben"), []string{"Danke"})
	access, err := f.repo.Access(channel, ben)
	f.must(err)
	changes, err := f.repo.Changes(access, before)
	f.must(err)
	got := map[int64]bool{}
	for _, m := range changes.Messages {
		got[m.ID] = m.DeletedAt.Valid
	}
	if deleted, there := got[mine]; !there || !deleted {
		t.Error("a device that was offline does not learn that the message is gone")
	}
	if deleted, there := got[theirs]; !there || deleted {
		t.Error("a device that was offline does not learn that the reaction is gone")
	}

	count(1, "shared list goes to ben", `SELECT COUNT(*) FROM shopping_lists WHERE id = ? AND owner_id = ?`, shared.ID, ben)
	count(0, "ben is no longer a guest", `SELECT COUNT(*) FROM shopping_list_shares WHERE list_id = ?`, shared.ID)
	count(1, "its items stay", `SELECT COUNT(*) FROM shopping_list_items WHERE list_id = ?`, shared.ID)
	count(1, "its templates stay", `SELECT COUNT(*) FROM shopping_templates WHERE scope = ?`, shared.ID)
	for _, table := range []string{"shopping_list_items WHERE list_id", "shopping_purchase_events WHERE list_id", "shopping_templates WHERE scope", "shopping_lists WHERE id"} {
		count(0, "own list", `SELECT COUNT(*) FROM `+table+` = ?`, alone.ID)
	}
	count(1, "plan stays with carla", `SELECT COUNT(*) FROM finance_plan_members WHERE plan_id = ?`, planID)
	count(1, "journal of ben", `SELECT COUNT(*) FROM retired_journal`)
	count(1, "places of ben", `SELECT COUNT(*) FROM favorites WHERE user_id = ?`, ben)
	count(1, "meters of ben", `SELECT COUNT(*) FROM consumption_meters WHERE user_id = ?`, ben)

	// Nothing left to do is no failure: a request may come twice
	f.must(f.repo.DeleteUserData(anna))
	f.must(finance.DeleteUserData(anna))
	f.must(accounts.Erase(anna))
	conn.Exec(`DELETE FROM finance_plan_members WHERE plan_id = ?`, planID)
	conn.Exec(`DELETE FROM finance_plans WHERE id = ?`, planID)
	f.must(accounts.Erase(ben))
}
