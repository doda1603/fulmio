package services

import (
	"context"
	"errors"
	"sync"
	"time"
)

// Nominatim, the public service of OpenStreetMap, takes one request per second
// from the whole app: https://operations.osmfoundation.org/policies/nominatim/.
// Everything that asks it goes through this gate. What a place is called for
// people comes from our own list instead (internal/places).
var nominatim = newGate(1100*time.Millisecond, 5*time.Second)

var errNominatimBusy = errors.New("nominatim: too many are waiting already")

// gate lets one through at a time, with a pause in between.
type gate struct {
	pause, patience time.Duration
	now             func() time.Time

	mu   sync.Mutex
	next time.Time
}

func newGate(pause, patience time.Duration) *gate {
	return &gate{pause: pause, patience: patience, now: time.Now}
}

// turn says how long to wait until it is one's turn. An error if that would be
// longer than anybody waits, then the turn stays free for others.
func (g *gate) turn() (time.Duration, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	now := g.now()
	at := g.next
	if at.Before(now) {
		at = now
	}
	if at.Sub(now) > g.patience {
		return 0, errNominatimBusy
	}
	g.next = at.Add(g.pause)
	return at.Sub(now), nil
}

func (g *gate) wait(ctx context.Context) error {
	pause, err := g.turn()
	if err != nil || pause <= 0 {
		return err
	}
	timer := time.NewTimer(pause)
	defer timer.Stop()
	select {
	case <-timer.C:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}
