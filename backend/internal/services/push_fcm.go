package services

import (
	"bytes"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/golang-jwt/jwt/v5"
)

const (
	fcmTokenURL = "https://oauth2.googleapis.com/token"
	fcmAPI      = "https://fcm.googleapis.com"
	fcmScope    = "https://www.googleapis.com/auth/firebase.messaging"
	// fcmMaxText is what may stand in a message before it is sealed. FCM takes
	// 4096 bytes, sealing adds sealOverhead and base64 a third.
	fcmMaxText = 2800
)

// fcmSender hands messages for the app on Android to Firebase Cloud Messaging.
// Google only carries them: what they say is sealed for the device, see sealPush.
type fcmSender struct {
	project string
	email   string
	keyID   string
	key     *rsa.PrivateKey
	// Replaced in tests
	tokenURL, api string
	client        *http.Client

	mu      sync.Mutex
	access  string
	expires time.Time
}

// newFCMSender reads FCM_SERVICE_ACCOUNT: the key file of a service account of the
// Firebase project, as it is or in base64. Nil without one.
func newFCMSender(account string) (*fcmSender, error) {
	account = strings.TrimSpace(account)
	if account == "" {
		return nil, nil
	}
	raw := []byte(account)
	if !strings.HasPrefix(account, "{") {
		var err error
		if raw, err = base64.StdEncoding.DecodeString(strings.Join(strings.Fields(account), "")); err != nil {
			return nil, errors.New("FCM_SERVICE_ACCOUNT is neither JSON nor base64")
		}
	}
	var file struct {
		ProjectID    string `json:"project_id"`
		PrivateKeyID string `json:"private_key_id"`
		PrivateKey   string `json:"private_key"`
		ClientEmail  string `json:"client_email"`
	}
	// Never pass on the error itself, it could quote from the key
	if json.Unmarshal(raw, &file) != nil || file.ProjectID == "" || file.ClientEmail == "" {
		return nil, errors.New("FCM_SERVICE_ACCOUNT is not the key file of a service account")
	}
	key, err := jwt.ParseRSAPrivateKeyFromPEM([]byte(file.PrivateKey))
	if err != nil {
		return nil, errors.New("FCM_SERVICE_ACCOUNT has no readable private_key")
	}
	return &fcmSender{project: file.ProjectID, email: file.ClientEmail, keyID: file.PrivateKeyID, key: key,
		tokenURL: fcmTokenURL, api: fcmAPI, client: webPushClient}, nil
}

// token returns the access Google gives for the key, for an hour each. Whoever
// comes meanwhile waits for the same one.
func (f *fcmSender) token(now time.Time) (string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.access != "" && now.Before(f.expires) {
		return f.access, nil
	}
	claim := jwt.NewWithClaims(jwt.SigningMethodRS256, jwt.MapClaims{
		"iss": f.email, "scope": fcmScope, "aud": fcmTokenURL, "iat": now.Unix(), "exp": now.Add(time.Hour).Unix(),
	})
	claim.Header["kid"] = f.keyID
	signed, err := claim.SignedString(f.key)
	if err != nil {
		return "", fmt.Errorf("fcm: sign in: %w", err)
	}
	resp, err := f.client.PostForm(f.tokenURL, url.Values{"grant_type": {"urn:ietf:params:oauth:grant-type:jwt-bearer"}, "assertion": {signed}})
	if err != nil {
		return "", fmt.Errorf("fcm: sign in: %w", err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 16<<10))
	var answer struct {
		AccessToken string `json:"access_token"`
		ExpiresIn   int    `json:"expires_in"`
		Error       string `json:"error"`
	}
	if err := json.Unmarshal(body, &answer); err != nil || resp.StatusCode != http.StatusOK || answer.AccessToken == "" {
		return "", fmt.Errorf("fcm: sign in: http %d %s", resp.StatusCode, answer.Error)
	}
	f.access, f.expires = answer.AccessToken, now.Add(time.Duration(answer.ExpiresIn)*time.Second-5*time.Minute)
	return f.access, nil
}

