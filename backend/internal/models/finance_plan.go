package models

import (
	"encoding/json"
	"errors"
	"slices"
	"time"

	"fulmio/backend/internal/i18n"
)

// A finance plan (module Finanzplan) is one encrypted document that one or
// more accounts share. The browser encrypts it with a random data key, and
// every member has that key wrapped with their account key (account_key.go).
// The server stores and returns all of it without being able to read it.

// FinancePlanMaxData caps the stored envelope. Request bodies are limited to
// 1 MB, the envelope travels inside a small JSON object.
const FinancePlanMaxData = 900_000

// Earlier states (versions) of a plan: the state before each editing session
// and before each save by someone else, kept for FinancePlanVersionDays and at
// most FinancePlanVersionMax per plan.
const (
	FinancePlanVersionDays = 30
	FinancePlanVersionMax  = 100
	// Saves of one person less than this apart belong to the same session.
	FinancePlanSessionGap = 15 * time.Minute
	// A long session still keeps one state per this interval.
	FinancePlanCheckpointEvery = time.Hour
)

var (
	// ErrFinancePlanConflict means someone saved a newer version in the meantime.
	ErrFinancePlanConflict = errors.New("finance plan: version conflict")
	// ErrFinancePlanTaken means the user already belongs to another plan.
	ErrFinancePlanTaken = errors.New("finance plan: user already belongs to a plan")
	// ErrFinancePlanBadData means the envelope is not one the app writes.
	ErrFinancePlanBadData = errors.New("finance plan: not an encrypted envelope")
	// ErrFinancePlanMoved means the save names a plan the user no longer
	// belongs to: an admin moved them to another plan or took them out.
	ErrFinancePlanMoved = errors.New("finance plan: user belongs to another plan now")
)

type FinancePlan struct {
	ID            string     `json:"id" db:"id"`
	Name          string     `json:"name" db:"name"`
	Icon          string     `json:"icon" db:"icon"`
	Data          *string    `json:"data" db:"data"`
	Version       int        `json:"version" db:"version"`
	DataUpdatedAt *time.Time `json:"data_updated_at" db:"data_updated_at"`
	DataUpdatedBy *string    `json:"data_updated_by" db:"data_updated_by"`
	CreatedBy     string     `json:"created_by" db:"created_by"`
	CreatedAt     time.Time  `json:"created_at" db:"created_at"`
	UpdatedAt     time.Time  `json:"updated_at" db:"updated_at"`
}

type FinancePlanMember struct {
	PlanID   string    `json:"-" db:"plan_id"`
	UserID   string    `json:"user_id" db:"user_id"`
	Username string    `json:"username" db:"username"`
	JoinedAt time.Time `json:"joined_at" db:"joined_at"`
	// HasKey: their Fulmio password opens the plan. Without it they need a code from another member once.
	HasKey bool `json:"has_key" db:"has_key"`
}

// FinanceKey is the data key of a plan, wrapped with the account key of one member.
type FinanceKey struct {
	// KeyID is the account key, DataID the data key in there
	KeyID  string `json:"key_id" db:"key_id"`
	DataID string `json:"data_id" db:"data_id"`
	IV     string `json:"iv" db:"iv"`
	WK     string `json:"wk" db:"wk"`
}

func (k *FinanceKey) Valid() bool {
	return k != nil && isHex(k.KeyID, 32) && isHex(k.DataID, 32) && b64Length(k.IV) == 12 && b64Length(k.WK) == 32+16
}

// FinanceKeyRequest brings a wrapped data key. Proof shows that the device has
// the account key: a stolen session must not lock anybody out of their plan.
type FinanceKeyRequest struct {
	FinanceKey
	Proof string `json:"proof"`
}

// FinancePass lets one more member in: the data key, wrapped with a code that
// a member shows them. The server never sees the code.
type FinancePass struct {
	Iter int    `json:"iter"`
	Salt string `json:"salt"`
	IV   string `json:"iv"`
	WK   string `json:"wk"`
}

func (p *FinancePass) Valid() bool {
	return p != nil && p.Iter >= PasswordRounds && p.Iter <= 10*PasswordRounds && b64Length(p.Salt) == 16 && b64Length(p.IV) == 12 && b64Length(p.WK) == 32+16
}

// FinancePassDays is how long such a code is good for.
const FinancePassDays = 7

