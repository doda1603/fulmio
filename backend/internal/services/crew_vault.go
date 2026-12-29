package services

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hkdf"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"strings"
	"time"

	"github.com/google/uuid"
)

// CrewVault seals the OpenRouter keys that owners leave for their servers. The
// database only ever sees the sealed form. The secret is in the environment
// (CREW_KEY_SECRET), so a copy of the database alone opens nothing.
type CrewVault struct {
	aead cipher.AEAD
	// Of the sign-in at OpenRouter, see Begin
	signIn []byte
}

const (
	crewVaultForm = "v1:"
	// Shorter ones are words, not secrets
	crewVaultLeast = 32
	// Long enough to open an account at OpenRouter and to buy credits first
	crewSignInTime = 2 * time.Hour
	crewSignInMark = 16 // bytes of the signature
)

var (
	ErrCrewVaultWeak = errors.New("crew vault: CREW_KEY_SECRET needs at least 32 characters")
	ErrCrewVaultShut = errors.New("crew vault: does not open")
	// ErrCrewSignIn: too late, begun by somebody else, or never begun
	ErrCrewSignIn = errors.New("crew: unknown sign-in at OpenRouter")
)

// NewCrewVault without a secret is nil: servers cannot have a key of their own then.
func NewCrewVault(secret string) (*CrewVault, error) {
	secret = strings.TrimSpace(secret)
	if secret == "" {
		return nil, nil
	}
	if len(secret) < crewVaultLeast {
		return nil, ErrCrewVaultWeak
	}
	key, err := hkdf.Key(sha256.New, []byte(secret), nil, "crew openrouter keys", 32)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	signIn, err := hkdf.Key(sha256.New, []byte(secret), nil, "crew openrouter sign-in", 32)
	if err != nil {
		return nil, err
	}
	return &CrewVault{aead: aead, signIn: signIn}, nil
}

// crewVaultPlace ties a sealed key to its server and to the person it belongs
// to. Copied to another row it does not open.
func crewVaultPlace(serverID, ownerID string) []byte { return []byte(serverID + "/" + ownerID) }

func (v *CrewVault) Seal(serverID, ownerID, key string) (string, error) {
	if v == nil {
		return "", ErrCrewVaultShut
	}
	nonce := make([]byte, v.aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return "", err
	}
	return crewVaultForm + base64.RawStdEncoding.EncodeToString(v.aead.Seal(nonce, nonce, []byte(key), crewVaultPlace(serverID, ownerID))), nil
}

// Open fails if the secret has changed since. An empty key is a failure too:
// it must never look like "no key of its own".
func (v *CrewVault) Open(serverID, ownerID, sealed string) (string, error) {
	text, known := strings.CutPrefix(sealed, crewVaultForm)
	if v == nil || !known {
		return "", ErrCrewVaultShut
	}
	data, err := base64.RawStdEncoding.DecodeString(text)
	if err != nil || len(data) < v.aead.NonceSize() {
		return "", ErrCrewVaultShut
	}
	size := v.aead.NonceSize()
	key, err := v.aead.Open(nil, data[:size], data[size:], crewVaultPlace(serverID, ownerID))
	if err != nil || len(key) == 0 {
		return "", ErrCrewVaultShut
	}
	return string(key), nil
}

// CrewSignIn is one way to OpenRouter and back (OAuth with PKCE). State goes
// along in the address, Challenge is what OpenRouter gets to see. The verifier
// it asks for at the end never leaves this server.
type CrewSignIn struct {
	State     string `json:"state"`
	Challenge string `json:"challenge"`
}

// Nothing is kept about a sign-in: whoever comes back may have taken an hour,
// and the server may have slept or been replaced meanwhile. So the state carries
// everything, signed for the one person who has begun. A link to somebody else's
// sign-in is worth nothing: they cannot finish it, and their key goes nowhere.
func (v *CrewVault) Begin(serverID, userID string, now time.Time) (CrewSignIn, error) {
	server, err := uuid.Parse(serverID)
	if err != nil || v == nil {
		return CrewSignIn{}, ErrCrewSignIn
	}
	state := binary.BigEndian.AppendUint64(server[:], uint64(now.Add(crewSignInTime).Unix()))
	nonce := make([]byte, 16)
	if _, err := rand.Read(nonce); err != nil {
		return CrewSignIn{}, err
	}
	state = append(state, nonce...)
	challenge := sha256.Sum256([]byte(v.verifier(state, userID)))
	state = append(state, v.sign("state", state, userID)[:crewSignInMark]...)
	return CrewSignIn{State: base64.RawURLEncoding.EncodeToString(state), Challenge: base64.RawURLEncoding.EncodeToString(challenge[:])}, nil
}

// Finish checks who comes back and names the server it was begun for.
func (v *CrewVault) Finish(state, userID string, now time.Time) (serverID, verifier string, err error) {
	data, err := base64.RawURLEncoding.DecodeString(state)
	if v == nil || err != nil || len(data) != 16+8+16+crewSignInMark {
		return "", "", ErrCrewSignIn
	}
	body, mark := data[:len(data)-crewSignInMark], data[len(data)-crewSignInMark:]
	if !hmac.Equal(mark, v.sign("state", body, userID)[:crewSignInMark]) || now.Unix() > int64(binary.BigEndian.Uint64(body[16:24])) {
		return "", "", ErrCrewSignIn
	}
	return uuid.UUID(body[:16]).String(), v.verifier(body, userID), nil
}

func (v *CrewVault) verifier(body []byte, userID string) string {
	return base64.RawURLEncoding.EncodeToString(v.sign("verifier", body, userID))
}

func (v *CrewVault) sign(what string, body []byte, userID string) []byte {
	mac := hmac.New(sha256.New, v.signIn)
	mac.Write([]byte(what + "/" + userID + "/"))
	mac.Write(body)
	return mac.Sum(nil)
}
