package services

import (
	"errors"
	"sync"
	"time"
)

// Fits read 45 days of several models and count as some 20 calls at Open-Meteo,
// which gives the server 10,000 a day. Anybody can ask for any place, so without
// a limit one visitor uses up what widget, morning report and sun mix live on.
const (
	sunFitsPerHour = 10
	calFitsPerHour = 8
)

// errFitBudget is no failure of the place: the next hour may try it again, until
// then the defaults count.
var errFitBudget = errors.New("enough new places for this hour")

// fitBudget counts the fits of the running hour.
type fitBudget struct {
	mu    sync.Mutex
	start time.Time
	used  int
}

func (b *fitBudget) take(now time.Time, most int) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	if now.Sub(b.start) >= time.Hour {
		b.start, b.used = now, 0
	}
	if b.used >= most {
		return errFitBudget
	}
	b.used++
	return nil
}
