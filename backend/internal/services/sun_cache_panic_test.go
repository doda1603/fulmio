package services

import (
	"strings"
	"testing"
	"time"
)

// A panic while loading used to leave the entry without ready: everyone asking
// for the same place afterwards waited forever.
func TestSunCacheLoadPanicDoesNotBlockWaiters(t *testing.T) {
	c := newSunCache[int](time.Hour, time.Minute)
	now := func() time.Time { return time.Date(2026, 12, 21, 12, 0, 0, 0, time.UTC) }

	_, err := c.get("47.99,7.85", now, func() (int, error) { panic("broken answer") })
	if err == nil || !strings.Contains(err.Error(), "broken answer") {
		t.Fatalf("get() error = %v, want the panic as error", err)
	}

	done := make(chan error, 1)
	go func() {
		_, err := c.get("47.99,7.85", now, func() (int, error) { return 1, nil })
		done <- err
	}()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("second get waits forever on the failed entry")
	}
}
