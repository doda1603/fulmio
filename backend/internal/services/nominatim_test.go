package services

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestGateLetsOneThroughPerSecond(t *testing.T) {
	now := time.Date(2026, 12, 30, 20, 0, 0, 0, time.UTC)
	g := newGate(time.Second, 2*time.Second)
	g.now = func() time.Time { return now }
	for i, want := range []time.Duration{0, time.Second, 2 * time.Second} {
		if got, err := g.turn(); err != nil || got != want {
			t.Errorf("turn %d: got %v %v, want %v", i, got, err, want)
		}
	}
	if _, err := g.turn(); !errors.Is(err, errNominatimBusy) {
		t.Errorf("got %v, nobody waits that long", err)
	}
	// Whoever was turned away has not taken a turn
	now = now.Add(time.Second)
	if got, err := g.turn(); err != nil || got != 2*time.Second {
		t.Errorf("a second later: got %v %v", got, err)
	}
	now = now.Add(time.Hour)
	if got, _ := g.turn(); got != 0 {
		t.Errorf("after a break: got %v", got)
	}
}

func TestGateGivesUpWithTheRequest(t *testing.T) {
	g := newGate(time.Minute, time.Hour)
	ctx, cancel := context.WithCancel(context.Background())
	if err := g.wait(ctx); err != nil {
		t.Fatal(err)
	}
	cancel()
	if err := g.wait(ctx); !errors.Is(err, context.Canceled) {
		t.Errorf("got %v", err)
	}
}

func TestBusyNominatimIsAskedAgainSoon(t *testing.T) {
	c := newSunCache[[]string](meteoalarmNamesTTL, time.Hour)
	if got := c.ttlFor(errNominatimBusy); got > 5*time.Minute {
		t.Errorf("keeps the error for %v", got)
	}
}
