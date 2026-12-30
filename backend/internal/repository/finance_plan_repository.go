package repository

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jmoiron/sqlx"

	"fulmio/backend/internal/models"
)

// FinancePlanRepository stores the Finanzplan. The document itself is an
// encrypted envelope the server cannot read; everything here is about who may
// fetch it, that two members do not overwrite each other unnoticed, and the
// earlier states (versions).
type FinancePlanRepository struct {
	db *sqlx.DB
}

func NewFinancePlanRepository(db *sqlx.DB) *FinancePlanRepository {
	return &FinancePlanRepository{db: db}
}

const financePlansDDL = `
	CREATE TABLE IF NOT EXISTS finance_plans (
		id CHAR(36) PRIMARY KEY,
		name VARCHAR(100) NOT NULL DEFAULT 'Finanzplan',
		icon VARCHAR(16) NOT NULL DEFAULT '',
		data MEDIUMTEXT NULL,
		version INT NOT NULL DEFAULT 0,
		data_updated_at TIMESTAMP NULL,
		data_updated_by CHAR(36) NULL,
		created_by CHAR(36) NOT NULL,
		created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
		updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
	) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`

// A user belongs to at most one plan: the app shows exactly one.
const financePlanMembersDDL = `
	CREATE TABLE IF NOT EXISTS finance_plan_members (
		plan_id CHAR(36) NOT NULL,
		user_id CHAR(36) NOT NULL,
		joined_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
		PRIMARY KEY (plan_id, user_id),
		UNIQUE KEY uq_finance_member_user (user_id)
	) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`

// Earlier states of a plan: the envelope a save replaced, with who saved it
// and when (see models.KeepFinanceVersion for which ones are kept).
const financePlanVersionsDDL = `
	CREATE TABLE IF NOT EXISTS finance_plan_versions (
		plan_id CHAR(36) NOT NULL,
		version INT NOT NULL,
		data MEDIUMTEXT NOT NULL,
		saved_by CHAR(36) NULL,
		saved_at TIMESTAMP NULL,
		replaced_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
		PRIMARY KEY (plan_id, version),
		KEY idx_finance_versions_replaced (plan_id, replaced_at)
	) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`

// The data key of a plan, once per member and wrapped with their account key.
const financePlanKeysDDL = `
	CREATE TABLE IF NOT EXISTS finance_plan_keys (
		plan_id CHAR(36) NOT NULL,
		user_id CHAR(36) NOT NULL,
		key_id VARCHAR(32) NOT NULL,
		data_id VARCHAR(32) NOT NULL,
		iv VARCHAR(32) NOT NULL,
		wk VARCHAR(100) NOT NULL,
		updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
		PRIMARY KEY (plan_id, user_id)
	) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`

// The same key once more, wrapped with a code for whoever comes in next.
const financePlanPassesDDL = `
	CREATE TABLE IF NOT EXISTS finance_plan_passes (
		plan_id CHAR(36) PRIMARY KEY,
		pass TEXT NOT NULL,
		valid_until TIMESTAMP NOT NULL
	) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`

// Monthly push to close the month (Monatsabschluss), one row per user. It
// belongs to the user, not the plan: every member picks their own day.
const financePlanRemindersDDL = `
	CREATE TABLE IF NOT EXISTS finance_plan_reminders (
		user_id CHAR(36) PRIMARY KEY,
		enabled BOOLEAN NOT NULL DEFAULT FALSE,
		day_of_month TINYINT NOT NULL DEFAULT 1,
		remind_at CHAR(5) NOT NULL DEFAULT '09:00',
		sent_month CHAR(7) NOT NULL DEFAULT '',
		updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
	) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`

func (r *FinancePlanRepository) EnsureSchema() error {
	tables := []struct{ name, ddl string }{
		{"finance_plans", financePlansDDL},
		{"finance_plan_members", financePlanMembersDDL},
		{"finance_plan_versions", financePlanVersionsDDL},
		{"finance_plan_reminders", financePlanRemindersDDL},
		{"finance_plan_keys", financePlanKeysDDL},
		{"finance_plan_passes", financePlanPassesDDL},
	}
	for _, t := range tables {
		if _, err := r.db.Exec(t.ddl); err != nil {
			return fmt.Errorf("failed to ensure %s schema: %w", t.name, err)
		}
	}
	return r.migrateDailyBackups()
}

