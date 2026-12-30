package repository

import (
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/google/uuid"
	"github.com/jmoiron/sqlx"

	"fulmio/backend/internal/models"
)

// ErrCrewReported: the same account has reported the same thing before
var ErrCrewReported = errors.New("crew: reported already")

const crewReportsDDL = `
	CREATE TABLE IF NOT EXISTS crew_reports (
		id CHAR(36) PRIMARY KEY,
		reporter_id CHAR(36) NOT NULL,
		target_id CHAR(36) NOT NULL,
		target_kind VARCHAR(8) NOT NULL DEFAULT 'user',
		target_name VARCHAR(64) NOT NULL DEFAULT '',
		kind VARCHAR(8) NOT NULL,
		channel_id CHAR(36) NOT NULL DEFAULT '',
		message_id BIGINT NOT NULL DEFAULT 0,
		reason VARCHAR(16) NOT NULL,
		note TEXT NOT NULL,
		quote TEXT NOT NULL,
		decision VARCHAR(8) NOT NULL DEFAULT '',
		answer TEXT NOT NULL,
		created_at DATETIME(3) NOT NULL,
		decided_at DATETIME(3) NULL,
		seen BOOLEAN NOT NULL DEFAULT FALSE,
		target_seen BOOLEAN NOT NULL DEFAULT FALSE,
		KEY idx_crew_report_reporter (reporter_id),
		KEY idx_crew_report_target (target_id),
		KEY idx_crew_report_message (message_id),
		KEY idx_crew_report_open (decided_at, created_at)
	)` + crewOptions

// CrewReportDraft says what somebody reports: a message, the request of a
// stranger, or else a person.
type CrewReportDraft struct {
	ReporterID string
	MessageID  int64
	RequestID  string
	PersonID   string
	Reason     string
	Note       string
	// Of an encrypted message: what the device of the reporter has read, what it
	// says about its attachments, and the key that proves both, see CrewEnvelope.Proves
	Text  string
	Files string
	Key   string
}

// Report puts something in front of the superadmin. Only what the account can
// see itself, so nobody learns from the answer what there is.
func (r *CrewRepository) Report(draft CrewReportDraft) error {
	row := models.CrewReportCase{TargetKind: models.CrewAuthorUser, Note: draft.Note, ReporterID: draft.ReporterID}
	row.ID, row.Reason, row.CreatedAt = uuid.New().String(), draft.Reason, time.Now()
	var err error
	switch {
	case draft.MessageID > 0:
		err = r.reportedMessage(draft, &row)
	case draft.RequestID != "":
		row.Kind = models.CrewReportRequest
		err = r.db.QueryRowx(`SELECT q.from_id, u.username, q.body FROM crew_requests q JOIN users u ON u.id = q.from_id WHERE q.id = ? AND q.to_id = ?`,
			draft.RequestID, draft.ReporterID).Scan(&row.TargetID, &row.TargetName, &row.Quote)
	default:
		err = r.reportedPerson(draft, &row)
	}
	if errors.Is(err, sql.ErrNoRows) {
		return ErrCrewNotFound
	}
	if err == nil && row.TargetID == draft.ReporterID {
		return ErrCrewSelf
	}
	if err != nil {
		return fmt.Errorf("crew report: %w", err)
	}
	// A message once, a person again after the last time was settled
	var before bool
	if err := r.db.Get(&before, `SELECT EXISTS (SELECT 1 FROM crew_reports WHERE reporter_id = ? AND target_id = ? AND message_id = ? AND (message_id > 0 OR decided_at IS NULL))`,
		row.ReporterID, row.TargetID, row.MessageID); err != nil {
		return fmt.Errorf("crew report: %w", err)
	}
	if before {
		return ErrCrewReported
	}
	if _, err := r.db.NamedExec(`INSERT INTO crew_reports (id, reporter_id, target_id, target_kind, target_name, kind, channel_id, message_id, reason, note, quote, answer, created_at, sealed_files)
		VALUES (:id, :reporter_id, :target_id, :target_kind, :target_name, :kind, :channel_id, :message_id, :reason, :note, :quote, '', :created_at, :sealed_files)`, row); err != nil {
		return fmt.Errorf("crew report: %w", err)
	}
	return nil
}

func (r *CrewRepository) reportedMessage(draft CrewReportDraft, row *models.CrewReportCase) error {
	message, err := r.message(draft.MessageID)
	if err != nil {
		return err
	}
	access, err := r.Access(message.ChannelID, draft.ReporterID)
	if err != nil {
		return err
	}
	if message.ID < access.VisibleFrom || message.Deleted || message.AuthorKind == models.CrewAuthorSystem {
		return ErrCrewNotFound
	}
	if message.Sealed != nil {
		if !message.Sealed.Proves(message.ChannelID, message.AuthorID, message.ClientID, draft.Text, draft.Files, draft.Key) {
			return ErrCrewNoProof
		}
		message.Body, row.SealedFiles = draft.Text, draft.Files
	}
	row.Kind, row.MessageID, row.ChannelID, row.Quote = models.CrewReportMessage, message.ID, message.ChannelID, message.Body
	row.TargetID, row.TargetKind, row.TargetName = message.AuthorID, message.AuthorKind, message.AuthorName
	return nil
}

