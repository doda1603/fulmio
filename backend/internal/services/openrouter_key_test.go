package services

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestOpenRouterAboutKey(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/key" {
			t.Errorf("asked %s", r.URL.Path)
		}
		switch r.Header.Get("Authorization") {
		case "Bearer gut":
			w.Write([]byte(`{"data":{"label":"sk-or-v1-au7...890","limit":10,"limit_remaining":7.5,"limit_reset":"monthly","usage_daily":0.5,"is_free_tier":false,"expires_at":null,"is_management_key":false,"is_provisioning_key":false}}`))
		case "Bearer offen":
			w.Write([]byte(`{"data":{"limit":null,"limit_remaining":null,"limit_reset":null,"usage_daily":0,"is_free_tier":true,"expires_at":"2027-12-31T23:59:59Z"}}`))
		case "Bearer verwaltet":
			w.Write([]byte(`{"data":{"is_management_key":true}}`))
		case "Bearer kaputt":
			w.WriteHeader(http.StatusBadGateway)
		default:
			w.WriteHeader(http.StatusUnauthorized)
			w.Write([]byte(`{"error":{"message":"User not found."}}`))
		}
	}))
	defer server.Close()
	// Its own key must never answer for one that does not work
	router := &OpenRouter{key: "gut", base: server.URL, client: server.Client()}
	about, err := router.AboutKey(context.Background(), "gut")
	// echo -n gut | shasum -a 256
	if about.Page != "https://openrouter.ai/keys/77562953d4c8dc074e55e73375e64f65fef94dcddd39381abb5be1ee250e2b1f" {
		t.Errorf("page %q", about.Page)
	}
	if err != nil || *about.Limit != 10 || *about.Remaining != 7.5 || about.Reset != "monthly" || about.SpentToday != 0.5 || about.ExpiresAt != "" {
		t.Errorf("%+v %v", about, err)
	}
	if about, err = router.AboutKey(context.Background(), "offen"); err != nil || about.Limit != nil || !about.FreeTier || about.ExpiresAt == "" {
		t.Errorf("%+v %v", about, err)
	}
	if _, err = router.AboutKey(context.Background(), "verwaltet"); !errors.Is(err, ErrLLMKeyMighty) {
		t.Errorf("a key that can make others: %v", err)
	}
	for _, key := range []string{"falsch", ""} {
		if _, err = router.AboutKey(context.Background(), key); !errors.Is(err, ErrLLMKeyUnknown) {
			t.Errorf("%q: %v", key, err)
		}
	}
	if _, err = router.AboutKey(context.Background(), "kaputt"); err == nil || errors.Is(err, ErrLLMKeyUnknown) {
		t.Errorf("OpenRouter is down, the key may be fine: %v", err)
	}
}

// Every request has to carry the key it was meant for.
func TestOpenRouterUsesTheKeyOfTheServer(t *testing.T) {
	seen := []string{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen = append(seen, r.URL.Path+" "+r.Header.Get("Authorization"))
		switch r.URL.Path {
		case "/audio/transcriptions":
			w.Write([]byte(`{"text":"Hallo"}`))
		case "/audio/speech":
			w.Write([]byte("ton"))
		default:
			w.Write([]byte("data: {\"choices\":[{\"delta\":{\"content\":\"Hallo\"},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n"))
		}
	}))
	defer server.Close()
	ask := func(router *OpenRouter, via LLMVia) []string {
		seen = []string{}
		router.keepers = map[string][]string{}
		router.Stream(context.Background(), LLMRequest{Model: "m", LLMVia: via}, func(string) {})
		router.Transcribe(context.Background(), via, testWav(1, CrewWavRate))
		router.Speak(context.Background(), via, "Hallo", "mia")
		return seen
	}
	with := func(key string) *OpenRouter { return &OpenRouter{key: key, base: server.URL, client: server.Client()} }
	for name, test := range map[string]struct {
		router *OpenRouter
		via    LLMVia
		want   string
	}{
		"server":                              {with("betreiber"), LLMVia{Key: "eigen", ZDROnly: true}, "Bearer eigen"},
		"server, nothing from the superadmin": {with(""), LLMVia{Key: "eigen"}, "Bearer eigen"},
		"superadmin":                          {with("betreiber"), LLMVia{}, "Bearer betreiber"},
	} {
		got := ask(test.router, test.via)
		if len(got) != 3 {
			t.Errorf("%s: %v", name, got)
		}
		for _, line := range got {
			if line != "/chat/completions "+test.want && line != "/audio/transcriptions "+test.want && line != "/audio/speech "+test.want {
				t.Errorf("%s: %s", name, line)
			}
		}
	}
	if got := ask(with(""), LLMVia{}); len(got) != 0 {
		t.Errorf("without any key: %v", got)
	}
}

func TestOpenRouterKeyFor(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]string
		json.NewDecoder(r.Body).Decode(&body)
		if r.Method != http.MethodPost || r.URL.Path != "/auth/keys" || r.Header.Get("Authorization") != "" || body["code_challenge_method"] != "S256" {
			t.Errorf("%s %s %v", r.Method, r.URL.Path, body)
		}
		switch {
		case body["code"] == "gut" && body["code_verifier"] == "v":
			w.Write([]byte(`{"key":"sk-or-v1-neu","user_id":"u"}`))
		case body["code"] == "leer":
			w.Write([]byte(`{}`))
		case body["code"] == "kaputt":
			w.WriteHeader(http.StatusBadGateway)
		default:
			w.WriteHeader(http.StatusForbidden)
		}
	}))
	defer server.Close()
	// Its own key has no business there
	router := &OpenRouter{key: "betreiber", base: server.URL, client: server.Client()}
	if key, err := router.KeyFor(context.Background(), "gut", "v"); err != nil || key != "sk-or-v1-neu" {
		t.Errorf("%q %v", key, err)
	}
	if _, err := router.KeyFor(context.Background(), "gut", "falsch"); !errors.Is(err, ErrLLMCodeSpent) {
		t.Errorf("%v", err)
	}
	for _, code := range []string{"leer", "kaputt"} {
		if key, err := router.KeyFor(context.Background(), code, "v"); err == nil || errors.Is(err, ErrLLMCodeSpent) || key != "" {
			t.Errorf("%s: %q %v", code, key, err)
		}
	}
}
