package services

import (
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestCrewVault(t *testing.T) {
	// Invented, and put together here: written out in one piece, scanners take it for a real one
	key := "sk-or-v1-" + strings.Repeat("0123456789abcdef", 2)
	vault, err := NewCrewVault(strings.Repeat("geheim", 8))
	if err != nil {
		t.Fatal(err)
	}
	sealed, err := vault.Seal("server", "anna", key)
	if err != nil || strings.Contains(sealed, key) || strings.Contains(sealed, "0123456789") {
		t.Fatalf("%q %v", sealed, err)
	}
	if again, _ := vault.Seal("server", "anna", key); again == sealed {
		t.Error("the same key looks the same twice")
	}
	if open, err := vault.Open("server", "anna", sealed); err != nil || open != key {
		t.Errorf("%q %v", open, err)
	}
	other, _ := NewCrewVault(strings.Repeat("anders", 8))
	empty, _ := vault.Seal("server", "anna", "")
	for name, try := range map[string]func() (string, error){
		"another server": func() (string, error) { return vault.Open("anderer", "anna", sealed) },
		"another person": func() (string, error) { return vault.Open("server", "ben", sealed) },
		"another secret": func() (string, error) { return other.Open("server", "anna", sealed) },
		"no secret":      func() (string, error) { return (*CrewVault)(nil).Open("server", "anna", sealed) },
		"cut off":        func() (string, error) { return vault.Open("server", "anna", sealed[:8]) },
		"changed":        func() (string, error) { return vault.Open("server", "anna", sealed[:len(sealed)-3]+"AAA") },
		"never sealed":   func() (string, error) { return vault.Open("server", "anna", key) },
		"an empty key":   func() (string, error) { return vault.Open("server", "anna", empty) },
		"nothing at all": func() (string, error) { return vault.Open("server", "anna", "") },
	} {
		if open, err := try(); !errors.Is(err, ErrCrewVaultShut) || open != "" {
			t.Errorf("%s: %q %v", name, open, err)
		}
	}
	if vault, err := NewCrewVault(" "); vault != nil || err != nil {
		t.Errorf("without a secret there is no vault, and no failure: %v", err)
	}
	if _, err := NewCrewVault("kurz"); !errors.Is(err, ErrCrewVaultWeak) {
		t.Errorf("%v", err)
	}
}

func TestCrewSignIn(t *testing.T) {
	vault, err := NewCrewVault(strings.Repeat("geheim", 8))
	if err != nil {
		t.Fatal(err)
	}
	server, now := uuid.New().String(), time.Now()
	begun, err := vault.Begin(server, "anna", now)
	if err != nil {
		t.Fatal(err)
	}
	back, verifier, err := vault.Finish(begun.State, "anna", now.Add(time.Hour))
	if err != nil || back != server {
		t.Fatalf("%q %v", back, err)
	}
	// What OpenRouter checks (RFC 7636)
	hash := sha256.Sum256([]byte(verifier))
	if base64.RawURLEncoding.EncodeToString(hash[:]) != begun.Challenge || len(verifier) < 43 || strings.Contains(begun.State, verifier) {
		t.Errorf("verifier %q does not fit", verifier)
	}
	if again, _ := vault.Begin(server, "anna", now); again.State == begun.State || again.Challenge == begun.Challenge {
		t.Error("two sign-ins are the same")
	}
	other, _ := NewCrewVault(strings.Repeat("anders", 8))
	bent := []byte(begun.State)
	bent[3]++
	for name, try := range map[string]func() (string, string, error){
		"somebody else":  func() (string, string, error) { return vault.Finish(begun.State, "ben", now) },
		"too late":       func() (string, string, error) { return vault.Finish(begun.State, "anna", now.Add(3*time.Hour)) },
		"another secret": func() (string, string, error) { return other.Finish(begun.State, "anna", now) },
		"another server": func() (string, string, error) { return vault.Finish(string(bent), "anna", now) },
		"cut off":        func() (string, string, error) { return vault.Finish(begun.State[:20], "anna", now) },
		"nothing":        func() (string, string, error) { return vault.Finish("", "anna", now) },
		"no secret":      func() (string, string, error) { return (*CrewVault)(nil).Finish(begun.State, "anna", now) },
	} {
		if id, verifier, err := try(); !errors.Is(err, ErrCrewSignIn) || id != "" || verifier != "" {
			t.Errorf("%s: %q %q %v", name, id, verifier, err)
		}
	}
	if _, err := (*CrewVault)(nil).Begin(server, "anna", now); !errors.Is(err, ErrCrewSignIn) {
		t.Errorf("%v", err)
	}
}
