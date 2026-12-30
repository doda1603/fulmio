package services

import (
	"slices"
	"sync"
	"testing"
	"time"

	"fulmio/backend/internal/i18n"
	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
)

type callLog struct {
	mu    sync.Mutex
	calls []models.CrewCall
}

// over waits until so many conversations are written down as ended.
func (l *callLog) over(t *testing.T, n int) []models.CrewCall {
	t.Helper()
	for range 200 {
		l.mu.Lock()
		ended := slices.DeleteFunc(slices.Clone(l.calls), func(c models.CrewCall) bool { return c.Ended.IsZero() })
		l.mu.Unlock()
		if len(ended) >= n {
			return ended
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatalf("%d conversations did not end: %+v", n, l.calls)
	return nil
}

func callTest() (*CrewVoice, *CrewHub, *callLog) {
	voice, hub, _ := voiceTest()
	log := &callLog{}
	voice.OnCall(func(call models.CrewCall) {
		log.mu.Lock()
		defer log.mu.Unlock()
		log.calls = append(log.calls, call)
	})
	return voice, hub, log
}

func inPair(id, user string) VoicePerson {
	p := person(id, user)
	p.Pair = true
	return p
}

func TestCrewCallsAreWrittenDown(t *testing.T) {
	voice, hub, log := callTest()
	anna, ben := hub.Join("anna"), hub.Join("ben")
	voice.Join(anna, "zwei", inPair("a1", "anna"), nil)
	if len(voice.Ages()) != 0 {
		t.Error("counts while it still rings")
	}
	voice.Join(ben, "zwei", inPair("b1", "ben"), nil)
	if _, counts := voice.Ages()["zwei"]; !counts {
		t.Error("answered, but nothing counts")
	}
	voice.Leave(ben, "zwei", "b1")
	call := log.over(t, 1)[0]
	if call.CallerID != "anna" || !slices.Equal(call.People, []string{"anna", "ben"}) || call.Answered.IsZero() || call.Line() != models.CrewSystemCall {
		t.Errorf("%+v", call)
	}
	log.mu.Lock()
	if len(log.calls) != 3 || log.calls[0].ID != call.ID || len(log.calls[0].People) != 1 {
		t.Errorf("begin, answer and end in this order: %+v", log.calls)
	}
	log.mu.Unlock()
	if voice.Going("zwei") {
		t.Error("goes on although both have hung up")
	}

	voice.Join(anna, "zwei", inPair("a2", "anna"), nil)
	voice.Leave(anna, "zwei", "a2")
	if missed := log.over(t, 2)[1]; missed.Line() != models.CrewSystemMissed || missed.ID == call.ID {
		t.Errorf("%+v", missed)
	}
}

func TestCrewCallMovesToAnotherDevice(t *testing.T) {
	voice, hub, log := callTest()
	phone, mac, ben := hub.Join("anna"), hub.Join("anna"), hub.Join("ben")
	voice.Join(phone, "zwei", inPair("a1", "anna"), nil)
	if first, _ := voice.Join(mac, "zwei", inPair("a2", "anna"), nil); first {
		t.Error("rings a second time")
	}
	voice.Join(ben, "zwei", inPair("b1", "ben"), nil)
	// Into another channel: there it begins, here Ben is left
	if first, _ := voice.Join(mac, "runde", person("a3", "anna"), nil); !first {
		t.Error("a new conversation has begun")
	}
	voice.Leave(ben, "zwei", "b1")
	if ended := log.over(t, 1); len(ended) != 1 || ended[0].ChannelID != "zwei" || len(ended[0].People) != 2 {
		t.Errorf("%+v", ended)
	}
	if !voice.Going("runde") {
		t.Error("the wrong one has ended")
	}
}

func TestCrewCallOutlivesTheServer(t *testing.T) {
	voice, hub, log := callTest()
	began := time.Now().Add(-10 * time.Minute)
	before := &models.CrewCall{ID: "x", ChannelID: "zwei", CallerID: "ben", Pair: true, Server: "old", Started: began, Answered: began, People: []string{"ben", "anna"}}
	anna, ben := hub.Join("anna"), hub.Join("ben")
	if first, _ := voice.Join(anna, "zwei", inPair("a1", "anna"), before); first {
		t.Error("rings again after a restart")
	}
	voice.Join(ben, "zwei", inPair("b1", "ben"), nil)
	if age := voice.Ages()["zwei"]; age < (10 * time.Minute).Milliseconds() {
		t.Errorf("began to count anew: %d", age)
	}
	server, ids := voice.CallIDs()
	if !slices.Equal(ids, []string{"x"}) {
		t.Errorf("%v", ids)
	}
	voice.Leave(anna, "zwei", "a1")
	if call := log.over(t, 1)[0]; call.ID != "x" || call.CallerID != "ben" || call.Server != server || call.Seconds() < 600 {
		t.Errorf("%+v", call)
	}
	// Hung up and called again at once: the one before is not in the database as over yet
	again := &models.CrewCall{ID: "x", ChannelID: "zwei", Server: server, Started: began}
	if first, _ := voice.Join(anna, "zwei", inPair("a2", "anna"), again); !first {
		t.Error("a new call goes on with one that is over")
	}
}

type callStore struct {
	seen []string
	lost []models.CrewCall
}

func (s *callStore) SeeCalls(_ string, ids []string, _ time.Time) error {
	s.seen = ids
	return nil
}
func (s *callStore) LostCalls(time.Time) ([]models.CrewCall, error) { return s.lost, nil }

func TestCrewCallsWithoutAServer(t *testing.T) {
	voice, hub, log := callTest()
	voice.Join(hub.Join("anna"), "c", person("a1", "anna"), nil)
	_, ids := voice.CallIDs()
	seen := time.Now().Add(-5 * time.Minute)
	store := &callStore{lost: []models.CrewCall{{ID: "gone", Server: "old", Ended: seen}, {ID: ids[0], Ended: seen}}}
	voice.WatchCalls(store, time.Now())
	if !slices.Equal(store.seen, ids) {
		t.Errorf("%v", store.seen)
	}
	if ended := log.over(t, 1); len(ended) != 1 || ended[0].ID != "gone" || !ended[0].Ended.Equal(seen) {
		t.Errorf("%+v", ended)
	}
}

func TestCrewMissedCallPush(t *testing.T) {
	german := i18n.In("de")
	channel := models.CrewChannel{ID: "c", Kind: models.CrewKindDirect}
	sent := repository.CrewSent{Channel: channel, Message: models.CrewMessage{ID: 7, AuthorID: "anna", AuthorName: "Anna", AuthorKind: models.CrewAuthorSystem, Body: models.CrewSystemMissed},
		Members: []repository.CrewReader{{UserID: "anna", Notify: models.CrewNotifyAll}, {UserID: "ben", Notify: models.CrewNotifyAll}}}
	payload := crewPushPayload(german, sent, "", false)
	if payload.Title != "Anna" || payload.Body != "Verpasster Anruf" || payload.Tag != models.CrewTagVoice+"c" {
		t.Errorf("it takes the place of the message that it rings: %+v", payload)
	}
	if targets := crewPushTargets(sent); !slices.Equal(targets, []string{"ben"}) {
		t.Errorf("%v", targets)
	}
	sent.Deaf = map[string]bool{"ben": true}
	if targets := crewPushTargets(sent); len(targets) != 0 {
		t.Errorf("rings for somebody who has blocked the caller: %v", targets)
	}
}
