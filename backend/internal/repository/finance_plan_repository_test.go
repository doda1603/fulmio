package repository

import (
	"database/sql"
	"errors"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"fulmio/backend/internal/config"
	"fulmio/backend/internal/db"
	"fulmio/backend/internal/models"
)

func TestFinancePlanModelCoversSchema(t *testing.T) {
	mapped := dbTags(models.FinancePlan{})
	for _, column := range schemaColumns(financePlansDDL) {
		if !mapped[column] {
			t.Errorf("column %q has no `db` field on models.FinancePlan", column)
		}
	}
}

func financeEnvelope(ct string) string {
	return `{"v":1,"kdf":"PBKDF2-SHA256","iter":600000,"salt":"c2FsdA==","iv":"aXY=","ct":"` + ct + `"}`
}

// TestFinancePlanAccessControl checks against a real database that only
// members reach a plan, that a stale save or one for a plan the user no longer
// belongs to is refused, which earlier states are
// kept as versions, that the daily backups from before move over, and that
// deleting an account cleans up. It writes temporary users and removes them
// again, so it only runs on request:
//
//	FINANCE_DB_TEST=1 go test ./internal/repository -run TestFinancePlanAccessControl -v
//
// It reads the connection from cmd/.env – point that at a test database, or
// set FINANCE_DB_ENV to another file.
func TestFinancePlanAccessControl(t *testing.T) {
	if os.Getenv("FINANCE_DB_TEST") != "1" {
		t.Skip("set FINANCE_DB_TEST=1 to run against the database in cmd/.env")
	}
	envFile := os.Getenv("FINANCE_DB_ENV")
	if envFile == "" {
		envFile = "../../cmd/.env"
	}
	if err := config.LoadEnvFile(envFile); err != nil {
		t.Fatalf("load env: %v", err)
	}
	cfg, err := db.GetConfigFromEnv()
	if err != nil {
		t.Fatalf("db config: %v", err)
	}
	conn, err := db.NewConnection(cfg)
	if err != nil {
		t.Fatalf("db connect: %v", err)
	}
	t.Cleanup(func() { conn.Close() })

	repo := NewFinancePlanRepository(conn)
	if err := repo.EnsureSchema(); err != nil {
		t.Fatalf("schema: %v", err)
	}
	users := NewUserRepository(conn)
	suffix := uuid.New().String()[:8]
	newUser := func(name string) *models.User {
		t.Helper()
		user, err := users.CreateUser(name+suffix, models.SignIn{Salt: "salt", Proof: "secret-" + suffix})
		if err != nil {
			t.Fatalf("create user: %v", err)
		}
		t.Cleanup(func() {
			repo.DeleteUserData(user.ID)
			conn.Exec(`DELETE FROM users WHERE id = ?`, user.ID)
		})
		return user
	}
	anna, ben, cara := newUser("anna"), newUser("ben"), newUser("cara")
	day1 := time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)
	// Without a plan id, like the app before its first save (and older app versions)
	save := func(u *models.User, ct string, base int, at time.Time, checkpoint bool) (string, int, error) {
		return repo.Save(u.ID, "", financeEnvelope(ct), base, checkpoint, nil, at)
	}
	versionsOf := func(u *models.User) []int {
		t.Helper()
		list, err := repo.Versions(u.ID)
		if err != nil {
			t.Fatalf("versions: %v", err)
		}
		out := []int{}
		for _, v := range list {
			out = append(out, v.Version)
		}
		return out
	}
	same := func(a, b []int) bool {
		if len(a) != len(b) {
			return false
		}
		for i := range a {
			if a[i] != b[i] {
				return false
			}
		}
		return true
	}

	// Nothing before the first save.
	if p, err := repo.ForUser(anna.ID, day1); err != nil || p != nil {
		t.Fatalf("plan before first save = %v, %v", p, err)
	}
	if _, _, err := repo.Save(anna.ID, "", `{"szenarien":[]}`, 0, false, nil, day1); !errors.Is(err, models.ErrFinancePlanBadData) {
		t.Fatalf("a readable plan must be refused, got %v", err)
	}

	// The first save creates Anna's own plan.
	firstID, v, err := save(anna, "one", 0, day1, false)
	if err != nil || v != 1 || firstID == "" {
		t.Fatalf("first save = %d, %v", v, err)
	}
	plan, err := repo.ForUser(anna.ID, day1)
	if err != nil || plan == nil || plan.ID != firstID || plan.Data == nil || !strings.Contains(*plan.Data, `"one"`) || len(plan.Members) != 1 {
		t.Fatalf("plan after first save = %+v, %v", plan, err)
	}

	// The admin shares it with Ben.
	if _, err := repo.AddMember(plan.ID, ben.ID); err != nil {
		t.Fatalf("add member: %v", err)
	}
	benPlan, err := repo.ForUser(ben.ID, day1)
	if err != nil || benPlan == nil || benPlan.ID != plan.ID || len(benPlan.Members) != 2 {
		t.Fatalf("Ben's plan = %+v, %v", benPlan, err)
	}

	// Ben saves on top of version 1 (naming the plan, like the app), Anna's save from version 1 is now stale.
	if _, v, err := repo.Save(ben.ID, plan.ID, financeEnvelope("two"), 1, false, nil, day1.Add(time.Hour)); err != nil || v != 2 {
		t.Fatalf("Ben's save = %d, %v", v, err)
	}
	if _, v, err := save(anna, "stale", 1, day1.Add(2*time.Hour), false); !errors.Is(err, models.ErrFinancePlanConflict) || v != 2 {
		t.Fatalf("stale save = %d, %v; want conflict at version 2", v, err)
	}
	if _, version, _ := repo.VersionForUser(anna.ID); version != 2 {
		t.Errorf("version after conflict = %d, want 2", version)
	}

	// Cara sees nothing of it.
	if p, err := repo.ForUser(cara.ID, day1); err != nil || p != nil {
		t.Errorf("Cara sees a plan: %+v, %v", p, err)
	}
	if _, err := repo.VersionData(cara.ID, 1); !errors.Is(err, sql.ErrNoRows) {
		t.Errorf("Cara reaches a version: %v", err)
	}
	if list := versionsOf(cara); len(list) != 0 {
		t.Errorf("Cara lists versions: %v", list)
	}

	// The dashboard digest names Ben as partner and last saver, without the envelope.
	digest, err := repo.Digest(anna.ID)
	if err != nil || digest == nil || digest.ID != plan.ID || !digest.HasData || digest.Version != 2 ||
		digest.UpdatedBy != ben.Username || len(digest.Partners) != 1 || digest.Partners[0] != ben.Username {
		t.Fatalf("Anna's digest = %+v, %v", digest, err)
	}
	if d, err := repo.Digest(cara.ID); err != nil || d != nil {
		t.Errorf("Cara's digest without a plan = %+v, %v", d, err)
	}

	// Ben's save kept Anna's state, with who saved it and when.
	list, err := repo.Versions(ben.ID)
	if err != nil || len(list) != 1 || list[0].Version != 1 || list[0].SavedBy == nil || *list[0].SavedBy != anna.ID ||
		list[0].SavedByName == nil || *list[0].SavedByName != anna.Username || list[0].SavedAt == nil || !list[0].SavedAt.Equal(day1) {
		t.Fatalf("versions after Ben's save = %+v, %v", list, err)
	}

	// Kept: the state before each session and before each save by someone else.
	day2 := day1.AddDate(0, 0, 1)
	steps := []struct {
		ct         string
		at         time.Duration
		checkpoint bool
	}{
		{"three", 0, false},                // before: Ben's version 2, kept
		{"four", 5 * time.Minute, false},   // same session, version 3 skipped
		{"five", 10 * time.Minute, true},   // restore or import: version 4 kept
		{"six", 40 * time.Minute, false},   // after a pause: version 5 kept
		{"seven", 45 * time.Minute, false}, // same session again: version 6 skipped
	}
	for i, st := range steps {
		if _, _, err := save(anna, st.ct, 2+i, day2.Add(st.at), st.checkpoint); err != nil {
			t.Fatalf("save %s: %v", st.ct, err)
		}
	}
	if got := versionsOf(ben); !same(got, []int{5, 4, 2, 1}) {
		t.Fatalf("versions on day 2 = %v, want [5 4 2 1]", got)
	}
	if data, err := repo.VersionData(ben.ID, 2); err != nil || !strings.Contains(data, `"two"`) {
		t.Errorf("version 2 = %q, %v", data, err)
	}

	// Versions older than 30 days go.
	later := day2.AddDate(0, 0, models.FinancePlanVersionDays).Add(time.Hour)
	if _, _, err := save(anna, "eight", 7, later, false); err != nil {
		t.Fatalf("save a month later: %v", err)
	}
	if got := versionsOf(anna); !same(got, []int{7}) {
		t.Fatalf("versions a month later = %v, want [7]", got)
	}

	// At most FinancePlanVersionMax are kept, the newest ones.
	extra := models.FinancePlanVersionMax + 5
	for i := 0; i < extra; i++ {
		if _, _, err := save(anna, "many", 8+i, later.Add(time.Duration(i+1)*time.Minute), true); err != nil {
			t.Fatalf("save %d: %v", i, err)
		}
	}
	got := versionsOf(anna)
	if len(got) != models.FinancePlanVersionMax || got[0] != 7+extra || got[len(got)-1] != 8+extra-models.FinancePlanVersionMax {
		t.Fatalf("after %d checkpoints: %d versions from %d down to %d", extra, len(got), got[0], got[len(got)-1])
	}

	// Cara starts her own plan and cannot be added to Anna's.
	caraID, _, err := save(cara, "cara", 0, day1, false)
	if err != nil {
		t.Fatalf("Cara's first save: %v", err)
	}
	if _, err := repo.AddMember(plan.ID, cara.ID); !errors.Is(err, models.ErrFinancePlanTaken) {
		t.Errorf("adding someone with an own plan = %v, want ErrFinancePlanTaken", err)
	}
	// A save naming another plan than the user's own is refused and names the right one.
	if id, _, err := repo.Save(cara.ID, plan.ID, financeEnvelope("wrong plan"), 1, false, nil, later); !errors.Is(err, models.ErrFinancePlanMoved) || id != caraID {
		t.Errorf("save for a plan Cara is not in = %q, %v; want ErrFinancePlanMoved naming %q", id, err, caraID)
	}
	if p, _ := repo.ForUser(anna.ID, day1); p == nil || p.Data == nil || strings.Contains(*p.Data, "wrong plan") {
		t.Error("a refused save for another plan must not change it")
	}

	// Daily backups from before versions existed move over once, then the old table goes.
	if _, err := conn.Exec(`CREATE TABLE IF NOT EXISTS finance_plan_backups (
		plan_id CHAR(36) NOT NULL, day DATE NOT NULL, version INT NOT NULL, data MEDIUMTEXT NOT NULL,
		created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (plan_id, day)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`); err != nil {
		t.Fatalf("old backup table: %v", err)
	}
	if _, err := conn.Exec(`INSERT INTO finance_plan_backups (plan_id, day, version, data) VALUES (?, '2026-11-30', 99, ?)`, caraID, financeEnvelope("old")); err != nil {
		t.Fatalf("old backup: %v", err)
	}
	if err := repo.EnsureSchema(); err != nil {
		t.Fatalf("schema with old backups: %v", err)
	}
	moved, err := repo.Versions(cara.ID)
	if err != nil || len(moved) != 1 || moved[0].Version != 99 || moved[0].SavedAt != nil || moved[0].ReplacedAt.Format("2006-01-02") != "2026-11-30" {
		t.Fatalf("moved backup = %+v, %v", moved, err)
	}
	if data, err := repo.VersionData(cara.ID, 99); err != nil || !strings.Contains(data, `"old"`) {
		t.Errorf("moved backup data = %q, %v", data, err)
	}
	var oldTable int
	if err := conn.Get(&oldTable, `SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'finance_plan_backups'`); err != nil || oldTable != 0 {
		t.Errorf("old backup table still there: %d, %v", oldTable, err)
	}

	// Taking Ben out ends his access; his next save does not create a new plan.
	if err := repo.RemoveMember(plan.ID, ben.ID); err != nil {
		t.Fatalf("remove member: %v", err)
	}
	if p, _ := repo.ForUser(ben.ID, day1); p != nil {
		t.Error("Ben still sees the plan after removal")
	}
	if list := versionsOf(ben); len(list) != 0 {
		t.Errorf("Ben still lists versions after removal: %v", list)
	}
	if _, _, err := save(ben, "orphan", 5, later, false); !errors.Is(err, sql.ErrNoRows) {
		t.Errorf("save after removal = %v, want sql.ErrNoRows", err)
	}
	if id, _, err := repo.Save(ben.ID, plan.ID, financeEnvelope("orphan"), 5, false, nil, later); !errors.Is(err, models.ErrFinancePlanMoved) || id != "" {
		t.Errorf("save naming the old plan after removal = %q, %v; want ErrFinancePlanMoved without a plan", id, err)
	}
	if p, _ := repo.ForUser(ben.ID, day1); p != nil {
		t.Error("a refused save must not create a plan for Ben")
	}

	// Deleting Anna's account removes the plan she no longer shares, with its versions.
	if err := repo.DeleteUserData(anna.ID); err != nil {
		t.Fatalf("delete user data: %v", err)
	}
	all, err := repo.ListAll()
	if err != nil {
		t.Fatalf("list all: %v", err)
	}
	for _, p := range all {
		if p.ID == plan.ID {
			t.Error("plan without members should be gone with the last member's account")
		}
	}
	var left int
	if err := conn.Get(&left, `SELECT COUNT(*) FROM finance_plan_versions WHERE plan_id = ?`, plan.ID); err != nil || left != 0 {
		t.Errorf("versions of the deleted plan: %d, %v", left, err)
	}
}