// FinancePlanView is what a member gets: the envelope plus who shares it.
type FinancePlanView struct {
	ID            string              `json:"id"`
	Name          string              `json:"name"`
	Data          *string             `json:"data"`
	Version       int                 `json:"version"`
	DataUpdatedAt *time.Time          `json:"data_updated_at"`
	DataUpdatedBy *string             `json:"data_updated_by"`
	Members       []FinancePlanMember `json:"members"`
	// Key is the data key for this member, nil if they do not have it yet. Pass only comes then, if there is a code for them.
	Key  *FinanceKey  `json:"key"`
	Pass *FinancePass `json:"pass,omitempty"`
}

// FinancePlanDigest is the dashboard card: whether there is a plan, when it
// last changed and who shares it. No envelope: the card reads the figures from
// the copy on the device, if the plan was unlocked there.
type FinancePlanDigest struct {
	ID            string     `json:"id"`
	HasData       bool       `json:"has_data"`
	Version       int        `json:"version"`
	DataUpdatedAt *time.Time `json:"data_updated_at"`
	// UpdatedBy names whoever saved last, if it was another member.
	UpdatedBy string `json:"updated_by,omitempty"`
	// Partners are the other members, by username.
	Partners []string `json:"partners"`
}

// FinancePlanAdminView never carries the envelope, only names and sizes.
type FinancePlanAdminView struct {
	ID            string              `json:"id" db:"id"`
	Name          string              `json:"name" db:"name"`
	Icon          string              `json:"icon" db:"icon"`
	Version       int                 `json:"version" db:"version"`
	DataBytes     int                 `json:"data_bytes" db:"data_bytes"`
	DataUpdatedAt *time.Time          `json:"data_updated_at" db:"data_updated_at"`
	CreatedAt     time.Time           `json:"created_at" db:"created_at"`
	Members       []FinancePlanMember `json:"members" db:"-"`
}

// FinancePlanVersion is an earlier state of a plan, without its envelope.
type FinancePlanVersion struct {
	Version int `json:"version" db:"version"`
	// When and by whom this state was saved; nil for the daily backups from
	// before versions existed, which only know the day they were replaced.
	SavedAt     *time.Time `json:"saved_at" db:"saved_at"`
	SavedBy     *string    `json:"saved_by" db:"saved_by"`
	SavedByName *string    `json:"saved_by_name" db:"saved_by_name"`
	ReplacedAt  time.Time  `json:"replaced_at" db:"replaced_at"`
	Bytes       int        `json:"bytes" db:"bytes"`
}

type SaveFinancePlanRequest struct {
	Data        string `json:"data" binding:"required"`
	BaseVersion int    `json:"base_version"`
	// PlanID is the plan the app has open, empty before its first save. A save
	// for a plan the user no longer belongs to is refused (ErrFinancePlanMoved).
	PlanID string `json:"plan_id"`
	// Checkpoint keeps the replaced state as a version in any case: the app
	// sets it when restoring, importing or resetting.
	Checkpoint bool `json:"checkpoint"`
	// Key comes along if this member does not have the data key on the server yet.
	Key *FinanceKeyRequest `json:"key"`
}

// KeepFinanceVersion decides whether the state a save replaces is kept as a
// version. Kept are the state before each editing session and before each
// save by someone else; the in-between states of one person's session are
// skipped, except one per FinancePlanCheckpointEvery. prevBy and prevAt
// describe the replaced state, lastKept is when the newest version was kept.
func KeepFinanceVersion(prevBy *string, prevAt *time.Time, userID string, lastKept *time.Time, now time.Time, checkpoint bool) bool {
	if checkpoint || prevBy == nil || prevAt == nil || *prevBy != userID {
		return true
	}
	if now.Sub(*prevAt) >= FinancePlanSessionGap {
		return true
	}
	return lastKept == nil || now.Sub(*lastKept) >= FinancePlanCheckpointEvery
}

type CreateFinancePlanRequest struct {
	Name      string   `json:"name"`
	Icon      string   `json:"icon"`
	MemberIDs []string `json:"member_ids"`
}

type UpdateFinancePlanRequest struct {
	Name *string `json:"name"`
	Icon *string `json:"icon"`
}

type AddFinancePlanMemberRequest struct {
	UserID string `json:"user_id" binding:"required"`
}

