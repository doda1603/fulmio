package api

import (
	"fmt"
	"testing"
	"time"
)

func TestRateStoreSweepsExpiredWindows(t *testing.T) {
	store := newRateStore()
	start := time.Date(2026, 12, 21, 12, 0, 0, 0, time.UTC)
	window := 15 * time.Minute

	for i := 0; i < 500; i++ {
		checkRateLimitAt(&store, fmt.Sprintf("198.51.100.%d", i), 10, window, start)
	}
	if len(store.entries) != 500 {
		t.Fatalf("entries = %d, want 500", len(store.entries))
	}

	// After the window, the next attempt sweeps the old entries away.
	checkRateLimitAt(&store, "203.0.113.1", 10, window, start.Add(window+time.Minute))
	if len(store.entries) != 1 {
		t.Fatalf("entries after sweep = %d, want 1", len(store.entries))
	}
}

func TestRateStoreStillLimits(t *testing.T) {
	store := newRateStore()
	now := time.Date(2026, 12, 21, 12, 0, 0, 0, time.UTC)
	for i := 0; i < 3; i++ {
		if !checkRateLimitAt(&store, "198.51.100.7", 3, time.Hour, now.Add(time.Duration(i)*2*time.Minute)) {
			t.Fatalf("attempt %d should pass", i+1)
		}
	}
	// A sweep in between must not reset a window that is still running.
	if checkRateLimitAt(&store, "198.51.100.7", 3, time.Hour, now.Add(10*time.Minute)) {
		t.Fatal("fourth attempt within the window should be refused")
	}
	if !checkRateLimitAt(&store, "198.51.100.7", 3, time.Hour, now.Add(61*time.Minute)) {
		t.Fatal("a new window should start after an hour")
	}
}

func TestClientNetwork(t *testing.T) {
	for ip, want := range map[string]string{
		"203.0.113.7": "203.0.113.7", "::ffff:203.0.113.7": "203.0.113.7", "2001:db8:1:2::1": "2001:db8:1:2::/64",
		"2001:db8:1:2:ffff:ffff:ffff:ffff": "2001:db8:1:2::/64", "2001:db8:1:3::1": "2001:db8:1:3::/64", "fe80::1%en0": "fe80::/64", "": "", "nonsense": "nonsense",
	} {
		if got := clientNetwork(ip); got != want {
			t.Errorf("%s: %s, want %s", ip, got, want)
		}
	}
}

// An address costs nothing with IPv6, and many addresses together must not
// guess the password of one account either.
func TestLoginLimits(t *testing.T) {
	allowed := 0
	for i := range 100 {
		if checkLoginRateLimit(fmt.Sprintf("2001:db8:77:1::%x", i+1)) {
			allowed++
		}
	}
	if allowed != rateMaxLogin {
		t.Errorf("one IPv6 network got %d attempts, want %d", allowed, rateMaxLogin)
	}
	allowed = 0
	for range 100 {
		if checkAccountRateLimit("account-of-the-test") {
			allowed++
		}
	}
	if allowed != rateMaxAccount {
		t.Errorf("one account got %d attempts, want %d", allowed, rateMaxAccount)
	}
	accountRateStore.forget("account-of-the-test")
	if !checkAccountRateLimit("account-of-the-test") {
		t.Error("after the right password the counting starts anew")
	}
}
