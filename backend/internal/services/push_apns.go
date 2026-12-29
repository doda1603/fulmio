package services

import (
	"bytes"
	"crypto/ecdsa"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"

	"fulmio/backend/internal/models"
)

const (
	apnsProduction = "https://api.push.apple.com"
	apnsSandbox    = "https://api.sandbox.push.apple.com"
	// Apple refuses a sign-in older than an hour, and a new one within 20 minutes.
	apnsSignInFor = 45 * time.Minute
	// defaultAPNsTopic is the identifier of our own app. APNS_TOPIC names another one.
	defaultAPNsTopic = "app.fulmio"
)

// apnsSender hands messages for the app on iPhone and iPad to Apple. As with
// fcmSender what they say is sealed for the device. Until the app has opened
// it (NotificationService.swift), there is only a sentence from the app itself.
type apnsSender struct {
	keyID, teamID, topic string
	key                  *ecdsa.PrivateKey
	// Replaced in tests
	production, sandbox string
	client              *http.Client

	mu     sync.Mutex
	signed string
	since  time.Time
}

// newAPNsSender reads the key for Apple's push service: the .p8 file as it is or in
// base64, its ID and that of the team. Nil without a key.
func newAPNsSender(key, keyID, teamID, topic string) (*apnsSender, error) {
	key = strings.TrimSpace(key)
	if key == "" {
		return nil, nil
	}
	if keyID == "" || teamID == "" {
		return nil, errors.New("APNS_KEY needs APNS_KEY_ID and APNS_TEAM_ID")
	}
	pem := []byte(key)
	if !strings.HasPrefix(key, "-----") {
		var err error
		if pem, err = base64.StdEncoding.DecodeString(strings.Join(strings.Fields(key), "")); err != nil {
			return nil, errors.New("APNS_KEY is neither a .p8 file nor base64")
		}
	}
	// Never pass on the error itself, it could quote from the key
	private, err := jwt.ParseECPrivateKeyFromPEM(pem)
	if err != nil {
		return nil, errors.New("APNS_KEY is not readable")
	}
	if topic == "" {
		topic = defaultAPNsTopic
	}
	return &apnsSender{keyID: keyID, teamID: teamID, topic: topic, key: private,
		production: apnsProduction, sandbox: apnsSandbox, client: webPushClient}, nil
}

// signIn returns the proof of who we are, the same one for apnsSignInFor.
func (a *apnsSender) signIn(now time.Time) (string, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.signed != "" && now.Sub(a.since) < apnsSignInFor {
		return a.signed, nil
	}
	claim := jwt.NewWithClaims(jwt.SigningMethodES256, jwt.MapClaims{"iss": a.teamID, "iat": now.Unix()})
	claim.Header["kid"] = a.keyID
	signed, err := claim.SignedString(a.key)
	if err != nil {
		return "", fmt.Errorf("apns: sign in: %w", err)
	}
	a.signed, a.since = signed, now
	return signed, nil
}

type apnsAlert struct {
	Title  string `json:"title"`
	LocKey string `json:"loc-key"`
}

type apnsMessage struct {
	APS struct {
		Alert          apnsAlert `json:"alert"`
		Sound          string    `json:"sound"`
		MutableContent int       `json:"mutable-content"`
	} `json:"aps"`
	Sealed string `json:"m"`
	// When it was sent, in milliseconds. By it the app knows which of two is newer.
	Sent int64 `json:"t"`
}

// send delivers one message to an iPhone or iPad.
func (a *apnsSender) send(device models.AppleDevice, p256dh, auth string, payload NotificationPayload) error {
	if device.Topic != a.topic && device.Topic != a.topic+".test" {
		return fmt.Errorf("apns: %q is not our app", device.Topic)
	}
	sealed, err := sealPush(p256dh, auth, pushText(payload))
	if err != nil {
		return err
	}
	now := time.Now()
	message := apnsMessage{Sealed: base64.RawURLEncoding.EncodeToString(sealed), Sent: now.UnixMilli()}
	message.APS.Alert = apnsAlert{Title: "Fulmio", LocKey: "push_unread"}
	message.APS.Sound, message.APS.MutableContent = "default", 1
	body, err := json.Marshal(message)
	if err != nil {
		return err
	}
	signed, err := a.signIn(now)
	if err != nil {
		return err
	}
	host := a.production
	if device.Sandbox {
		host = a.sandbox
	}
	req, err := http.NewRequest(http.MethodPost, host+"/3/device/"+device.Token, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "bearer "+signed)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("apns-topic", device.Topic)
	req.Header.Set("apns-push-type", "alert")
	req.Header.Set("apns-expiration", strconv.FormatInt(now.Unix()+int64(payload.keepSeconds()), 10))
	// 5 leaves it to the phone when it wakes up for that
	req.Header.Set("apns-priority", "5")
	if payload.Urgent {
		req.Header.Set("apns-priority", "10")
	}
	// The newest message of a channel takes the place of the one before
	if topic := payload.topic(); topic != "" {
		req.Header.Set("apns-collapse-id", topic)
	}
	resp, err := a.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusOK {
		return nil
	}
	answer, _ := io.ReadAll(io.LimitReader(resp.Body, 2048))
	return apnsProblem(resp.StatusCode, answer)
}

// apnsProblem reads the answer to a message Apple did not take. Only these say that
// the device is gone. A wrong key or topic must not delete every device.
func apnsProblem(code int, body []byte) error {
	var answer struct {
		Reason string `json:"reason"`
	}
	_ = json.Unmarshal(body, &answer)
	switch answer.Reason {
	case "Unregistered", "ExpiredToken", "BadDeviceToken":
		return &pushStatusError{code: http.StatusGone, body: answer.Reason}
	}
	if code == http.StatusNotFound || code == http.StatusGone {
		return fmt.Errorf("apns http %d: %s", code, answer.Reason)
	}
	return &pushStatusError{code: code, body: answer.Reason}
}
