package models

import (
	"encoding/json"
	"strings"
	"testing"
)

var wave = strings.Repeat("0123456789abcdef", 4)

func TestCrewRecordingValid(t *testing.T) {
	for _, good := range []CrewRecording{{700, wave}, {42_000, wave}, {600_000, wave}, {604_000, wave}} {
		if !good.Valid() {
			t.Errorf("%+v", good)
		}
	}
	for _, bad := range []CrewRecording{{0, wave}, {-5, wave}, {700_000, wave}, {42_000, ""}, {42_000, wave[1:]}, {42_000, wave + "0"}, {42_000, strings.ToUpper(wave)}, {42_000, wave[1:] + "\n"}} {
		if bad.Valid() {
			t.Errorf("%+v", bad)
		}
	}
}

func TestCrewRecordingClock(t *testing.T) {
	for ms, want := range map[int]string{300: "0:01", 1_000: "0:01", 1_600: "0:02", 42_000: "0:42", 59_700: "1:00", 65_000: "1:05", 600_000: "10:00"} {
		if got := (CrewRecording{LengthMS: ms}).Clock(); got != want {
			t.Errorf("%d: %s, want %s", ms, got, want)
		}
	}
}

func TestCrewRecordingNameGoesByTheContent(t *testing.T) {
	mp4, webm := []byte("\x00\x00\x00\x24ftypisom\x00\x00\x02\x00"), []byte("\x1a\x45\xdf\xa3\x9f\x42\x86\x81")
	for _, c := range []struct {
		name string
		head []byte
		want string
	}{
		{"Sprachnachricht.m4a", mp4, "Sprachnachricht.m4a"},
		{"Sprachnachricht.m4a", webm, "Sprachnachricht.webm"},
		{"Voice message", mp4, "Voice message.m4a"},
		{"rechnung.pdf.exe", mp4, "rechnung.pdf.m4a"},
		{"", webm, "Datei.webm"},
		{"seite.html", []byte("<!doctype html>"), ""},
		{"kurz.m4a", []byte("ftyp"), ""},
		{"leer.m4a", nil, ""},
	} {
		if got := CrewRecordingName(c.name, c.head); got != c.want {
			t.Errorf("%q: %q, want %q", c.name, got, c.want)
		}
	}
}

// Older apps and every other file: nothing of it shows up.
func TestCrewRecordingInAnAnswer(t *testing.T) {
	plain, _ := json.Marshal(CrewFile{ID: "a", Name: "plan.pdf", Size: 3})
	if strings.Contains(string(plain), "wave") || strings.Contains(string(plain), "length") {
		t.Error(string(plain))
	}
	spoken, _ := json.Marshal(CrewFile{ID: "a", Name: "Sprachnachricht.m4a", Size: 3, CrewRecording: CrewRecording{42_000, wave}})
	if !strings.Contains(string(spoken), `"length_ms":42000,"wave":"0123`) {
		t.Error(string(spoken))
	}
	message := CrewMessage{Files: []CrewFile{{CrewRecording: CrewRecording{42_000, wave}}}}
	if !message.OnlyRecording() {
		t.Error("only a voice message")
	}
	message.Body = "Hör mal"
	if message.OnlyRecording() || (CrewMessage{Files: []CrewFile{{Name: "plan.pdf"}}}).OnlyRecording() || (CrewMessage{}).OnlyRecording() {
		t.Error("there is something to read")
	}
}
