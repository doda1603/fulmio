package models

import (
	"slices"
	"time"
)

const (
	// Longest text somebody can add to a report, and the operator to the answer
	CrewMaxReportNote = 500
	// A report that is settled stays this long, for both sides to look at
	CrewReportKeepDays = 90

	CrewReportMessage = "message"
	CrewReportPerson  = "person"
	CrewReportRequest = "request" // what a stranger has written along with a request

	CrewDecisionNone    = "none"    // nothing wrong with it
	CrewDecisionRemoved = "removed" // the message is deleted
	CrewDecisionLocked  = "locked"  // whoever wrote it may not use Crew any longer
	CrewDecisionBoth    = "both"

	// Push messages about reports. Not "crew-": those are closed as soon as nothing
	// of Crew waits anymore, see lib/pwa/notices.ts.
	CrewTagReport = "report-"
)

// CrewReportReasons are the ones to choose from, the sentences are in lib/crew/reports.ts.
var CrewReportReasons = []string{"insult", "threat", "sexual", "children", "violence", "spam", "illegal", "other"}

func IsCrewReportReason(reason string) bool { return slices.Contains(CrewReportReasons, reason) }

// CrewDecisionOf names what has been done about a report.
func CrewDecisionOf(removed, locked bool) string {
	switch {
	case removed && locked:
		return CrewDecisionBoth
	case removed:
		return CrewDecisionRemoved
	case locked:
		return CrewDecisionLocked
	}
	return CrewDecisionNone
}

// CrewReport is what the one who has reported something sees of it, and the one
// it is about once something was done. Neither learns who the other one is from it.
type CrewReport struct {
	ID         string    `json:"id" db:"id"`
	Kind       string    `json:"kind" db:"kind"`
	Reason     string    `json:"reason" db:"reason"`
	TargetName string    `json:"target_name,omitempty" db:"target_name"`
	Quote      string    `json:"quote" db:"quote"`
	Decision   string    `json:"decision" db:"decision"`
	Answer     string    `json:"answer" db:"answer"`
	CreatedAt  time.Time `json:"created_at" db:"created_at"`
	DecidedAt  NullTime  `json:"decided_at" db:"decided_at"`
	Seen       bool      `json:"seen" db:"seen"`
}

// CrewReportCase is a report as the superadmin gets it. The text is the one at
// the time of the report: changing or deleting the message does not help.
type CrewReportCase struct {
	CrewReport
	Note         string `json:"note" db:"note"`
	ReporterID   string `json:"-" db:"reporter_id"`
	ReporterName string `json:"reporter_name" db:"reporter_name"`
	TargetID     string `json:"target_id" db:"target_id"`
	TargetKind   string `json:"target_kind" db:"target_kind"`
	ChannelID    string `json:"channel_id" db:"channel_id"`
	ChannelKind  string `json:"channel_kind" db:"channel_kind"`
	ChannelName  string `json:"channel_name" db:"channel_name"`
	ServerName   string `json:"server_name" db:"server_name"`
	MessageID    int64  `json:"message_id" db:"message_id"`
	// Gone: the message has been deleted meanwhile
	Gone bool `json:"gone" db:"gone"`
	// Others have reported the same person as well, and what was done about it before
	OpenToo int `json:"open_too" db:"open_too"`
	Earlier int `json:"earlier" db:"earlier"`

	Locked bool        `json:"locked" db:"-"`
	Images []CrewImage `json:"images" db:"-"`
	Files  []CrewFile  `json:"files" db:"-"`
	// SealedFiles describes encrypted attachments, with their keys: the reporter
	// has handed them out. Only as long as the report is open.
	SealedFiles string `json:"sealed_files,omitempty" db:"sealed_files"`
}

// Acted says whether something was done about it.
func (r CrewReport) Acted() bool { return r.Decision != "" && r.Decision != CrewDecisionNone }
