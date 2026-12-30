package repository

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"strings"
)

// PasswordVault encrypts everything in the database a password could be guessed
// from, with a secret from the environment (PASSWORD_SECRET). A copy of the
// database alone is not enough then. Whoever runs the server has both, against
// them only a good password helps.
type PasswordVault struct{ aead cipher.AEAD }

const (
	vaultForm  = "s1:"
	vaultLeast = 32
)

var (
	ErrVaultWeak = errors.New("PASSWORD_SECRET needs at least 32 characters")
	// ErrVaultShut: stored with another secret, or somebody has moved it to another account
	ErrVaultShut = errors.New("password vault: does not open, is PASSWORD_SECRET the one from before?")
)

// NewPasswordVault without a secret is nil: everything lies there as it is.
func NewPasswordVault(secret string) (*PasswordVault, error) {
	secret = strings.TrimSpace(secret)
	if secret == "" {
		return nil, nil
	}
	if len(secret) < vaultLeast {
		return nil, ErrVaultWeak
	}
	key, err := hkdf.Key(sha256.New, []byte(secret), nil, "fulmio passwords", 32)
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
	return &PasswordVault{aead: aead}, nil
}

// Seal ties a text to its account and to what it is. Nothing stays nothing.
func (v *PasswordVault) Seal(userID, what, text string) (string, error) {
	if v == nil || text == "" {
		return text, nil
	}
	nonce := make([]byte, v.aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return "", fmt.Errorf("password vault: %w", err)
	}
	return vaultForm + base64.RawStdEncoding.EncodeToString(v.aead.Seal(nonce, nonce, []byte(text), []byte(what+"/"+userID))), nil
}

// Open also takes what was stored before there was a secret.
func (v *PasswordVault) Open(userID, what, stored string) (string, error) {
	text, sealed := strings.CutPrefix(stored, vaultForm)
	if !sealed {
		return stored, nil
	}
	if v == nil {
		return "", ErrVaultShut
	}
	data, err := base64.RawStdEncoding.DecodeString(text)
	size := v.aead.NonceSize()
	if err != nil || len(data) < size {
		return "", ErrVaultShut
	}
	plain, err := v.aead.Open(nil, data[:size], data[size:], []byte(what+"/"+userID))
	if err != nil {
		return "", ErrVaultShut
	}
	return string(plain), nil
}
