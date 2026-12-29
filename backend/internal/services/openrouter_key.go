package services

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"time"
)

// OpenRouterKey is what OpenRouter says about a key. Money in dollars.
type OpenRouterKey struct {
	// Limit is the most the key may spend, nil without one. Remaining is what is
	// left of it, until it begins again: daily, weekly, monthly or never (empty).
	Limit     *float64 `json:"limit"`
	Remaining *float64 `json:"limit_remaining"`
	Reset     string   `json:"limit_reset"`
	// SpentToday also counts what was asked with it outside of Crew, the day is that of UTC
	SpentToday float64 `json:"usage_daily"`
	// FreeTier: the account has never bought credits
	FreeTier  bool   `json:"is_free_tier"`
	ExpiresAt string `json:"expires_at"`

	Management   bool `json:"is_management_key"`
	Provisioning bool `json:"is_provisioning_key"`
	// Page is where its owner finds the key at OpenRouter, nobody else sees anything there
	Page string `json:"page"`
}

const llmKeyPage = "https://openrouter.ai/keys/"

var (
	ErrLLMKeyUnknown = errors.New("openrouter: unknown key")
	// ErrLLMKeyMighty: such a key can make others, it is no key to ask models with
	ErrLLMKeyMighty = errors.New("openrouter: management key")
	// ErrLLMCodeSpent: the code of a sign-in was used already, or is older than ten minutes
	ErrLLMCodeSpent = errors.New("openrouter: code not accepted")
)

const llmKeyTimeout = 15 * time.Second

// AboutKey asks OpenRouter whether a key works and how much it may spend.
func (o *OpenRouter) AboutKey(ctx context.Context, key string) (OpenRouterKey, error) {
	ctx, cancel := context.WithTimeout(ctx, llmKeyTimeout)
	defer cancel()
	var answer struct {
		Data OpenRouterKey `json:"data"`
	}
	if key == "" {
		return answer.Data, ErrLLMKeyUnknown
	}
	err := o.getWith(ctx, key, "/key", &answer)
	var refused *LLMError
	if errors.As(err, &refused) && (refused.Status == http.StatusUnauthorized || refused.Status == http.StatusForbidden) {
		return answer.Data, ErrLLMKeyUnknown
	}
	if err == nil && (answer.Data.Management || answer.Data.Provisioning) {
		err = ErrLLMKeyMighty
	}
	hash := sha256.Sum256([]byte(key))
	answer.Data.Page = llmKeyPage + hex.EncodeToString(hash[:])
	return answer.Data, err
}

// KeyFor trades the code of a sign-in for a key of whoever has signed in.
func (o *OpenRouter) KeyFor(ctx context.Context, code, verifier string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, llmKeyTimeout)
	defer cancel()
	data, err := json.Marshal(map[string]string{"code": code, "code_verifier": verifier, "code_challenge_method": "S256"})
	if err != nil {
		return "", err
	}
	post, err := http.NewRequestWithContext(ctx, http.MethodPost, o.base+"/auth/keys", bytes.NewReader(data))
	if err != nil {
		return "", err
	}
	post.Header.Set("Content-Type", "application/json")
	response, err := o.client.Do(post)
	if err != nil {
		return "", err
	}
	defer response.Body.Close()
	switch response.StatusCode {
	case http.StatusOK:
	case http.StatusBadRequest, http.StatusForbidden, http.StatusNotFound:
		return "", ErrLLMCodeSpent
	default:
		return "", llmFailure(response)
	}
	var answer struct {
		Key string `json:"key"`
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, 64<<10)).Decode(&answer); err != nil {
		return "", err
	}
	if answer.Key == "" {
		return "", &LLMError{Message: "no key in the answer"}
	}
	return answer.Key, nil
}
