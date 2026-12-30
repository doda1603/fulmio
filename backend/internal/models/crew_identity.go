package models

import (
	"crypto/ecdh"
	"encoding/base64"
	"strings"
	"sync/atomic"
	"time"
)

// Keys for encrypted conversations between two people. They are made on the
// devices (lib/crew/identity.ts). What lies here the server can keep and hand
// out, but not open: the codes for it never leave the devices.

const (
	// CrewMaxIdentities is how often somebody can begin anew
	CrewMaxIdentities = 50
	// CrewPassTime is how long the code for another device is valid
	CrewPassTime = 10 * time.Minute

	CrewSlotRecovery = "recovery"
	CrewSlotDevice   = "device"

	crewSlotMinRounds = 600_000
	crewSlotMaxRounds = 5_000_000
)

// CrewSlot is the root key of an account, wrapped with one of its codes.
type CrewSlot struct {
	Type string `json:"type"`
	Iter int    `json:"iter"`
	Salt string `json:"salt"`
	IV   string `json:"iv"`
	WK   string `json:"wk"`
}

// CrewSealed is the private key, encrypted with the root key.
type CrewSealed struct {
	IV string `json:"iv"`
	CT string `json:"ct"`
}

// CrewPublicIdentity is what others may know: the public key and which one it is.
type CrewPublicIdentity struct {
	Version int    `json:"version" db:"version"`
	Public  string `json:"public" db:"public_key"`
}

// CrewIdentity is everything of it, for the account alone.
type CrewIdentity struct {
	CrewPublicIdentity
	Secret   CrewSealed `json:"secret"`
	Recovery CrewSlot   `json:"recovery"`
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
func (s CrewSlot) Valid(kind string) bool {
	return s.Type == kind && s.Iter >= crewSlotMinRounds && s.Iter <= crewSlotMaxRounds &&
		b64Length(s.Salt) == 16 && b64Length(s.IV) == 12 && b64Length(s.WK) == 32+16
}

func (i CrewIdentity) Valid() bool {
	point, err := base64.StdEncoding.Strict().DecodeString(i.Public)
	if err != nil {
		return false
	}
	// Refuses what is no point of the curve
	if _, err := ecdh.P256().NewPublicKey(point); err != nil {
		return false
	}
	size := b64Length(i.Secret.CT)
	return i.Version > 0 && b64Length(i.Secret.IV) == 12 && size > 16 && size <= 1024 && i.Recovery.Valid(CrewSlotRecovery)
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
