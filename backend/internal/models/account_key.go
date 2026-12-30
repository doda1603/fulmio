package models

import (
	"crypto/hkdf"
	"crypto/pbkdf2"
	"crypto/sha256"
	"encoding/base64"
	"strings"

	"golang.org/x/text/unicode/norm"
)

// Signing in without the server getting to see the password, and the key that
// comes with it. Both are calculated on the devices
// (frontend/src/lib/account/secrets.ts), this is what arrives here.

// SignIn is how the server recognises a password: a random salt, and what a
// device makes of password and salt. Neither the password nor what it opens can
// be calculated from it.
type SignIn struct {
	Salt  string `json:"salt"`
	Proof string `json:"proof"`
}

func (s *SignIn) Valid() bool {
	return s != nil && b64Length(s.Salt) == 16 && IsProof(s.Proof)
}

// IsProof is the form of what a device makes of a password or a code.
func IsProof(text string) bool { return b64Length(text) == 32 }

// PasswordRounds is as many as in crypto/keySlots.ts (KDF_ITER).
const PasswordRounds = 600_000

// SignInProof does here what the devices do. Only for apps from before
// December 30, 2026, which still send the password itself.
func SignInProof(password, salt string) (string, error) {
	raw, err := base64.StdEncoding.DecodeString(salt)
	if err != nil {
		return "", err
	}
	stretched, err := pbkdf2.Key(sha256.New, norm.NFC.String(strings.TrimSpace(password)), raw, PasswordRounds, 32)
	if err != nil {
		return "", err
	}
	proof, err := hkdf.Key(sha256.New, stretched, make([]byte, sha256.Size), "fulmio sign-in 1", 32)
	return base64.StdEncoding.EncodeToString(proof), err
}

// KeySlot is the account key, wrapped with what a password or a recovery code gives.
type KeySlot struct {
	IV string `json:"iv"`
	WK string `json:"wk"`
}

func (s *KeySlot) Valid() bool {
	return s != nil && b64Length(s.IV) == 12 && b64Length(s.WK) == 32+16
}

// KeyShown says which account key a device has, and shows that it has it.
type KeyShown struct {
	ID    string `json:"id"`
	Proof string `json:"proof"`
}

func (k KeyShown) Valid() bool { return isHex(k.ID, 32) && IsProof(k.Proof) }

// AccountKey is what a device sends of a key that it has made or can open.
type AccountKey struct {
	KeyShown
	Password *KeySlot `json:"password"`
	// Recovery is missing if nobody has the code in hand
	Recovery *KeySlot `json:"recovery"`
}

func (k *AccountKey) Valid() bool {
	return k != nil && k.KeyShown.Valid() && k.Password.Valid() && (k.Recovery == nil || k.Recovery.Valid())
}

// KeptKey is what the server has of it.
type KeptKey struct {
	ID string `json:"id"`
	// Password is nil once somebody has set a password without having the key
	Password *KeySlot `json:"password"`
	// Recovery is nil as long as the code only resets the password
	Recovery *KeySlot `json:"recovery"`
}

// KeysAnswer goes to a device after the right password.
type KeysAnswer struct {
	Key *KeptKey `json:"key"`
	// CrewOnly: there is none, but Crew has keys from before. A device must not
	// begin with a new one then, nothing would open those any more.
	CrewOnly bool `json:"crew_only"`
}

func isHex(text string, length int) bool {
	return len(text) == length && strings.Trim(text, "0123456789abcdef") == ""
}
