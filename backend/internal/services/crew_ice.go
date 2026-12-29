package services

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"
)

const (
	// When a credential runs out, Cloudflare cuts the calls that use it. So everybody
	// gets one that is good for at least another day, two days are the most there is.
	iceLifetime = 48 * time.Hour
	iceRenew    = 24 * time.Hour
	// Without an answer the old one goes on, as long as a long call still fits in
	iceReserve = 8 * time.Hour
	iceRetry   = time.Minute
)

// ErrNoRelay: without the relay there are no conversations, see CrewICE.
var ErrNoRelay = errors.New("turn: CLOUDFLARE_TURN_KEY_ID and CLOUDFLARE_TURN_KEY_TOKEN are missing")

// CrewICE gives the devices the only way they may use for a conversation: the
// relay of Cloudflare (TURN). On a direct way everybody in a conversation could
// see the IP address of everybody else.
type CrewICE struct {
	keyID, token string
	base         string
	client       *http.Client

	mu       sync.Mutex
	servers  []iceServer
	loadedAt time.Time
	retryAt  time.Time
}

type iceServer struct {
	URLs       iceURLs `json:"urls"`
	Username   string  `json:"username,omitempty"`
	Credential string  `json:"credential,omitempty"`
}

// iceURLs come as a list or as a single one.
type iceURLs []string

func (u *iceURLs) UnmarshalJSON(data []byte) error {
	var one string
	if json.Unmarshal(data, &one) == nil {
		*u = iceURLs{one}
		return nil
	}
	return json.Unmarshal(data, (*[]string)(u))
}

func NewCrewICE() *CrewICE {
	return &CrewICE{keyID: strings.TrimSpace(os.Getenv("CLOUDFLARE_TURN_KEY_ID")), token: strings.TrimSpace(os.Getenv("CLOUDFLARE_TURN_KEY_TOKEN")),
		base: "https://rtc.live.cloudflare.com/v1/turn/keys/", client: &http.Client{Timeout: 10 * time.Second}}
}

// Servers is what goes into RTCPeerConnection. The list is empty with an error:
// then nobody can talk, which is better than showing the addresses.
func (i *CrewICE) Servers(ctx context.Context) ([]iceServer, error) {
	if i.keyID == "" || i.token == "" {
		return []iceServer{}, ErrNoRelay
	}
	i.mu.Lock()
	defer i.mu.Unlock()
	age := time.Since(i.loadedAt)
	if i.servers != nil && (age < iceRenew || time.Now().Before(i.retryAt)) {
		return i.servers, nil
	}
	fresh, err := i.fetch(ctx)
	if err == nil {
		i.servers, i.loadedAt = fresh, time.Now()
		return fresh, nil
	}
	if i.servers != nil && age < iceLifetime-iceReserve {
		log.Printf("crew voice: %v", err)
		i.retryAt = time.Now().Add(iceRetry)
		return i.servers, nil
	}
	return []iceServer{}, err
}

func (i *CrewICE) fetch(ctx context.Context) ([]iceServer, error) {
	body, _ := json.Marshal(map[string]int{"ttl": int(iceLifetime.Seconds())})
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, i.base+url.PathEscape(i.keyID)+"/credentials/generate-ice-servers", bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	request.Header.Set("Authorization", "Bearer "+i.token)
	request.Header.Set("Content-Type", "application/json")
	response, err := i.client.Do(request)
	if err != nil {
		return nil, fmt.Errorf("turn: %w", err)
	}
	defer response.Body.Close()
	if response.StatusCode/100 != 2 {
		return nil, fmt.Errorf("turn: status %d", response.StatusCode)
	}
	var answer struct {
		Servers json.RawMessage `json:"iceServers"`
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, 64<<10)).Decode(&answer); err != nil {
		return nil, fmt.Errorf("turn: unreadable answer: %w", err)
	}
	// A single server comes without the list
	var all []iceServer
	if raw := bytes.TrimSpace(answer.Servers); len(raw) > 0 && raw[0] == '{' {
		all = make([]iceServer, 1)
		err = json.Unmarshal(raw, &all[0])
	} else {
		err = json.Unmarshal(raw, &all)
	}
	if err != nil {
		return nil, fmt.Errorf("turn: unreadable answer: %w", err)
	}
	// STUN only shows a device its own address, for the direct way nobody may take
	relays := []iceServer{}
	for _, server := range all {
		urls := iceURLs{}
		for _, u := range server.URLs {
			if strings.HasPrefix(u, "turn:") || strings.HasPrefix(u, "turns:") {
				urls = append(urls, u)
			}
		}
		if len(urls) > 0 {
			server.URLs = urls
			relays = append(relays, server)
		}
	}
	if len(relays) == 0 {
		return nil, errors.New("turn: no relay in the answer")
	}
	return relays, nil
}