// reportedPerson takes only people the account knows, or who have written to it.
func (r *CrewRepository) reportedPerson(draft CrewReportDraft, row *models.CrewReportCase) error {
	row.Kind = models.CrewReportPerson
	if err := r.db.QueryRowx(`SELECT id, username FROM users WHERE id = ?`, draft.PersonID).Scan(&row.TargetID, &row.TargetName); err != nil {
		return err
	}
	if row.TargetID == draft.ReporterID {
		return nil
	}
	knows, err := r.Knows(draft.ReporterID, row.TargetID)
	if err == nil && !knows {
		err = r.db.Get(&knows, `SELECT EXISTS (SELECT 1 FROM crew_requests WHERE from_id = ? AND to_id = ?)`, row.TargetID, draft.ReporterID)
	}
	if err == nil && !knows {
		err = ErrCrewNotFound
	}
	return err
}

const crewReportColumns = `x.id, x.kind, x.reason, x.quote, x.decision, x.answer, x.created_at, x.decided_at`

// ReportsBy lists what an account has reported, the newest first.
func (r *CrewRepository) ReportsBy(userID string) ([]models.CrewReport, error) {
	list := []models.CrewReport{}
	if err := r.db.Select(&list, `SELECT `+crewReportColumns+`, x.target_name, x.seen FROM crew_reports x WHERE x.reporter_id = ? ORDER BY x.created_at DESC LIMIT 100`, userID); err != nil {
		return nil, fmt.Errorf("crew reports: %w", err)
	}
	return list, nil
}

// crewActed are the decisions with consequences for the one they are about.
const crewActed = `x.decision IN ('` + models.CrewDecisionRemoved + `', '` + models.CrewDecisionLocked + `', '` + models.CrewDecisionBoth + `')`

// ReportsAbout lists what was done because of an account, once for each message
// however many have reported it. It says nothing about who that was.
func (r *CrewRepository) ReportsAbout(userID string) ([]models.CrewReport, error) {
	list := []models.CrewReport{}
	if err := r.db.Select(&list, `SELECT `+crewReportColumns+`, x.target_seen AS seen FROM crew_reports x
		JOIN (SELECT MIN(x.id) AS id FROM crew_reports x WHERE x.target_id = ? AND `+crewActed+` GROUP BY x.message_id, x.decided_at) first ON first.id = x.id
		ORDER BY x.decided_at DESC LIMIT 100`, userID); err != nil {
		return nil, fmt.Errorf("crew reports about: %w", err)
	}
	// The words to the one who has reported it are not meant for this side
	for i := range list {
		list[i].Answer = ""
	}
	return list, nil
}

// ReportNews counts what an account finds in its list, and how much of it is an
// answer it has not looked at.
func (r *CrewRepository) ReportNews(userID string) (all, fresh int, err error) {
	err = r.db.QueryRowx(`SELECT a.n + b.n, a.fresh + b.fresh FROM
		(SELECT COUNT(*) AS n, COALESCE(SUM(decided_at IS NOT NULL AND seen = FALSE), 0) AS fresh FROM crew_reports WHERE reporter_id = ?) a,
		(SELECT COUNT(DISTINCT x.message_id, x.decided_at) AS n, COUNT(DISTINCT IF(x.target_seen, NULL, x.message_id), x.decided_at) AS fresh FROM crew_reports x WHERE x.target_id = ? AND `+crewActed+`) b`,
		userID, userID).Scan(&all, &fresh)
	if err != nil {
		err = fmt.Errorf("crew report news: %w", err)
	}
	return all, fresh, err
}

func (r *CrewRepository) SeeReports(userID string) error {
	for _, query := range []string{
		`UPDATE crew_reports SET seen = TRUE WHERE reporter_id = ? AND decided_at IS NOT NULL`,
		`UPDATE crew_reports SET target_seen = TRUE WHERE target_id = ? AND decided_at IS NOT NULL`,
	} {
		if _, err := r.db.Exec(query, userID); err != nil {
			return fmt.Errorf("crew see reports: %w", err)
		}
	}
	return nil
}

// ---- For the superadmin

func (r *CrewRepository) OpenReports() (n int, err error) {
	if err = r.db.Get(&n, `SELECT COUNT(*) FROM crew_reports WHERE decided_at IS NULL`); err != nil {
		err = fmt.Errorf("crew open reports: %w", err)
	}
	return n, err
}