// migrateDailyBackups moves the daily backups kept until December 2026
// (finance_plan_backups, one per plan and day) into the versions. A backup
// only goes once its version is there, and the old table only once it is empty.
func (r *FinancePlanRepository) migrateDailyBackups() error {
	var exists int
	if err := r.db.Get(&exists, `SELECT COUNT(*) FROM information_schema.tables
		WHERE table_schema = DATABASE() AND table_name = 'finance_plan_backups'`); err != nil {
		return fmt.Errorf("failed to look for daily plan backups: %w", err)
	}
	if exists == 0 {
		return nil
	}
	steps := []string{
		`INSERT IGNORE INTO finance_plan_versions (plan_id, version, data, saved_by, saved_at, replaced_at)
			SELECT plan_id, version, data, NULL, NULL, TIMESTAMP(day) FROM finance_plan_backups`,
		`DELETE b FROM finance_plan_backups b
			JOIN finance_plan_versions v ON v.plan_id = b.plan_id AND v.version = b.version`,
	}
	for _, q := range steps {
		if _, err := r.db.Exec(q); err != nil {
			return fmt.Errorf("failed to move daily plan backups: %w", err)
		}
	}
	var left int
	if err := r.db.Get(&left, `SELECT COUNT(*) FROM finance_plan_backups`); err != nil {
		return fmt.Errorf("failed to count daily plan backups: %w", err)
	}
	if left == 0 {
		if _, err := r.db.Exec(`DROP TABLE finance_plan_backups`); err != nil {
			return fmt.Errorf("failed to drop daily plan backups: %w", err)
		}
	}
	return nil
}

const financePlanColumns = `p.id, p.name, p.icon, p.data, p.version, p.data_updated_at, p.data_updated_by, p.created_by, p.created_at, p.updated_at`

func (r *FinancePlanRepository) members(planIDs []string) (map[string][]models.FinancePlanMember, error) {
	out := map[string][]models.FinancePlanMember{}
	if len(planIDs) == 0 {
		return out, nil
	}
	query, args, err := sqlx.In(`
		SELECT m.plan_id, m.user_id, u.username, m.joined_at, k.user_id IS NOT NULL AS has_key
		FROM finance_plan_members m
		JOIN users u ON u.id = m.user_id COLLATE utf8mb4_unicode_ci
		LEFT JOIN finance_plan_keys k ON k.plan_id = m.plan_id COLLATE utf8mb4_unicode_ci AND k.user_id = m.user_id COLLATE utf8mb4_unicode_ci
		WHERE m.plan_id IN (?)
		ORDER BY m.joined_at ASC, u.username ASC`, planIDs)
	if err != nil {
		return nil, err
	}
	var rows []models.FinancePlanMember
	if err := r.db.Select(&rows, r.db.Rebind(query), args...); err != nil {
		return nil, fmt.Errorf("failed to list plan members: %w", err)
	}
	for _, m := range rows {
		out[m.PlanID] = append(out[m.PlanID], m)
	}
	return out, nil
}

// planIDFor returns the plan the user belongs to, or "".
func planIDFor(q sqlx.Queryer, userID string) (string, error) {
	var id string
	err := sqlx.Get(q, &id, `SELECT plan_id FROM finance_plan_members WHERE user_id = ?`, userID)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("failed to find plan: %w", err)
	}
	return id, nil
}

