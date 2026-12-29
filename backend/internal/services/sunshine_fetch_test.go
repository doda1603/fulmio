package services

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// newFetchTestSunshine points all Open-Meteo URLs at srv and records the
// waits between retries instead of sleeping.
func newFetchTestSunshine(srv *httptest.Server) (*SunshineService, func() []time.Duration) {
	s := NewSunshineService()
	s.forecastURL = srv.URL + "/forecast"
	s.satelliteURL = srv.URL + "/archive"
	s.previousURL = srv.URL + "/previous"
	var mu sync.Mutex
	var waits []time.Duration
	s.sleep = func(d time.Duration) {
		mu.Lock()
		waits = append(waits, d)
		mu.Unlock()
	}
	return s, func() []time.Duration {
		mu.Lock()
		defer mu.Unlock()
		return slices.Clone(waits)
	}
}

func TestSunshineArchiveReadsShareTwoSlots(t *testing.T) {
	var inFlight, peak atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := inFlight.Add(1)
		for {
			p := peak.Load()
			if n <= p || peak.CompareAndSwap(p, n) {
				break
			}
		}
		time.Sleep(30 * time.Millisecond)
		inFlight.Add(-1)
		w.Write([]byte(`{"hourly":{"time":[]}}`))
	}))
	defer srv.Close()
	s, _ := newFetchTestSunshine(srv)
	cal := NewCalibrationService(nil, s)
	cal.previousURL = s.previousURL

	// Five new places at once: sunshine calibrations (previous runs plus
	// 45 days of satellite) and station checks, all on the same slots.
	var wg sync.WaitGroup
	for i := 0; i < 5; i++ {
		wg.Add(2)
		go func() {
			defer wg.Done()
			_, _ = s.fitCalibration(47.75, 7.75)
		}()
		go func() {
			defer wg.Done()
			_, _ = cal.fetchPreviousRuns(47.99, 7.84)
		}()
	}
	wg.Wait()
	if got := peak.Load(); got != sunHeavySlots {
		t.Fatalf("archive reads at once = %d, want %d", got, sunHeavySlots)
	}
}

func TestSunshineLightReadsDoNotWaitForArchiveSlots(t *testing.T) {
	release := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/previous" {
			<-release
		}
		w.Write([]byte(`{}`))
	}))
	defer srv.Close()
	defer close(release)
	s, _ := newFetchTestSunshine(srv)

	for i := 0; i < sunHeavySlots+1; i++ {
		go func() { _ = s.getJSONHeavy(s.previousURL, &map[string]any{}) }()
	}
	// All slots are taken now; a page view's read must still go through.
	deadline := time.Now().Add(time.Second)
	for len(s.heavy) < sunHeavySlots && time.Now().Before(deadline) {
		time.Sleep(time.Millisecond)
	}
	done := make(chan error, 1)
	go func() { done <- s.getJSON(s.forecastURL, &map[string]any{}) }()
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("light read waited for the archive slots")
	}
}

// busyServer answers 429 for the first busy calls, then 200.
func busyServer(t *testing.T, busy int, header string) (*httptest.Server, *atomic.Int32) {
	t.Helper()
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if int(calls.Add(1)) <= busy {
			if header != "" {
				w.Header().Set("Retry-After", header)
			}
			w.WriteHeader(http.StatusTooManyRequests)
			w.Write([]byte(`{"reason":"Too many concurrent requests","error":true}`))
			return
		}
		w.Write([]byte(`{"ok":true}`))
	}))
	t.Cleanup(srv.Close)
	return srv, &calls
}

func TestSunshineArchiveReadRetriesBusyWithGrowingWaits(t *testing.T) {
	srv, calls := busyServer(t, 2, "")
	s, waits := newFetchTestSunshine(srv)
	var out struct{ OK bool }
	if err := s.getJSONHeavy(s.previousURL, &out); err != nil || !out.OK {
		t.Fatalf("err=%v ok=%v", err, out.OK)
	}
	if calls.Load() != 3 || !slices.Equal(waits(), []time.Duration{2 * time.Second, 5 * time.Second}) {
		t.Fatalf("calls=%d waits=%v", calls.Load(), waits())
	}
	if len(s.heavy) != 0 {
		t.Fatalf("slot still taken")
	}
}