const crewCaseQuery = `SELECT ` + crewReportColumns + `, x.target_name, x.seen, x.note, x.reporter_id, COALESCE(u.username, '') AS reporter_name, x.target_id, x.target_kind, x.sealed_files,
		x.channel_id, COALESCE(c.kind, '') AS channel_kind, COALESCE(c.name, '') AS channel_name, COALESCE(s.name, '') AS server_name, x.message_id,
		x.message_id > 0 AND (m.id IS NULL OR m.deleted_at IS NOT NULL) AS gone,
		(SELECT COUNT(*) FROM crew_reports o WHERE o.target_id = x.target_id AND o.id <> x.id AND o.decided_at IS NULL) AS open_too,
		(SELECT COUNT(DISTINCT o.message_id, o.decided_at) FROM crew_reports o WHERE o.target_id = x.target_id AND o.id <> x.id AND o.decision NOT IN ('', 'none')) AS earlier
	FROM crew_reports x LEFT JOIN users u ON u.id = x.reporter_id LEFT JOIN crew_channels c ON c.id = x.channel_id
		LEFT JOIN crew_servers s ON s.id = c.server_id LEFT JOIN crew_messages m ON m.id = x.message_id `

// Cases lists what waits for a decision, the oldest first, and what was settled last.
func (r *CrewRepository) Cases() (open, settled []models.CrewReportCase, err error) {
	open, settled = []models.CrewReportCase{}, []models.CrewReportCase{}
	if err = r.db.Select(&open, crewCaseQuery+`WHERE x.decided_at IS NULL ORDER BY x.created_at LIMIT 200`); err == nil {
		err = r.db.Select(&settled, crewCaseQuery+`WHERE x.decided_at IS NOT NULL ORDER BY x.decided_at DESC LIMIT 50`)
	}
	if err == nil {
		err = r.attachToCases(open)
	}
	if err != nil {
		return nil, nil, fmt.Errorf("crew cases: %w", err)
	}
	for i := range settled {
		settled[i].Images, settled[i].Files = []models.CrewImage{}, []models.CrewFile{}
	}
	return open, settled, nil
}

// Case reads one report.
func (r *CrewRepository) Case(id string) (models.CrewReportCase, error) {
	var found models.CrewReportCase
	err := r.db.Get(&found, crewCaseQuery+`WHERE x.id = ?`, id)
	if errors.Is(err, sql.ErrNoRows) {
		return found, ErrCrewNotFound
	}
	if err != nil {
		return found, fmt.Errorf("crew case: %w", err)
	}
	return found, nil
}

func (r *CrewRepository) attachToCases(cases []models.CrewReportCase) error {
	messages := []models.CrewMessage{}
	for i := range cases {
		cases[i].Images, cases[i].Files = []models.CrewImage{}, []models.CrewFile{}
		if cases[i].MessageID > 0 && !cases[i].Gone {
			messages = append(messages, models.CrewMessage{ID: cases[i].MessageID})
		}
	}
	// Several may have reported the same one
	slices.SortFunc(messages, func(a, b models.CrewMessage) int { return int(a.ID - b.ID) })
	messages = slices.CompactFunc(messages, func(a, b models.CrewMessage) bool { return a.ID == b.ID })
	if err := r.fillIn(messages, 0); err != nil {
		return err
	}
	for i := range cases {
		for _, m := range messages {
			if m.ID == cases[i].MessageID {
				cases[i].Images = m.Images
				if m.Files != nil {
					cases[i].Files = m.Files
				}
			}
		}
	}
	return nil
}

// Reported says whether a message waits for a decision. That opens this one
// message to the superadmin, also between two people: one of them has shown it.
func (r *CrewRepository) Reported(messageID int64) (reported bool, err error) {
	if err = r.db.Get(&reported, `SELECT EXISTS (SELECT 1 FROM crew_reports WHERE message_id = ? AND message_id > 0 AND decided_at IS NULL)`, messageID); err != nil {
		err = fmt.Errorf("crew reported: %w", err)
	}
	return reported, err
}

// Settle closes a report, together with those of others about the same message.
// Whoever is locked out has no further open reports about them as a person. It
// names who has to hear of it.
func (r *CrewRepository) Settle(report models.CrewReportCase, decision, answer string) (reporters []string, err error) {
	err = r.inTx("settle", func(tx *sqlx.Tx) error {
		same := `decided_at IS NULL AND target_id = ? AND (id = ? OR (message_id > 0 AND message_id = ?)`
		if decision == models.CrewDecisionLocked || decision == models.CrewDecisionBoth {
			same += ` OR message_id = 0`
		}
		same += `)`
		args := []any{report.TargetID, report.ID, report.MessageID}
		if err := tx.Select(&reporters, `SELECT DISTINCT reporter_id FROM crew_reports WHERE `+same+` FOR UPDATE`, args...); err != nil {
			return err
		}
		if len(reporters) == 0 {
			return ErrCrewNotFound // somebody else was faster, or another tab
		}
		// With the decision the keys of its attachments go too
		_, err := tx.Exec(`UPDATE crew_reports SET decision = ?, answer = ?, decided_at = ?, seen = FALSE, target_seen = FALSE, sealed_files = '' WHERE `+same,
			append([]any{decision, answer, time.Now()}, args...)...)
		return err
	})
	return reporters, err
}

// SweepReports forgets what was settled long ago.
func (r *CrewRepository) SweepReports(before time.Time) error {
	if _, err := r.db.Exec(`DELETE FROM crew_reports WHERE decided_at < ?`, before); err != nil {
		return fmt.Errorf("crew sweep reports: %w", err)
	}
	return nil
}
