package models

import (
	"database/sql"
	"strings"
	"testing"
	"time"
)

func TestCrewJobNext(t *testing.T) {
	zone := CrewZone()
	at := func(text string) time.Time {
		day, err := time.ParseInLocation("2006-01-02 15:04", text, zone)
		if err != nil {
			t.Fatal(err)
		}
		return day
	}
	const monday, sunday, everyDay = 1, 1 << 6, 127
	for _, test := range []struct {
		name  string
		job   CrewJob
		after string
		want  string
	}{
		{"later today", CrewJob{Days: everyDay, RunTime: "20:00"}, "2026-12-27 19:00", "2026-12-27 20:00"},
		{"not twice in the same minute", CrewJob{Days: everyDay, RunTime: "20:00"}, "2026-12-27 20:00", "2026-12-28 20:00"},
		{"next Monday", CrewJob{Days: monday, RunTime: "07:30"}, "2026-12-28 08:00", "2027-01-04 07:30"},
		{"Sunday is the last day", CrewJob{Days: sunday, RunTime: "18:00"}, "2026-12-26 12:00", "2026-12-27 18:00"},
		{"same clock after the change to summer time", CrewJob{Days: everyDay, RunTime: "08:00"}, "2027-03-27 09:00", "2027-03-28 08:00"},
		{"once", CrewJob{RunTime: "09:15", RunDate: "2027-01-05"}, "2026-12-27 19:00", "2027-01-05 09:15"},
		{"once and over", CrewJob{RunTime: "09:15", RunDate: "2026-12-01"}, "2026-12-27 19:00", ""},
		{"without a time", CrewJob{Days: everyDay}, "2026-12-27 19:00", ""},
	} {
		next, ok := test.job.Next(at(test.after))
		if test.want == "" {
			if ok {
				t.Errorf("%s: got %v", test.name, next)
			}
			continue
		}
		if !ok || !next.Equal(at(test.want)) {
			t.Errorf("%s: got %v, want %s", test.name, next, test.want)
		}
	}
}

func TestCrewDayIsGerman(t *testing.T) {
	if day := CrewDay(time.Date(2026, 12, 27, 23, 30, 0, 0, time.UTC)); day != "2026-12-28" {
		t.Errorf("got %s", day)
	}
}

func TestCrewPersonaFor(t *testing.T) {
	agent := CrewAgent{PersonaText: "ruhig"}
	own := &CrewChannelAgent{PersonaText: "wie ein Pirat", PersonaName: "Käpt'n Blau"}
	if p := CrewPersonaFor(agent, own); p.Text != "wie ein Pirat" || p.Name != "Käpt'n Blau" {
		t.Errorf("the channel has its own: %+v", p)
	}
	if p := CrewPersonaFor(agent, &CrewChannelAgent{}); p.Text != "ruhig" {
		t.Errorf("an empty one falls back: %+v", p)
	}
	agent.PersonaLocked = true
	if p := CrewPersonaFor(agent, own); p.Text != "ruhig" || p.Name != "" {
		t.Errorf("a locked agent was changed: %+v", p)
	}
	if _, ok := CleanCrewPersona(CrewPersona{Text: strings.Repeat("x", CrewMaxPersona+1)}); ok {
		t.Error("a persona that is too long passes")
	}
}

func TestCrewAutoLimit(t *testing.T) {
	agent := CrewAgent{AutoDaily: 10}
	if CrewAutoLimit(agent, nil) != 10 || CrewAutoLimit(agent, &CrewChannelAgent{}) != 10 {
		t.Error("without an own number the agent's counts")
	}
	if CrewAutoLimit(agent, &CrewChannelAgent{AutoDaily: sql.NullInt64{Valid: true}}) != 0 {
		t.Error("0 has to mean none, not the standard")
	}
}

func TestValidCrewAgentName(t *testing.T) {
	for name, want := range map[string]bool{"Assistent": true, "Köchin_2": true, "A": false, "Zwei Worte": false, "a-b": false, "": false, strings.Repeat("a", 25): false} {
		if ValidCrewAgentName(name) != want {
			t.Errorf("%q: want %v", name, want)
		}
	}
	agents := []CrewAgent{{ID: "1", Name: "Köchin"}, {ID: "2", Name: "Koch"}}
	if got := CrewAgentsNamed("@köchin, was gibt es?", agents); len(got) != 1 || got[0] != "1" {
		t.Errorf("got %v", got)
	}
}
