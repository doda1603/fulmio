package services

import (
	"errors"
	"testing"
	"time"
)

func TestFitBudget(t *testing.T) {
	var b fitBudget
	now := time.Date(2026, 12, 29, 12, 0, 0, 0, time.UTC)
	for i := range 3 {
		if err := b.take(now.Add(time.Duration(i)*time.Minute), 3); err != nil {
			t.Fatalf("fit %d: %v", i+1, err)
		}
	}
	if err := b.take(now.Add(59*time.Minute), 3); !errors.Is(err, errFitBudget) {
		t.Errorf("a fourth in the same hour: %v", err)
	}
	if err := b.take(now.Add(time.Hour), 3); err != nil {
		t.Errorf("the next hour: %v", err)
	}
}

func TestSunCacheHas(t *testing.T) {
	c := newSunCache[int](time.Hour, time.Minute)
	now := time.Date(2026, 12, 29, 12, 0, 0, 0, time.UTC)
	clock := func() time.Time { return now }
	if c.has("a", clock) {
		t.Error("nothing was loaded yet")
	}
	_, _ = c.get("a", clock, func() (int, error) { return 1, nil })
	if !c.has("a", clock) {
		t.Error("just loaded")
	}
	now = now.Add(2 * time.Hour)
	if c.has("a", clock) {
		t.Error("expired, it has to be loaded again")
	}
}
