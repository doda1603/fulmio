package services

import (
	"encoding/json"
	"errors"
	"slices"
	"testing"
	"time"
)

type typingStore struct {
	audience []string
	direct   bool
	err      error
	asked    int
}

func (s *typingStore) TypingAudience(string, string) ([]string, bool, error) {
	s.asked++
	return s.audience, s.direct, s.err
}

// typed reads what has arrived at a device: "haus+" for somebody who is writing there, "haus-" for the end of it.
func typed(t *testing.T, client *CrewClient) string {
	t.Helper()
	all := ""
	for received(client) > 0 {
		var event crewTypingEvent
		if err := json.Unmarshal(<-client.out, &event); err != nil {
			t.Fatal(err)
		}
		if event.Type != "typing" || event.UserID != "anna" || event.Name != "Anna" {
			t.Errorf("%+v", event)
		}
		all += event.Channel + map[bool]string{true: "+", false: "-"}[event.On]
	}
	return all
}

func TestCrewTypingReachesOnlyWhoLooks(t *testing.T) {
	hub, store := NewCrewHub(), &typingStore{audience: []string{"ben", "eva"}}
	here, elsewhere, eva, stranger := hub.Join("ben"), hub.Join("ben"), hub.Join("eva"), hub.Join("max")
	hub.Look(here, "haus")
	hub.Look(elsewhere, "garten")
	hub.Look(stranger, "haus")
	typist, now := NewCrewTypist(hub, store, "anna", "Anna"), time.Now()

	typist.Say("haus", true, false, now)
	if a, b, c, d := typed(t, here), typed(t, elsewhere), typed(t, eva), typed(t, stranger); a != "haus+" || b+c+d != "" {
		t.Errorf("here %q, elsewhere %q, not looking %q, no member %q", a, b, c, d)
	}
	// Whoever opens the channel meanwhile learns of it with the next time
	hub.Look(eva, "haus")
	typist.Say("haus", true, false, now.Add(3*time.Second))
	typist.Say("haus", false, false, now.Add(4*time.Second))
	typist.Say("haus", false, false, now.Add(4*time.Second))
	if got := typed(t, eva); got != "haus+haus-" {
		t.Error(got)
	}
	hub.Look(here, "")
	typist.Say("haus", true, false, now.Add(9*time.Second))
	if got := typed(t, here); got != "haus+haus-" {
		t.Errorf("closed the channel and still hears of it: %q", got)
	}
}

func TestCrewTypingBetweenTwoPeople(t *testing.T) {
	hub, store := NewCrewHub(), &typingStore{audience: []string{"ben"}, direct: true}
	phone, mac := hub.Join("ben"), hub.Join("ben")
	hub.Look(mac, "garten")
	typist := NewCrewTypist(hub, store, "anna", "Anna")
	typist.Say("paar", true, false, time.Now())
	// The connection is gone
	typist.Stop()
	if a, b := typed(t, phone), typed(t, mac); a != "paar+paar-" || b != a {
		t.Errorf("it shows in the list as well: %q %q", a, b)
	}
}

func TestCrewTypingMovesOn(t *testing.T) {
	hub, store := NewCrewHub(), &typingStore{audience: []string{"ben"}, direct: true}
	ben, now := hub.Join("ben"), time.Now()
	typist := NewCrewTypist(hub, store, "anna", "Anna")
	typist.Say("a", true, false, now)
	typist.Say("b", false, false, now)
	typist.Say("b", true, false, now.Add(time.Second))
	if got := typed(t, ben); got != "a+a-b+" {
		t.Error(got)
	}
}

func TestCrewTypingOrRecording(t *testing.T) {
	hub, store := NewCrewHub(), &typingStore{audience: []string{"ben"}, direct: true}
	ben, now := hub.Join("ben"), time.Now()
	typist := NewCrewTypist(hub, store, "anna", "Anna")
	voices := []bool{}
	typist.Say("a", true, false, now)
	typist.Say("a", true, true, now.Add(time.Second))
	typist.Stop()
	for received(ben) > 0 {
		var event crewTypingEvent
		if err := json.Unmarshal(<-ben.out, &event); err != nil {
			t.Fatal(err)
		}
		voices = append(voices, event.Voice)
	}
	if !slices.Equal(voices, []bool{false, true, false}) {
		t.Error(voices)
	}
}

func TestCrewTypingHasLimits(t *testing.T) {
	hub, store := NewCrewHub(), &typingStore{audience: []string{"ben"}, direct: true}
	ben, now := hub.Join("ben"), time.Now()
	typist := NewCrewTypist(hub, store, "anna", "Anna")
	for i := range 300 {
		typist.Say("a", i%2 == 0, false, now.Add(time.Duration(i)*time.Millisecond))
	}
	if store.asked != 1 || received(ben) != 2 {
		t.Errorf("asked the database %d times, sent %d", store.asked, received(ben))
	}
	typist.Say("", true, false, now.Add(time.Minute))
	store.err = errors.New("gone")
	typist.Say("a", true, false, now.Add(2*time.Minute))
	if store.asked != 2 || received(ben) != 2 {
		t.Errorf("asked %d, sent %d", store.asked, received(ben))
	}
}

func TestCrewTypingCutsNobodyOff(t *testing.T) {
	hub := NewCrewHub()
	slow := hub.Join("ben")
	for range crewClientBuffer * 3 {
		hub.Offer([]string{"ben"}, "", "x")
	}
	select {
	case <-slow.Done():
		t.Error("lost its connection because somebody is writing")
	default:
	}
	if received(slow) != crewClientBuffer/2 {
		t.Errorf("no room is left for messages: %d", received(slow))
	}
}