// ForUser returns the user's plan with its envelope, or nil if they have none yet.
func (r *FinancePlanRepository) ForUser(userID string, now time.Time) (*models.FinancePlanView, error) {
	var p models.FinancePlan
	err := r.db.Get(&p, `SELECT `+financePlanColumns+`
		FROM finance_plans p JOIN finance_plan_members m ON m.plan_id = p.id
		WHERE m.user_id = ?`, userID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("failed to get plan: %w", err)
	}
	members, err := r.members([]string{p.ID})
	if err != nil {
		return nil, err
	}
	view := &models.FinancePlanView{
		ID: p.ID, Name: p.Name, Data: p.Data, Version: p.Version,
		DataUpdatedAt: p.DataUpdatedAt, DataUpdatedBy: p.DataUpdatedBy,
		Members: members[p.ID],
	}
	if view.Members == nil {
		view.Members = []models.FinancePlanMember{}
	}
	if view.Key, err = keyFor(r.db, p.ID, userID); err != nil {
		return nil, err
	}
	if view.Key == nil {
		view.Pass, err = r.passFor(p.ID, now)
	}
	return view, err
}

// ---- The data key

func keyFor(q sqlx.Queryer, planID, userID string) (*models.FinanceKey, error) {
	var key models.FinanceKey
	err := sqlx.Get(q, &key, `SELECT key_id, data_id, iv, wk FROM finance_plan_keys WHERE plan_id = ? AND user_id = ?`, planID, userID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("finance key: %w", err)
	}
	return &key, nil
}

// Key is what a new account key has to wrap again, without the plan itself.
func (r *FinancePlanRepository) Key(userID string) (planID string, key *models.FinanceKey, err error) {
	if planID, err = planIDFor(r.db, userID); err != nil || planID == "" {
		return "", nil, err
	}
	key, err = keyFor(r.db, planID, userID)
	return planID, key, err
}

// putKey only takes a key from a device that has the account key it is wrapped with.
func putKey(tx *sqlx.Tx, planID, userID string, req *models.FinanceKeyRequest) error {
	shows, err := showsKey(tx, userID, req.KeyID, req.Proof)
	if err != nil {
		return fmt.Errorf("finance key: %w", err)
	}
	if !shows {
		return ErrKeysMoved
	}
	if _, err := tx.Exec(`REPLACE INTO finance_plan_keys (plan_id, user_id, key_id, data_id, iv, wk) VALUES (?, ?, ?, ?, ?, ?)`, planID, userID, req.KeyID, req.DataID, req.IV, req.WK); err != nil {
		return fmt.Errorf("finance key: %w", err)
	}
	return nil
}

// PutKey stores the data key of the user's plan. The code that brought it here
// goes, as soon as nobody waits for one any more.
func (r *FinancePlanRepository) PutKey(userID, want string, req *models.FinanceKeyRequest) error {
	return r.inPlan(userID, want, func(tx *sqlx.Tx) error {
		if err := putKey(tx, want, userID, req); err != nil {
			return err
		}
		_, err := tx.Exec(`DELETE FROM finance_plan_passes WHERE plan_id = ? AND NOT EXISTS (
			SELECT 1 FROM finance_plan_members m LEFT JOIN finance_plan_keys k ON k.plan_id = m.plan_id COLLATE utf8mb4_unicode_ci AND k.user_id = m.user_id COLLATE utf8mb4_unicode_ci
			WHERE m.plan_id = ? AND k.user_id IS NULL)`, want, want)
		return err
	})
}

// PutPass lets one more member in with a code. Only somebody who has the data
// key can offer it, and their device has to show that it is really theirs.
func (r *FinancePlanRepository) PutPass(userID, want, keyID, proof string, pass *models.FinancePass, now time.Time) error {
	return r.inPlan(userID, want, func(tx *sqlx.Tx) error {
		key, err := keyFor(tx, want, userID)
		if err != nil {
			return err
		}
		shows, err := showsKey(tx, userID, keyID, proof)
		if err != nil {
			return err
		}
		if !shows || key == nil || key.KeyID != keyID {
			return ErrKeysMoved
		}
		_, err = tx.Exec(`REPLACE INTO finance_plan_passes (plan_id, pass, valid_until) VALUES (?, ?, ?)`, want, crewJSON(pass), now.UTC().AddDate(0, 0, models.FinancePassDays))
		return err
	})
}

