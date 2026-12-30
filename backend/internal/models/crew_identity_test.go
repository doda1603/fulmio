package models

import (
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"testing"
)

func bytesOf(n int) string { return base64.StdEncoding.EncodeToString(make([]byte, n)) }

func newCrewIdentity(t *testing.T) CrewIdentity {
	t.Helper()
	key, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	return CrewIdentity{
		CrewPublicIdentity: CrewPublicIdentity{Version: 1, Public: base64.StdEncoding.EncodeToString(key.PublicKey().Bytes())},
		Secret:             CrewSealed{IV: bytesOf(12), CT: bytesOf(200)},
		Recovery:           CrewSlot{Type: CrewSlotRecovery, Iter: 600_000, Salt: bytesOf(16), IV: bytesOf(12), WK: bytesOf(48)},
	}
}

func TestCrewIdentityValid(t *testing.T) {
	if !newCrewIdentity(t).Valid() {
		t.Error("refuses what the app sends")
	}
	for name, spoil := range map[string]func(i *CrewIdentity){
		"no version":         func(i *CrewIdentity) { i.Version = 0 },
		"no key":             func(i *CrewIdentity) { i.Public = "" },
		"not on the curve":   func(i *CrewIdentity) { i.Public = bytesOf(65) },
		"too short":          func(i *CrewIdentity) { i.Public = bytesOf(64) },
		"no base64":          func(i *CrewIdentity) { i.Secret.IV = "???" },
		"secret not sealed":  func(i *CrewIdentity) { i.Secret.CT = bytesOf(16) },
		"far too large":      func(i *CrewIdentity) { i.Secret.CT = bytesOf(5000) },
		"slot for a device":  func(i *CrewIdentity) { i.Recovery.Type = CrewSlotDevice },
		"hardly any rounds":  func(i *CrewIdentity) { i.Recovery.Iter = 1000 },
		"rounds for a day":   func(i *CrewIdentity) { i.Recovery.Iter = 1 << 30 },
		"wrapped too little": func(i *CrewIdentity) { i.Recovery.WK = bytesOf(32) },
	} {
		identity := newCrewIdentity(t)
		if spoil(&identity); identity.Valid() {
			t.Error(name)
		}
	}
}

// What others get must not hold anything of what is only for the account.
func TestCrewPublicIdentityIsAllOthersSee(t *testing.T) {
	data, _ := json.Marshal(newCrewIdentity(t).CrewPublicIdentity)
	fields := map[string]any{}
	if err := json.Unmarshal(data, &fields); err != nil || len(fields) != 2 || fields["version"] == nil || fields["public"] == nil {
		t.Errorf("%s %v", data, err)
	}
}

func TestMayEncrypt(t *testing.T) {
	defer SetCrewEncryption("")
	anna, ben := &User{Username: "Anna"}, &User{Username: "ben"}
	for names, want := range map[string][2]bool{"": {}, " , ": {}, "anna": {true, false}, "ANNA, ben": {true, true}, "*": {true, true}, "ann": {}} {
		SetCrewEncryption(names)
		if got := [2]bool{anna.MayEncrypt(), ben.MayEncrypt()}; got != want {
			t.Errorf("%q: %v", names, got)
		}
	}
	SetCrewEncryption("*")
	if (*User)(nil).MayEncrypt() {
		t.Error("nobody at all")
	}
}
