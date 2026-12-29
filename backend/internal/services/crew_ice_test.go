package services

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestCrewICE(t *testing.T) {
	calls, down := 0, false
	answer := `{"iceServers":[{"urls":["stun:x:3478"]},{"urls":["stun:x","turn:x:3478?transport=udp","turns:x:443"],"username":"u","credential":"p"}]}`
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if calls++; down || r.Header.Get("Authorization") != "Bearer geheim" || !strings.HasPrefix(r.URL.Path, "/key/") {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		w.Write([]byte(answer))
	}))
	defer server.Close()
	with := func(token string) *CrewICE {
		return &CrewICE{keyID: "key", token: token, base: server.URL + "/", client: server.Client()}
	}
	ask := func(ice *CrewICE) (string, error) {
		servers, err := ice.Servers(context.Background())
		text, _ := json.Marshal(servers)
		return string(text), err
	}

	ice := with("geheim")
	const relays = `[{"urls":["turn:x:3478?transport=udp","turns:x:443"],"username":"u","credential":"p"}]`
	for range 2 {
		if servers, err := ask(ice); err != nil || servers != relays {
			t.Errorf("only the relay may be left: %s %v", servers, err)
		}
	}
	if calls != 1 {
		t.Errorf("asked %d times, the answer is good for hours", calls)
	}

	// Cloudflare does not answer: the old one goes on while it lasts, and not every call asks again
	down, ice.loadedAt = true, time.Now().Add(-iceRenew-time.Hour)
	for range 2 {
		if servers, err := ask(ice); err != nil || servers != relays {
			t.Errorf("%s %v", servers, err)
		}
	}
	if calls != 2 {
		t.Errorf("asked %d times", calls)
	}
	ice.loadedAt, ice.retryAt = time.Now().Add(-iceLifetime+time.Hour), time.Time{}
	if servers, err := ask(ice); err == nil || servers != "[]" {
		t.Errorf("a call would be cut after an hour: %s %v", servers, err)
	}

	// Without a relay there is nothing at all, a direct way would show the addresses
	down = false
	if servers, err := ask(&CrewICE{}); !errors.Is(err, ErrNoRelay) || servers != "[]" {
		t.Errorf("%s %v", servers, err)
	}
	if servers, err := ask(with("falsch")); err == nil || servers != "[]" {
		t.Errorf("%s %v", servers, err)
	}
	answer = `{"iceServers":{"urls":"turn:y","username":"u","credential":"p"}}`
	if servers, err := ask(with("geheim")); err != nil || servers != `[{"urls":["turn:y"],"username":"u","credential":"p"}]` {
		t.Errorf("a single server: %s %v", servers, err)
	}
	for _, answer = range []string{`{"iceServers":[{"urls":["stun:x"]}]}`, `{}`, `nichts`} {
		if servers, err := ask(with("geheim")); err == nil || servers != "[]" {
			t.Errorf("%s: %s %v", answer, servers, err)
		}
	}
}
