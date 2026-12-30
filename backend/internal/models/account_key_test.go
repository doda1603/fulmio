package models

import "testing"

// The devices calculate the same (frontend/src/lib/account/secrets.test.ts has these values too).
func TestSignInProofMatchesFrontend(t *testing.T) {
	const salt = "AAECAwQFBgcICQoLDA0ODw=="
	for password, want := range map[string]string{
		"Größe zählt 42": "ZLoA9sHoBL+dBrnij3ln8wUGtHTUul/cSd9Bq2FIxfA=",
		"correct horse":  "OZsSe2xvb1FpDSIkPHOU6tLwRWQtMiUtLEFcyfGwjWA=",
		// The same letters written in another way, and a space some keyboards leave
		"Gro\u0308ße za\u0308hlt 42 ": "ZLoA9sHoBL+dBrnij3ln8wUGtHTUul/cSd9Bq2FIxfA=",
	} {
		if got, err := SignInProof(password, salt); err != nil || got != want {
			t.Errorf("%q: %s %v", password, got, err)
		}
	}
	if _, err := SignInProof("x", "???"); err == nil {
		t.Error("takes a salt that is none")
	}
}

func TestAccountKeyValid(t *testing.T) {
	slot := func() *KeySlot { return &KeySlot{IV: bytesOf(12), WK: bytesOf(48)} }
	whole := func() *AccountKey {
		return &AccountKey{KeyShown: KeyShown{ID: "0123456789abcdef0123456789abcdef", Proof: bytesOf(32)}, Password: slot(), Recovery: slot()}
	}
	withoutCode := whole()
	withoutCode.Recovery = nil
	if !whole().Valid() || !withoutCode.Valid() {
		t.Error("refuses what the app sends")
	}
	if (*AccountKey)(nil).Valid() || (*SignIn)(nil).Valid() || (*KeySlot)(nil).Valid() {
		t.Error("takes nothing at all")
	}
	for name, spoil := range map[string]func(k *AccountKey){
		"no ID":             func(k *AccountKey) { k.ID = "" },
		"an ID in capitals": func(k *AccountKey) { k.ID = "0123456789ABCDEF0123456789ABCDEF" },
		"no proof":          func(k *AccountKey) { k.Proof = "" },
		"no password":       func(k *AccountKey) { k.Password = nil },
		"wrapped too much":  func(k *AccountKey) { k.Password.WK = bytesOf(500) },
		"half a code":       func(k *AccountKey) { k.Recovery.IV = "" },
	} {
		key := whole()
		if spoil(key); key.Valid() {
			t.Error(name)
		}
	}
	for _, s := range []SignIn{{}, {Salt: bytesOf(16)}, {Salt: bytesOf(8), Proof: bytesOf(32)}, {Salt: bytesOf(16), Proof: "das Passwort selbst"}} {
		if s.Valid() {
			t.Errorf("takes %+v", s)
		}
	}
}