func (f *fcmSender) forgetToken(token string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.access == token {
		f.access = ""
	}
}

type fcmMessage struct {
	FID     string            `json:"fid"`
	Data    map[string]string `json:"data"`
	Android fcmAndroid        `json:"android"`
}

// No collapse_key: FCM only keeps four of them per device and drops the rest, somebody
// with more channels would lose messages. The app replaces those of a channel itself, by the tag.
type fcmAndroid struct {
	Priority string `json:"priority"`
	TTL      string `json:"ttl"`
}

// send delivers one message to the installation of the app with this ID.
func (f *fcmSender) send(installation, p256dh, auth string, payload NotificationPayload) error {
	sealed, err := sealPush(p256dh, auth, fcmText(payload))
	if err != nil {
		return err
	}
	message := fcmMessage{
		FID:     installation,
		Data:    map[string]string{"m": base64.RawURLEncoding.EncodeToString(sealed)},
		Android: fcmAndroid{Priority: "NORMAL", TTL: strconv.Itoa(payload.keepSeconds()) + "s"},
	}
	if payload.Urgent {
		message.Android.Priority = "HIGH"
	}
	body, err := json.Marshal(map[string]fcmMessage{"message": message})
	if err != nil {
		return err
	}
	for attempt := 0; ; attempt++ {
		token, err := f.token(time.Now())
		if err != nil {
			return err
		}
		err = f.post(token, body)
		var status *pushStatusError
		if attempt == 0 && errors.As(err, &status) && status.code == http.StatusUnauthorized {
			f.forgetToken(token)
			continue
		}
		return err
	}
}

func (f *fcmSender) post(token string, body []byte) error {
	req, err := http.NewRequest(http.MethodPost, f.api+"/v1/projects/"+url.PathEscape(f.project)+"/messages:send", bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	resp, err := f.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusOK {
		return nil
	}
	answer, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	return fcmProblem(resp.StatusCode, answer)
}

// fcmProblem reads the answer to a message FCM did not take. Only UNREGISTERED means
// that the app is gone from the device. A plain 404 is what a wrong project
// answers, and that must not delete every device.
func fcmProblem(code int, body []byte) error {
	var answer struct {
		Error struct {
			Status  string `json:"status"`
			Message string `json:"message"`
			Details []struct {
				ErrorCode string `json:"errorCode"`
			} `json:"details"`
		} `json:"error"`
	}
	_ = json.Unmarshal(body, &answer)
	reason := answer.Error.Status
	for _, detail := range answer.Error.Details {
		if detail.ErrorCode != "" {
			reason = detail.ErrorCode
		}
	}
	text := strings.TrimSpace(reason + " " + answer.Error.Message)
	switch {
	case reason == "UNREGISTERED":
		return &pushStatusError{code: http.StatusGone, body: text}
	case code == http.StatusNotFound || code == http.StatusGone:
		return fmt.Errorf("fcm http %d: %s", code, text)
	}
	return &pushStatusError{code: code, body: text}
}

// fcmText writes the message in the space FCM leaves. The list of what still
// waits goes first, an incomplete one would close what is unread. Then the end of the text.
func fcmText(payload NotificationPayload) []byte {
	text, _ := json.Marshal(payload)
	if len(text) > fcmMaxText {
		payload.Waiting = nil
		text, _ = json.Marshal(payload)
	}
	for len(text) > fcmMaxText && payload.Body != "" {
		// What JSON escapes takes more room than it has letters, so in steps
		keep := max(0, len(payload.Body)-max(8, (len(text)-fcmMaxText)/6))
		for keep > 0 && !utf8.RuneStart(payload.Body[keep]) {
			keep--
		}
		payload.Body = payload.Body[:keep]
		cut := payload
		if keep > 0 {
			cut.Body += "…"
		}
		text, _ = json.Marshal(cut)
	}
	return text
}
