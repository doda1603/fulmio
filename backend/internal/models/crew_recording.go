package models

import (
	"bytes"
	"fmt"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

// CrewRecording makes a file a voice message. Both values come from the device
// that has recorded it: many browsers leave the length out of the file itself.
type CrewRecording struct {
	// LengthMS is 0 for every other file
	LengthMS int `json:"length_ms,omitempty" db:"length_ms"`
	// Wave is how loud it is over its length, 64 bars from 0 to f. Empty once the file is gone.
	Wave string `json:"wave,omitempty" db:"wave"`
}

// CrewMaxRecording is how long one may be. The app stops there by itself (lib/crew/recording.ts).
const CrewMaxRecording = 10 * time.Minute

var crewWave = regexp.MustCompile(`^[0-9a-f]{64}$`)

func (r CrewRecording) IsRecording() bool { return r.LengthMS > 0 }

func (r CrewRecording) Valid() bool {
	// The last second takes a moment to be written
	return r.LengthMS > 0 && r.LengthMS <= int((CrewMaxRecording+5*time.Second)/time.Millisecond) && crewWave.MatchString(r.Wave)
}

// Clock is the length as on a player, "0:42".
func (r CrewRecording) Clock() string {
	seconds := max(1, (r.LengthMS+500)/1000)
	return fmt.Sprintf("%d:%02d", seconds/60, seconds%60)
}

// CrewRecordingName gives a voice message the ending that fits its content, or
// "" if it is neither of the two that apps record. The name is what an app
// shows that does not know voice messages yet.
func CrewRecordingName(name string, head []byte) string {
	ending := ""
	switch {
	case len(head) >= 8 && bytes.Equal(head[4:8], []byte("ftyp")):
		ending = ".m4a"
	case bytes.HasPrefix(head, []byte{0x1a, 0x45, 0xdf, 0xa3}):
		ending = ".webm"
	default:
		return ""
	}
	name = CleanCrewFileName(name)
	return CleanCrewFileName(strings.TrimSuffix(name, filepath.Ext(name)) + ending)
}