// financeEnvelope is the outer shape the app writes. The server only checks
// that it looks like ciphertext, so nobody stores a readable plan by mistake.
//
//   - v1 (until December 2026): the plan is encrypted with the key from the
//     Finanzplan password: {v, kdf, iter, salt, iv, ct, z?}.
//   - v2: the plan is encrypted with a random data key. Every member has it
//     wrapped with their account key (FinanceKey). Until December 30, 2026 the
//     envelope carried it wrapped by a Finanzplan password and a recovery
//     code: {v, kdf, keys: [{type, iter, salt, iv, wk}], iv, ct, z?}. The
//     password goes once every member has a FinanceKey, the code stays valid.
type financeEnvelope struct {
	V    int              `json:"v"`
	KDF  string           `json:"kdf"`
	Iter int              `json:"iter"`
	Salt string           `json:"salt"`
	Keys []financeKeySlot `json:"keys"`
	IV   string           `json:"iv"`
	CT   string           `json:"ct"`
}

type financeKeySlot struct {
	Type string `json:"type"`
	Iter int    `json:"iter"`
	Salt string `json:"salt"`
	IV   string `json:"iv"`
	WK   string `json:"wk"`
}

// FinanceEnvelopeMaxKeys caps the key slots of a v2 envelope.
const FinanceEnvelopeMaxKeys = 4

const financeMinIter = 100_000

// ValidateFinanceEnvelope accepts only what the app's encryption produces.
func ValidateFinanceEnvelope(data string) error {
	if len(data) == 0 || len(data) > FinancePlanMaxData {
		return ErrFinancePlanBadData
	}
	var env financeEnvelope
	if err := json.Unmarshal([]byte(data), &env); err != nil {
		return ErrFinancePlanBadData
	}
	if env.KDF != "PBKDF2-SHA256" || env.IV == "" || env.CT == "" {
		return ErrFinancePlanBadData
	}
	switch env.V {
	case 1:
		if env.Iter < financeMinIter || env.Salt == "" {
			return ErrFinancePlanBadData
		}
	case 2:
		if env.Keys == nil || len(env.Keys) > FinanceEnvelopeMaxKeys {
			return ErrFinancePlanBadData
		}
		for _, k := range env.Keys {
			if (k.Type != "password" && k.Type != "recovery") || k.Iter < financeMinIter || k.Salt == "" || k.IV == "" || k.WK == "" {
				return ErrFinancePlanBadData
			}
		}
	default:
		return ErrFinancePlanBadData
	}
	return nil
}

// FinanceEnvelopeOpens says whether a Finanzplan password from before opens the
// envelope. If not, whoever saves it needs a FinanceKey, otherwise nobody could.
func FinanceEnvelopeOpens(data string) bool {
	var env financeEnvelope
	if json.Unmarshal([]byte(data), &env) != nil {
		return false
	}
	return env.V == 1 || slices.ContainsFunc(env.Keys, func(k financeKeySlot) bool { return k.Type == "password" })
}

// FinanceReminder is the monthly push to close the month in the Finanzplan
// (Monatsabschluss). The server only knows when to remind, nothing of the plan.
type FinanceReminder struct {
	UserID  string `json:"-" db:"user_id"`
	Enabled bool   `json:"enabled" db:"enabled"`
	// Day of the month, 1 to FinanceReminderMaxDay (every month has it), device time zone.
	Day int `json:"day" db:"day_of_month"`
	// At is the time of day, HH:MM.
	At string `json:"at" db:"remind_at"`
	// SentMonth is the local month (YYYY-MM) of the last reminder: a restart sends nothing twice.
	SentMonth string    `json:"-" db:"sent_month"`
	UpdatedAt time.Time `json:"updated_at" db:"updated_at"`
}

const (
	FinanceReminderMaxDay = 28
	// A reminder missed at its minute (restart, deploy) still goes out within this window.
	FinanceReminderWindow = 3 * time.Hour
)

func DefaultFinanceReminder(userID string) FinanceReminder {
	return FinanceReminder{UserID: userID, Day: 1, At: "09:00"}
}

func (r FinanceReminder) Validate() error {
	if r.Day < 1 || r.Day > FinanceReminderMaxDay {
		return errors.New(i18n.Mark("Der Tag muss zwischen 1 und 28 liegen"))
	}
	if _, ok := ParseClock(r.At); !ok {
		return errors.New(i18n.Mark("Die Uhrzeit muss die Form HH:MM haben"))
	}
	return nil
}

// Due says whether the reminder goes out at this local time: on its day, from
// its time on and within FinanceReminderWindow, once a month.
func (r FinanceReminder) Due(local time.Time) bool {
	if !r.Enabled || local.Day() != r.Day || r.SentMonth == local.Format("2006-01") {
		return false
	}
	at, ok := ParseClock(r.At)
	if !ok {
		return false
	}
	since := time.Duration(local.Hour()*60+local.Minute()-at) * time.Minute
	return since >= 0 && since < FinanceReminderWindow
}