func TestSunshineArchiveReadHonoursRetryAfter(t *testing.T) {
	srv, _ := busyServer(t, 1, "9")
	s, waits := newFetchTestSunshine(srv)
	if err := s.getJSONHeavy(s.previousURL, &map[string]any{}); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(waits(), []time.Duration{9 * time.Second}) {
		t.Fatalf("waits = %v, want [9s]", waits())
	}
}

func TestSunshineArchiveReadGivesUpBusy(t *testing.T) {
	srv, calls := busyServer(t, 100, "")
	s, waits := newFetchTestSunshine(srv)
	err := s.getJSONHeavy(s.previousURL, &map[string]any{})
	if !isOpenMeteoBusy(err) || !strings.Contains(err.Error(), "HTTP 429") {
		t.Fatalf("err = %v, want a 429", err)
	}
	if int(calls.Load()) != 1+len(sunHeavyBackoff) || len(waits()) != len(sunHeavyBackoff) {
		t.Fatalf("calls=%d waits=%v", calls.Load(), waits())
	}
}

func TestSunshineArchiveReadDoesNotRetryNotFound(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		http.NotFound(w, r)
	}))
	defer srv.Close()
	s, waits := newFetchTestSunshine(srv)
	if err := s.getJSONHeavy(s.previousURL, &map[string]any{}); err == nil || isOpenMeteoBusy(err) {
		t.Fatalf("err = %v, want a plain 404", err)
	}
	if calls.Load() != 1 || len(waits()) != 0 {
		t.Fatalf("calls=%d waits=%v", calls.Load(), waits())
	}
}

func TestSunshineLightReadRetriesOnceAfterASecond(t *testing.T) {
	srv, calls := busyServer(t, 100, "20")
	s, waits := newFetchTestSunshine(srv)
	if err := s.getJSON(s.forecastURL, &map[string]any{}); !isOpenMeteoBusy(err) {
		t.Fatalf("err = %v, want a 429", err)
	}
	if calls.Load() != 2 || !slices.Equal(waits(), []time.Duration{time.Second}) {
		t.Fatalf("calls=%d waits=%v", calls.Load(), waits())
	}
}

func TestRetryAfter(t *testing.T) {
	for header, want := range map[string]time.Duration{
		"7":                             7 * time.Second,
		" 3 ":                           3 * time.Second,
		"120":                           sunRetryAfterMax,
		"99999999999999999999":          0,
		"":                              0,
		"0":                             0,
		"-4":                            0,
		"Wed, 21 Oct 2026 07:28:00 GMT": 0,
	} {
		if got := retryAfter(header); got != want {
			t.Errorf("retryAfter(%q) = %v, want %v", header, got, want)
		}
	}
}

func TestSunCache_busyErrorExpiresSooner(t *testing.T) {
	now := time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC)
	clock := func() time.Time { return now }
	c := newSunCache[int](24*time.Hour, time.Hour)
	var calls atomic.Int32
	busy := func() (int, error) {
		calls.Add(1)
		return 0, &openMeteoStatusError{Status: http.StatusTooManyRequests}
	}
	broken := func() (int, error) {
		calls.Add(1)
		return 0, &openMeteoStatusError{Status: http.StatusInternalServerError}
	}
	_, _ = c.get("busy", clock, busy)
	_, _ = c.get("broken", clock, broken)
	now = now.Add(sunBusyErrTTL + time.Second)
	_, _ = c.get("busy", clock, busy)
	_, _ = c.get("broken", clock, broken)
	// Only the 429 is tried again; other errors still wait for errTTL.
	if calls.Load() != 3 {
		t.Fatalf("loads = %d, want 3", calls.Load())
	}
	// A wrapped 429 (fitCalibration adds context) counts as busy too.
	wrapped := fmt.Errorf("previous runs: %w", &openMeteoStatusError{Status: http.StatusTooManyRequests})
	if c.ttlFor(wrapped) != sunBusyErrTTL {
		t.Fatal("wrapped 429 not recognised")
	}
}
