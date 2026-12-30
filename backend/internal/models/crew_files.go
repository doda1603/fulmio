package models

import (
	"slices"
	"time"
)

// CrewKeepDays are the times a channel can choose from for its pictures and
// files. 0 keeps them until somebody deletes them, every channel begins with that.
var CrewKeepDays = []int{0, 30, 90, 365}

func ValidCrewKeep(days int) bool { return slices.Contains(CrewKeepDays, days) }

// CrewKeepGrace is what is left of the time for things that are already too
// old when somebody chooses a shorter one: enough for the others to save them.
const CrewKeepGrace = 7 * 24 * time.Hour

// CrewSystemKeep is followed by the number of days
const CrewSystemKeep = "keep:"

// Why an attachment is no longer there. The row stays, so that the message can
// say so.
const (
	CrewGoneExpired = "expired" // the channel did not want to keep it any longer
	CrewGoneRemoved = "removed" // somebody took it out of the message
)

// CrewRetryTrash is how long to wait after a file could not be deleted. It
// never gives up: the page has promised that the file is gone.
func CrewRetryTrash(tries int) time.Duration {
	return min(5*time.Minute<<min(max(tries, 0), 12), 24*time.Hour)
}

// CrewStoredFile is an attachment in a list, away from its message.
type CrewStoredFile struct {
	ID           string    `json:"id" db:"id"`
	ChannelID    string    `json:"channel_id" db:"channel_id"`
	MessageID    int64     `json:"message_id" db:"message_id"`
	UploaderID   string    `json:"uploader_id" db:"uploader_id"`
	UploaderName string    `json:"uploader_name" db:"uploader_name"`
	Name         string    `json:"name" db:"name"` // empty for a picture
	Mime         string    `json:"mime" db:"mime"`
	Width        int       `json:"width" db:"width"`
	Height       int       `json:"height" db:"height"`
	Size         int64     `json:"size" db:"size"`
	CreatedAt    time.Time `json:"created_at" db:"created_at"`
	// Readable: the account may still open it. Not in a channel it has left.
	Readable bool `json:"readable" db:"readable"`
	// Sealed: what it is only the text says that it came with. That is here too,
	// with what it takes to open it.
	Sealed   bool          `json:"sealed,omitempty" db:"sealed"`
	AuthorID string        `json:"author_id,omitempty" db:"author_id"`
	ClientID string        `json:"client_id,omitempty" db:"client_id"`
	Letter   *CrewEnvelope `json:"letter,omitempty" db:"letter"`
	CrewRecording
}

// CrewAmount counts attachments.
type CrewAmount struct {
	Count int64 `json:"count" db:"count"`
	Size  int64 `json:"size" db:"size"`
}