func (r *FinancePlanRepository) passFor(planID string, now time.Time) (*models.FinancePass, error) {
	var text string
	err := r.db.Get(&text, `SELECT pass FROM finance_plan_passes WHERE plan_id = ? AND valid_until > ?`, planID, now.UTC())
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	pass := &models.FinancePass{}
	if err == nil {
		err = json.Unmarshal([]byte(text), pass)
	}
	if err != nil {
		return nil, fmt.Errorf("finance pass: %w", err)
	}
	return pass, nil
}

// inPlan runs a change only as long as the user still belongs to this plan.
func (r *FinancePlanRepository) inPlan(userID, want string, run func(tx *sqlx.Tx) error) error {
	tx, err := r.db.Beginx()
	if err != nil {
		return fmt.Errorf("finance plan: %w", err)
	}
	defer tx.Rollback()
	planID, err := planIDFor(tx, userID)
	if err != nil {
		return err
	}
	if planID == "" || planID != want {
		return models.ErrFinancePlanMoved
	}
	if err := run(tx); err != nil {
		return err
	}
	return tx.Commit()
}

// Digest is the dashboard's view of the user's plan without the envelope, or
// nil if they have none yet.
func (r *FinancePlanRepository) Digest(userID string) (*models.FinancePlanDigest, error) {
	var row struct {
		ID            string     `db:"id"`
		HasData       bool       `db:"has_data"`
		Version       int        `db:"version"`
		DataUpdatedAt *time.Time `db:"data_updated_at"`
		DataUpdatedBy *string    `db:"data_updated_by"`
	}
	err := r.db.Get(&row, `SELECT p.id, p.data IS NOT NULL AS has_data, p.version, p.data_updated_at, p.data_updated_by
		FROM finance_plans p JOIN finance_plan_members m ON m.plan_id = p.id WHERE m.user_id = ?`, userID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("failed to get plan digest: %w", err)
	}
	members, err := r.members([]string{row.ID})
	if err != nil {
		return nil, err
	}
	digest := &models.FinancePlanDigest{
		ID: row.ID, HasData: row.HasData, Version: row.Version,
		DataUpdatedAt: row.DataUpdatedAt, Partners: []string{},
	}
	for _, m := range members[row.ID] {
		if m.UserID == userID {
			continue
		}
		digest.Partners = append(digest.Partners, m.Username)
		if row.DataUpdatedBy != nil && *row.DataUpdatedBy == m.UserID {
			digest.UpdatedBy = m.Username
		}
	}
	return digest, nil
}

// VersionForUser is the cheap check the app polls: has anyone saved since?
func (r *FinancePlanRepository) VersionForUser(userID string) (string, int, error) {
	var row struct {
		ID      string `db:"id"`
		Version int    `db:"version"`
	}
	err := r.db.Get(&row, `SELECT p.id, p.version FROM finance_plans p
		JOIN finance_plan_members m ON m.plan_id = p.id WHERE m.user_id = ?`, userID)
	if errors.Is(err, sql.ErrNoRows) {
		return "", 0, nil
	}
	if err != nil {
		return "", 0, fmt.Errorf("failed to get plan version: %w", err)
	}
	return row.ID, row.Version, nil
}

