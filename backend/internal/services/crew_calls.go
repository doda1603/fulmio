package services

import (
	"log"
	"slices"
	"sync"
	"time"

	"github.com/google/uuid"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/safe"
)

// callBook writes calls down one after the other, in the order in which things
// have happened. Nobody in a conversation waits for the database.
type callBook struct {
	mu      sync.Mutex
	waiting []models.CrewCall
	busy    bool
	write   func(models.CrewCall)
}

func (b *callBook) add(call models.CrewCall) {
	call.People = slices.Clone(call.People)
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.write == nil {
		return
	}
	b.waiting = append(b.waiting, call)
	if !b.busy {
		b.busy = true
		safe.Go("crew calls", b.work)
	}
}

func (b *callBook) work() {
	for {
		b.mu.Lock()
		if len(b.waiting) == 0 {
			b.busy = false
			b.mu.Unlock()
			return
		}
		next, write := b.waiting[0], b.write
		b.waiting = b.waiting[1:]
		b.mu.Unlock()
		safe.Func("crew calls", func() { write(next) })
	}
}

// OnCall is told about every conversation that begins, that somebody new comes
// into, and that is over (Ended).
func (v *CrewVoice) OnCall(write func(models.CrewCall)) {
	v.book.mu.Lock()
	defer v.book.mu.Unlock()
	v.book.write = write
}

// entered counts somebody who has just come in. `left` is what went on here
// before the server was restarted. True for a conversation that begins.
func (v *CrewVoice) entered(channelID string, person VoicePerson, left *models.CrewCall) (first bool) {
	now := time.Now()
	call := v.calls[channelID]
	if call == nil {
		// One of this process is over, only not written down yet
		if left != nil && left.Server != v.server {
			call = left
			call.Server = v.server
		} else {
			first = true
			call = &models.CrewCall{ID: uuid.New().String(), ChannelID: channelID, CallerID: person.UserID, Pair: person.Pair, Server: v.server, Started: now}
		}
		v.calls[channelID] = call
	}
	call.Came(person.UserID, now)
	v.book.add(*call)
	return first
}

// settle ends the conversation of a channel once nobody is in it any more.
func (v *CrewVoice) settle(channelID string) {
	call := v.calls[channelID]
	if call == nil || len(v.rooms[channelID]) > 0 {
		return
	}
	delete(v.calls, channelID)
	call.Ended = time.Now()
	v.book.add(*call)
}

// Going says whether there is a conversation in a channel.
func (v *CrewVoice) Going(channelID string) bool {
	v.mu.Lock()
	defer v.mu.Unlock()
	return v.calls[channelID] != nil
}

func (v *CrewVoice) age(channelID string) *int64 {
	call := v.calls[channelID]
	if call == nil || call.Since().IsZero() {
		return nil
	}
	// Not when it began: the clock of a device may be wrong
	age := max(0, time.Since(call.Since()).Milliseconds())
	return &age
}

// Ages says how long the conversations have been going on, in milliseconds. A
// call that still rings is not among them.
func (v *CrewVoice) Ages() map[string]int64 {
	v.mu.Lock()
	defer v.mu.Unlock()
	ages := map[string]int64{}
	for id := range v.calls {
		if age := v.age(id); age != nil {
			ages[id] = *age
		}
	}
	return ages
}

// CallIDs names the server and what goes on there, see CrewRepository.SeeCalls.
func (v *CrewVoice) CallIDs() (server string, ids []string) {
	v.mu.Lock()
	defer v.mu.Unlock()
	for _, call := range v.calls {
		ids = append(ids, call.ID)
	}
	return v.server, ids
}

// CrewCallStore is what WatchCalls needs of the repository.
type CrewCallStore interface {
	SeeCalls(server string, ids []string, now time.Time) error
	LostCalls(now time.Time) ([]models.CrewCall, error)
}

// WatchCalls notes that the conversations go on, and hands over those whose
// server went away without a word. They ended when they were last seen.
func (v *CrewVoice) WatchCalls(store CrewCallStore, now time.Time) {
	server, ids := v.CallIDs()
	if err := store.SeeCalls(server, ids, now); err != nil {
		log.Printf("crew calls: %v", err)
		return // otherwise its own would look lost
	}
	lost, err := store.LostCalls(now)
	if err != nil {
		log.Printf("crew calls: %v", err)
	}
	for _, call := range lost {
		// One that goes on here was only not written down for a while
		if !slices.Contains(ids, call.ID) {
			v.book.add(call)
		}
	}
}