// TestFinanceReminderModelCoversSchema: Reminder and RemindersForUsers read with SELECT *.
func TestFinanceReminderModelCoversSchema(t *testing.T) {
	mapped := dbTags(models.FinanceReminder{})
	columns := schemaColumns(financePlanRemindersDDL)
	if len(columns) == 0 {
		t.Fatal("parsed no columns out of the reminders DDL")
	}
	for _, column := range columns {
		if !mapped[column] {
			t.Errorf("column %q has no `db` field on models.FinanceReminder", column)
		}
	}
	for column := range mapped {
		if !slices.Contains(columns, column) {
			t.Errorf("field with `db:%q` has no column", column)
		}
	}
}

func TestCrewFinanceKeys(t *testing.T) {
	f := crewTest(t, "anna", "ben", "cara")
	f.forgetKeys()
	repo, users := NewFinancePlanRepository(f.repo.db), &UserRepository{db: f.repo.db}
	f.must(repo.EnsureSchema())
	f.must(repo.EnsureSchema())
	anna, ben, cara := f.users["anna"], f.users["ben"], f.users["cara"]
	now := time.Date(2026, 12, 30, 9, 0, 0, 0, time.UTC)
	t.Cleanup(func() {
		for _, id := range f.users {
			repo.DeleteUserData(id)
		}
	})
	for _, id := range f.users {
		f.must(users.PutKey(id, "", testKey(id), ""))
	}
	keyOf := func(id, mark string) *models.FinanceKeyRequest {
		return &models.FinanceKeyRequest{FinanceKey: models.FinanceKey{KeyID: testKey(id).ID, DataID: "data", IV: "iv", WK: mark}, Proof: testKey(id).Proof}
	}
	const locked = `{"v":2,"kdf":"PBKDF2-SHA256","keys":[],"iv":"aXY=","ct":"Y3Q="}`
	view := func(id string) *models.FinancePlanView {
		t.Helper()
		plan, err := repo.ForUser(id, now)
		f.must(err)
		return plan
	}

	// A plan nobody could open must not get in, nor half of it
	_, _, err := repo.Save(anna, "", locked, 0, false, nil, now)
	f.wants(err, models.ErrFinancePlanBadData)
	stolen := keyOf(anna, "x")
	stolen.Proof = "geraten"
	_, _, err = repo.Save(anna, "", locked, 0, false, stolen, now)
	f.wants(err, ErrKeysMoved)
	f.equal("nothing there", view(anna) == nil, true)
	plan, _, err := repo.Save(anna, "", locked, 0, false, keyOf(anna, "von anna"), now)
	f.must(err)
	_, version, err := repo.Save(anna, plan, locked, 1, false, nil, now)
	f.must(err)
	f.equal("once is enough", []any{version, view(anna).Key.WK}, []any{2, "von anna"})

	// Ben comes in with a code
	_, err = repo.AddMember(plan, ben)
	f.must(err)
	f.equal("not yet", []any{view(ben).Key == nil, view(ben).Pass == nil, view(anna).Members[0].HasKey, view(anna).Members[1].HasKey}, []any{true, true, true, false})
	_, _, err = repo.Save(ben, plan, locked, 2, false, nil, now)
	f.wants(err, models.ErrFinancePlanBadData)
	pass := &models.FinancePass{Iter: 600_000, Salt: "s", IV: "i", WK: "w"}
	f.wants(repo.PutPass(ben, plan, testKey(ben).ID, testKey(ben).Proof, pass, now), ErrKeysMoved)
	f.wants(repo.PutPass(anna, plan, testKey(anna).ID, "geraten", pass, now), ErrKeysMoved)
	f.wants(repo.PutPass(cara, plan, testKey(cara).ID, testKey(cara).Proof, pass, now), models.ErrFinancePlanMoved)
	f.must(repo.PutPass(anna, plan, testKey(anna).ID, testKey(anna).Proof, pass, now.AddDate(0, 0, -8)))
	f.equal("too late", view(ben).Pass == nil, true)
	f.must(repo.PutPass(anna, plan, testKey(anna).ID, testKey(anna).Proof, pass, now))
	f.equal("for Ben, not for who is in already", []any{*view(ben).Pass, view(anna).Pass == nil}, []any{*pass, true})
	f.wants(repo.PutKey(ben, plan, &models.FinanceKeyRequest{FinanceKey: keyOf(ben, "x").FinanceKey, Proof: "geraten"}), ErrKeysMoved)
	f.wants(repo.PutKey(cara, plan, keyOf(cara, "x")), models.ErrFinancePlanMoved)
	f.must(repo.PutKey(ben, plan, keyOf(ben, "von ben")))
	var passes int
	f.must(f.repo.db.Get(&passes, `SELECT COUNT(*) FROM finance_plan_passes WHERE plan_id = ?`, plan))
	f.equal("the code is used up", []any{passes, view(ben).Key.WK, view(anna).Key.WK}, []any{0, "von ben", "von anna"})

	// Whoever leaves takes their key along, and comes back without one
	f.must(repo.RemoveMember(plan, ben))
	_, err = repo.AddMember(plan, ben)
	f.must(err)
	f.equal("without a key again", view(ben).Key == nil, true)
	id, key, err := repo.Key(anna)
	f.must(err)
	f.equal("alone", []any{id, key.WK}, []any{plan, "von anna"})
	id, key, err = repo.Key(cara)
	f.must(err)
	f.equal("no plan", []any{id, key == nil}, []any{"", true})
	f.must(repo.Delete(plan))
	var left int
	f.must(f.repo.db.Get(&left, `SELECT COUNT(*) FROM finance_plan_keys WHERE plan_id = ?`, plan))
	f.equal("nothing stays", left, 0)
}