// Save stores a new envelope. want is the plan the client has open (empty
// before its first save): if the user belongs to another plan by now, or to
// none, nothing is written and ErrFinancePlanMoved comes back with the plan
// they belong to. baseVersion is the version the client started from; if
// someone saved in between, nothing is written and ErrFinancePlanConflict
// comes back together with the current version. A user without a plan gets
// their own on the first save. The replaced envelope is
// kept as a version where models.KeepFinanceVersion says so, always with
// checkpoint. key is the data key of this member, if the server does not have
// it yet: both or neither, a plan nobody can open must not get in. It returns the plan id and the new version, or the current
// version together with the conflict.
func (r *FinancePlanRepository) Save(userID, want, data string, baseVersion int, checkpoint bool, key *models.FinanceKeyRequest, now time.Time) (string, int, error) {
	if err := models.ValidateFinanceEnvelope(data); err != nil {
		return "", 0, err
	}
	tx, err := r.db.Beginx()
	if err != nil {
		return "", 0, fmt.Errorf("failed to begin plan save: %w", err)
	}
	defer tx.Rollback()

	planID, err := planIDFor(tx, userID)
	if err != nil {
		return "", 0, err
	}
	// Moved to another plan or taken out: the envelope belongs to the old plan
	// (and its password), so it must not land in the new one, merged or not.
	if want != "" && planID != want {
		return planID, 0, models.ErrFinancePlanMoved
	}
	if planID == "" {
		if baseVersion != 0 {
			// The plan they had was removed (or they were taken out of it).
			return "", 0, sql.ErrNoRows
		}
		planID = uuid.New().String()
		if _, err := tx.Exec(`INSERT INTO finance_plans (id, created_by) VALUES (?, ?)`, planID, userID); err != nil {
			return "", 0, fmt.Errorf("failed to create plan: %w", err)
		}
		if _, err := tx.Exec(`INSERT INTO finance_plan_members (plan_id, user_id) VALUES (?, ?)`, planID, userID); err != nil {
			return "", 0, fmt.Errorf("failed to add plan member: %w", err)
		}
	}

	var current struct {
		Version   int        `db:"version"`
		Data      *string    `db:"data"`
		UpdatedAt *time.Time `db:"data_updated_at"`
		UpdatedBy *string    `db:"data_updated_by"`
	}
	if err := tx.Get(&current, `SELECT version, data, data_updated_at, data_updated_by FROM finance_plans WHERE id = ? FOR UPDATE`, planID); err != nil {
		return "", 0, fmt.Errorf("failed to lock plan: %w", err)
	}
	if current.Version != baseVersion {
		return planID, current.Version, models.ErrFinancePlanConflict
	}

	if current.Data != nil && *current.Data != "" {
		if err := keepVersion(tx, planID, userID, current.Version, *current.Data, current.UpdatedBy, current.UpdatedAt, checkpoint, now); err != nil {
			return "", 0, err
		}
	}

	if key != nil {
		if err := putKey(tx, planID, userID, key); err != nil {
			return "", 0, err
		}
	} else if !models.FinanceEnvelopeOpens(data) {
		if has, err := keyFor(tx, planID, userID); err != nil || has == nil {
			return "", 0, errors.Join(err, models.ErrFinancePlanBadData)
		}
	}

	next := current.Version + 1
	if _, err := tx.Exec(`UPDATE finance_plans SET data = ?, version = ?, data_updated_at = ?, data_updated_by = ? WHERE id = ?`,
		data, next, now.UTC(), userID, planID); err != nil {
		return "", 0, fmt.Errorf("failed to save plan: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return "", 0, fmt.Errorf("failed to commit plan: %w", err)
	}
	return planID, next, nil
}

// keepVersion keeps the replaced envelope as a version if it should be kept,
// then drops versions older than FinancePlanVersionDays and beyond
// FinancePlanVersionMax.
func keepVersion(tx *sqlx.Tx, planID, userID string, version int, data string, savedBy *string, savedAt *time.Time, checkpoint bool, now time.Time) error {
	var lastKept sql.NullTime
	if err := tx.Get(&lastKept, `SELECT MAX(replaced_at) FROM finance_plan_versions WHERE plan_id = ?`, planID); err != nil {
		return fmt.Errorf("failed to read plan versions: %w", err)
	}
	var last *time.Time
	if lastKept.Valid {
		last = &lastKept.Time
	}
	if models.KeepFinanceVersion(savedBy, savedAt, userID, last, now, checkpoint) {
		if _, err := tx.Exec(`INSERT IGNORE INTO finance_plan_versions (plan_id, version, data, saved_by, saved_at, replaced_at)
			VALUES (?, ?, ?, ?, ?, ?)`, planID, version, data, savedBy, savedAt, now.UTC()); err != nil {
			return fmt.Errorf("failed to keep plan version: %w", err)
		}
		if _, err := tx.Exec(`DELETE FROM finance_plan_versions WHERE plan_id = ? AND version <= (
			SELECT version FROM (SELECT version FROM finance_plan_versions WHERE plan_id = ?
				ORDER BY version DESC LIMIT 1 OFFSET ?) oldest)`, planID, planID, models.FinancePlanVersionMax); err != nil {
			return fmt.Errorf("failed to limit plan versions: %w", err)
		}
	}
	cutoff := now.UTC().AddDate(0, 0, -models.FinancePlanVersionDays)
	if _, err := tx.Exec(`DELETE FROM finance_plan_versions WHERE plan_id = ? AND replaced_at < ?`, planID, cutoff); err != nil {
		return fmt.Errorf("failed to prune plan versions: %w", err)
	}
	return nil
}

// Versions lists the earlier states of the user's plan, newest first, without envelopes.
func (r *FinancePlanRepository) Versions(userID string) ([]models.FinancePlanVersion, error) {
	out := []models.FinancePlanVersion{}
	err := r.db.Select(&out, `SELECT v.version, v.saved_at, v.saved_by, u.username AS saved_by_name, v.replaced_at,
			CHAR_LENGTH(v.data) AS bytes
		FROM finance_plan_versions v
		JOIN finance_plan_members m ON m.plan_id = v.plan_id
		LEFT JOIN users u ON u.id = v.saved_by COLLATE utf8mb4_unicode_ci
		WHERE m.user_id = ? ORDER BY v.version DESC`, userID)
	if err != nil {
		return nil, fmt.Errorf("failed to list plan versions: %w", err)
	}
	return out, nil
}

// VersionData returns the envelope of one earlier state of the user's plan, or sql.ErrNoRows.
func (r *FinancePlanRepository) VersionData(userID string, version int) (string, error) {
	var data string
	err := r.db.Get(&data, `SELECT v.data FROM finance_plan_versions v
		JOIN finance_plan_members m ON m.plan_id = v.plan_id
		WHERE m.user_id = ? AND v.version = ?`, userID, version)
	if err != nil {
		return "", err
	}
	return data, nil
}

// ---------------------------------------------------------------------------
// Admin: who shares which plan. Never the envelope.
// ---------------------------------------------------------------------------

func (r *FinancePlanRepository) ListAll() ([]models.FinancePlanAdminView, error) {
	rows := []models.FinancePlanAdminView{}
	if err := r.db.Select(&rows, `SELECT id, name, icon, version, COALESCE(CHAR_LENGTH(data), 0) AS data_bytes, data_updated_at, created_at
		FROM finance_plans ORDER BY created_at ASC`); err != nil {
		return nil, fmt.Errorf("failed to list plans: %w", err)
	}
	ids := make([]string, len(rows))
	for i := range rows {
		ids[i] = rows[i].ID
	}
	members, err := r.members(ids)
	if err != nil {
		return nil, err
	}
	for i := range rows {
		rows[i].Members = members[rows[i].ID]
		if rows[i].Members == nil {
			rows[i].Members = []models.FinancePlanMember{}
		}
	}
	return rows, nil
}

func (r *FinancePlanRepository) adminView(id string) (*models.FinancePlanAdminView, error) {
	all, err := r.ListAll()
	if err != nil {
		return nil, err
	}
	for i := range all {
		if all[i].ID == id {
			return &all[i], nil
		}
	}
	return nil, sql.ErrNoRows
}

func (r *FinancePlanRepository) userExists(q sqlx.Queryer, userID string) error {
	var cnt int
	if err := sqlx.Get(q, &cnt, `SELECT COUNT(*) FROM users WHERE id = ?`, userID); err != nil {
		return fmt.Errorf("failed to check user: %w", err)
	}
	if cnt == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// addMember puts a user into a plan. Someone who already belongs to another
// plan stays there: moving them would hide that plan from them, so the admin
// has to take them out first.
func (r *FinancePlanRepository) addMember(tx *sqlx.Tx, planID, userID string) error {
	if err := r.userExists(tx, userID); err != nil {
		return err
	}
	current, err := planIDFor(tx, userID)
	if err != nil {
		return err
	}
	if current == planID {
		return nil
	}
	if current != "" {
		return models.ErrFinancePlanTaken
	}
	if _, err := tx.Exec(`INSERT INTO finance_plan_members (plan_id, user_id) VALUES (?, ?)`, planID, userID); err != nil {
		return fmt.Errorf("failed to add plan member: %w", err)
	}
	return nil
}

func (r *FinancePlanRepository) Create(createdBy string, req *models.CreateFinancePlanRequest) (*models.FinancePlanAdminView, error) {
	id := uuid.New().String()
	tx, err := r.db.Beginx()
	if err != nil {
		return nil, fmt.Errorf("failed to begin plan create: %w", err)
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`INSERT INTO finance_plans (id, name, icon, created_by) VALUES (?, ?, ?, ?)`, id, req.Name, req.Icon, createdBy); err != nil {
		return nil, fmt.Errorf("failed to create plan: %w", err)
	}
	seen := map[string]bool{}
	for _, uid := range req.MemberIDs {
		uid = strings.TrimSpace(uid)
		if uid == "" || seen[uid] {
			continue
		}
		seen[uid] = true
		if err := r.addMember(tx, id, uid); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, fmt.Errorf("failed to commit plan: %w", err)
	}
	return r.adminView(id)
}

func (r *FinancePlanRepository) Update(id string, req *models.UpdateFinancePlanRequest) (*models.FinancePlanAdminView, error) {
	sets := []string{}
	args := []interface{}{}
	if req.Name != nil {
		sets = append(sets, "name = ?")
		args = append(args, *req.Name)
	}
	if req.Icon != nil {
		sets = append(sets, "icon = ?")
		args = append(args, *req.Icon)
	}
	if len(sets) > 0 {
		args = append(args, id)
		if _, err := r.db.Exec("UPDATE finance_plans SET "+strings.Join(sets, ", ")+" WHERE id = ?", args...); err != nil {
			return nil, fmt.Errorf("failed to update plan: %w", err)
		}
	}
	return r.adminView(id)
}

func (r *FinancePlanRepository) AddMember(planID, userID string) (*models.FinancePlanAdminView, error) {
	tx, err := r.db.Beginx()
	if err != nil {
		return nil, fmt.Errorf("failed to begin member add: %w", err)
	}
	defer tx.Rollback()
	var cnt int
	if err := tx.Get(&cnt, `SELECT COUNT(*) FROM finance_plans WHERE id = ?`, planID); err != nil {
		return nil, fmt.Errorf("failed to find plan: %w", err)
	}
	if cnt == 0 {
		return nil, sql.ErrNoRows
	}
	if err := r.addMember(tx, planID, userID); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, fmt.Errorf("failed to commit member: %w", err)
	}
	return r.adminView(planID)
}

// RemoveMember takes someone out of a plan. The plan and its data stay, even
// without members, until an admin deletes it.
func (r *FinancePlanRepository) RemoveMember(planID, userID string) error {
	if _, err := r.db.Exec(`DELETE FROM finance_plan_keys WHERE plan_id = ? AND user_id = ?`, planID, userID); err != nil {
		return fmt.Errorf("failed to remove the key of a plan member: %w", err)
	}
	res, err := r.db.Exec(`DELETE FROM finance_plan_members WHERE plan_id = ? AND user_id = ?`, planID, userID)
	if err != nil {
		return fmt.Errorf("failed to remove plan member: %w", err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// Delete removes a plan with its data, members and versions.
func (r *FinancePlanRepository) Delete(id string) error {
	tx, err := r.db.Beginx()
	if err != nil {
		return fmt.Errorf("failed to begin plan delete: %w", err)
	}
	defer tx.Rollback()
	for _, q := range []string{
		`DELETE FROM finance_plan_versions WHERE plan_id = ?`,
		`DELETE FROM finance_plan_keys WHERE plan_id = ?`,
		`DELETE FROM finance_plan_passes WHERE plan_id = ?`,
		`DELETE FROM finance_plan_members WHERE plan_id = ?`,
	} {
		if _, err := tx.Exec(q, id); err != nil {
			return fmt.Errorf("failed to delete plan: %w", err)
		}
	}
	res, err := tx.Exec(`DELETE FROM finance_plans WHERE id = ?`, id)
	if err != nil {
		return fmt.Errorf("failed to delete plan: %w", err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return tx.Commit()
}

// DeleteUserData runs when an account is deleted: their membership goes, and
// a plan nobody else shares goes with it.
func (r *FinancePlanRepository) DeleteUserData(userID string) error {
	planID, err := planIDFor(r.db, userID)
	if err != nil || planID == "" {
		return err
	}
	if _, err := r.db.Exec(`DELETE FROM finance_plan_keys WHERE user_id = ?`, userID); err != nil {
		return fmt.Errorf("failed to remove the key of a plan member: %w", err)
	}
	if _, err := r.db.Exec(`DELETE FROM finance_plan_members WHERE user_id = ?`, userID); err != nil {
		return fmt.Errorf("failed to remove plan member: %w", err)
	}
	var left int
	if err := r.db.Get(&left, `SELECT COUNT(*) FROM finance_plan_members WHERE plan_id = ?`, planID); err != nil {
		return fmt.Errorf("failed to count plan members: %w", err)
	}
	if left == 0 {
		return r.Delete(planID)
	}
	return nil
}

// Reminder returns the user's monthly reminder, the default without a row.
func (r *FinancePlanRepository) Reminder(userID string) (models.FinanceReminder, error) {
	var rem models.FinanceReminder
	err := r.db.Get(&rem, `SELECT * FROM finance_plan_reminders WHERE user_id = ?`, userID)
	if errors.Is(err, sql.ErrNoRows) {
		return models.DefaultFinanceReminder(userID), nil
	}
	if err != nil {
		return rem, fmt.Errorf("failed to get finance reminder: %w", err)
	}
	return rem, nil
}

// SaveReminder stores switch, day and time; the month last sent stays.
func (r *FinancePlanRepository) SaveReminder(rem models.FinanceReminder) error {
	_, err := r.db.Exec(`
		INSERT INTO finance_plan_reminders (user_id, enabled, day_of_month, remind_at)
		VALUES (?, ?, ?, ?)
		ON DUPLICATE KEY UPDATE enabled = VALUES(enabled), day_of_month = VALUES(day_of_month), remind_at = VALUES(remind_at)`,
		rem.UserID, rem.Enabled, rem.Day, rem.At)
	if err != nil {
		return fmt.Errorf("failed to save finance reminder: %w", err)
	}
	return nil
}

// RemindersForUsers returns the switched-on reminders of these users.
func (r *FinancePlanRepository) RemindersForUsers(userIDs []string) (map[string]models.FinanceReminder, error) {
	out := make(map[string]models.FinanceReminder)
	if len(userIDs) == 0 {
		return out, nil
	}
	query, args, err := sqlx.In(`SELECT * FROM finance_plan_reminders WHERE enabled = TRUE AND user_id IN (?)`, userIDs)
	if err != nil {
		return nil, err
	}
	var rows []models.FinanceReminder
	if err := r.db.Select(&rows, r.db.Rebind(query), args...); err != nil {
		return nil, fmt.Errorf("failed to get finance reminders: %w", err)
	}
	for _, row := range rows {
		out[row.UserID] = row
	}
	return out, nil
}

// MarkReminderSent notes the local month (YYYY-MM) a reminder went out in.
func (r *FinancePlanRepository) MarkReminderSent(userID, month string) error {
	if _, err := r.db.Exec(`UPDATE finance_plan_reminders SET sent_month = ? WHERE user_id = ?`, month, userID); err != nil {
		return fmt.Errorf("failed to mark finance reminder: %w", err)
	}
	return nil
}
