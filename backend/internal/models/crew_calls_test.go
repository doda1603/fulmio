package models

import (
	"testing"
	"time"
)

func TestCrewCallCounts(t *testing.T) {
	start := time.Date(2026, 12, 30, 14, 0, 0, 0, time.UTC)
	at := func(seconds int) time.Time { return start.Add(time.Duration(seconds) * time.Second) }

	for _, test := range []struct {
		name    string
		pair    bool
		others  map[string]int // who comes, and after how many seconds
		ends    int
		line    string
		seconds int
		worth   bool
	}{
		{"nobody picks up", true, nil, 25, CrewSystemMissed, 25, true},
		{"hung up at once, it still rang", true, nil, 1, CrewSystemMissed, 1, true},
		{"counts from when it was answered", true, map[string]int{"ben": 20}, 140, CrewSystemCall, 120, true},
		{"a voice channel counts from the first", false, map[string]int{"ben": 20}, 140, CrewSystemCall, 140, true},
		{"alone for a while", false, nil, 180, CrewSystemCall, 180, true},
		{"only looked in", false, nil, 3, CrewSystemCall, 3, false},
		{"short, but together", false, map[string]int{"ben": 1}, 3, CrewSystemCall, 3, true},
	} {
		call := CrewCall{Pair: test.pair, Started: start}
		call.Came("anna", start)
		for name, after := range test.others {
			call.Came(name, at(after))
		}
		call.Ended = at(test.ends)
		if call.Line() != test.line || call.Seconds() != test.seconds || call.Worth() != test.worth {
			t.Errorf("%s: %s, %d s, worth %v", test.name, call.Line(), call.Seconds(), call.Worth())
		}
		if !IsCrewCall(call.Line()) {
			t.Errorf("%s: not known as a call", test.name)
		}
	}
	if IsCrewCall(CrewSystemJoined) || IsCrewCall("") {
		t.Error("other lines are no calls")
	}
}

func TestCrewCallComingBack(t *testing.T) {
	start := time.Now()
	call := CrewCall{Pair: true, Started: start}
	if !call.Came("anna", start) || !call.Since().IsZero() {
		t.Error("it rings, nothing to count yet")
	}
	if call.Came("anna", start.Add(time.Second)) || !call.Answered.IsZero() {
		t.Error("nobody answers their own call with a second device")
	}
	answered := start.Add(5 * time.Second)
	call.Came("ben", answered)
	call.Came("ben", start.Add(time.Minute))
	if !call.Since().Equal(answered) || len(call.People) != 2 {
		t.Errorf("%+v", call)
	}
}
