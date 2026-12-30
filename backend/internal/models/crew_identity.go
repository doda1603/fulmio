package models

import (
	"crypto/ecdh"
	"encoding/base64"
	"encoding/json"
	"strings"
	"sync/atomic"
)

// Keys for encrypted conversations between two people. They are made on the
// devices (lib/crew/identity.ts). What lies here the server can keep and hand
// out, but not open: that takes the account key, see account_key.go.

const (
	// CrewMaxIdentities is how often somebody can begin anew
	CrewMaxIdentities = 50
	// CrewMaxSecret is room for all the private keys an account hands on (MOST in identity.ts)
	CrewMaxSecret = 16 << 10
)

// CrewSealed are the private keys, encrypted with the account key.
type CrewSealed struct {
	IV string `json:"iv"`
	CT string `json:"ct"`
}

func (s CrewSealed) Valid() bool {
	size := b64Length(s.CT)
	return b64Length(s.IV) == 12 && size > 16 && size <= CrewMaxSecret
}

// CrewPublicIdentity is what others may know: the public key and which one it is.
type CrewPublicIdentity struct {
	Version int    `json:"version" db:"version"`
	Public  string `json:"public" db:"public_key"`
}

// CrewIdentity is everything of it, for the account alone.
type CrewIdentity struct {
	CrewPublicIdentity
	Secret CrewSealed `json:"secret"`
	// KeyID is the account key that opens the secret, empty in one from before December 30, 2026
	KeyID string `json:"key_id"`
	// Recovery is only there in one from before: the root key, wrapped with the code Crew had then
	Recovery json.RawMessage `json:"recovery,omitempty"`
}

// b64Length is the number of bytes in a text, -1 if it is none.
func b64Length(text string) int {
	data, err := base64.StdEncoding.Strict().DecodeString(text)
	if err != nil {
		return -1
	}
	return len(data)
}

// Valid checks the form. Whether it can be opened only the devices know.
func (i CrewIdentity) Valid() bool {
	point, err := base64.StdEncoding.Strict().DecodeString(i.Public)
	if err != nil {
		return false
	}
	// Refuses what is no point of the curve
	if _, err := ecdh.P256().NewPublicKey(point); err != nil {
		return false
	}
	return i.Version > 0 && i.Secret.Valid() && isHex(i.KeyID, 32)
}

// crewEncrypts names the accounts that can already set up keys, see CREW_ENCRYPTION.
var crewEncrypts atomic.Pointer[map[string]bool]

// SetCrewEncryption takes user names with commas between them, or * for all.
// Until everything is encrypted (docs/crew-plan.md, step C) only those can try it.
func SetCrewEncryption(names string) {
	set := map[string]bool{}
	for _, name := range strings.Split(names, ",") {
		if name = strings.ToLower(strings.TrimSpace(name)); name != "" {
			set[name] = true
		}
	}
	crewEncrypts.Store(&set)
}

func (u *User) MayEncrypt() bool {
	set := crewEncrypts.Load()
	return u != nil && set != nil && ((*set)["*"] || (*set)[strings.ToLower(u.Username)])
}
