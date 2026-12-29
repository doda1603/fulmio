package services

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"

	"fulmio/backend/internal/models"
)

// fakeAPNs stands in for one of the two push services of Apple.
type fakeAPNs struct {
	paths   []string
	headers []http.Header
	bodies  []string
	code    int
	reason  string
}

func (f *fakeAPNs) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	body, _ := io.ReadAll(r.Body)
	f.paths, f.headers, f.bodies = append(f.paths, r.URL.Path), append(f.headers, r.Header), append(f.bodies, string(body))
	if f.code != 0 {
		http.Error(w, `{"reason":"`+f.reason+`"}`, f.code)
	}
}

func testAPNs(t *testing.T) (sender *apnsSender, production, sandbox *fakeAPNs, key *ecdsa.PrivateKey) {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	der, _ := x509.MarshalPKCS8PrivateKey(key)
	file := string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der}))
	if _, err := newAPNsSender(file, "K", "T", ""); err != nil {
		t.Fatalf("the file as it is: %v", err)
	}
	// As it comes from: base64 -i AuthKey.p8
	sender, err = newAPNsSender(base64.StdEncoding.EncodeToString([]byte(file))+"\n", "KEY1234567", "TEAM123456", "")
	if err != nil {
		t.Fatal(err)
	}
	production, sandbox = &fakeAPNs{}, &fakeAPNs{}
	one, two := httptest.NewServer(production), httptest.NewServer(sandbox)
	t.Cleanup(one.Close)
	t.Cleanup(two.Close)
	sender.production, sender.sandbox = one.URL, two.URL
	return sender, production, sandbox, key
}

var appleToken = strings.Repeat("0a", 32)

func TestAPNsSendsOnlyWhatTheDeviceCanRead(t *testing.T) {
	sender, production, sandbox, key := testAPNs(t)
	device := testDevice(t)
	count := 3
	payload := NotificationPayload{Title: "Anna", Body: "Kommst du heute Abend?", Url: "/crew?c=1", Tag: "crew-1", AppBadge: &count, TTL: 45 * time.Second, Urgent: true}
	before := time.Now()
	if err := sender.send(models.AppleDevice{Topic: "app.fulmio", Token: appleToken}, device.public, device.auth, payload); err != nil {
		t.Fatal(err)
	}
	if len(sandbox.paths) != 0 || len(production.paths) != 1 || production.paths[0] != "/3/device/"+appleToken {
		t.Fatalf("production %v, sandbox %v", production.paths, sandbox.paths)
	}
	head := production.headers[0]
	for name, want := range map[string]string{"apns-topic": "app.fulmio", "apns-push-type": "alert", "apns-priority": "10", "apns-collapse-id": payload.topic()} {
		if head.Get(name) != want {
			t.Errorf("%s: %q, want %q", name, head.Get(name), want)
		}
	}
	if until, _ := strconv.ParseInt(head.Get("apns-expiration"), 10, 64); until < before.Unix()+45 || until > time.Now().Unix()+45 {
		t.Errorf("kept until %d", until)
	}
	signed, err := jwt.Parse(strings.TrimPrefix(head.Get("Authorization"), "bearer "), func(*jwt.Token) (any, error) { return &key.PublicKey, nil },
		jwt.WithValidMethods([]string{"ES256"}), jwt.WithIssuer("TEAM123456"), jwt.WithIssuedAt())
	if err != nil || signed.Header["kid"] != "KEY1234567" {
		t.Errorf("sign-in: %v, %v", err, signed.Header)
	}

	body := production.bodies[0]
	for _, secret := range []string{"Anna", "Abend", "crew"} {
		if strings.Contains(body, secret) {
			t.Errorf("Apple can read %q in %s", secret, body)
		}
	}
	var sent apnsMessage
	if err := json.Unmarshal([]byte(body), &sent); err != nil {
		t.Fatal(err)
	}
	if sent.APS.MutableContent != 1 || sent.APS.Alert.LocKey == "" || sent.Sent < before.UnixMilli() {
		t.Errorf("without these the app cannot open it: %s", body)
	}
	want, _ := json.Marshal(payload)
	if got := device.open(t, unbase64(t, sent.Sealed)); string(got) != string(want) {
		t.Errorf("the device reads %s, want %s", got, want)
	}
}

func TestAPNsKnowsBothServicesAndOnlyOurApps(t *testing.T) {
	sender, production, sandbox, _ := testAPNs(t)
	device := testDevice(t)
	if err := sender.send(models.AppleDevice{Sandbox: true, Topic: "app.fulmio.test", Token: appleToken}, device.public, device.auth, NotificationPayload{Title: "x"}); err != nil {
		t.Fatal(err)
	}
	if len(sandbox.paths) != 1 || sandbox.headers[0].Get("apns-priority") != "5" || sandbox.headers[0].Get("apns-collapse-id") != "" {
		t.Errorf("sandbox got %v", sandbox.headers)
	}
	if err := sender.send(models.AppleDevice{Topic: "com.example.other", Token: appleToken}, device.public, device.auth, NotificationPayload{Title: "x"}); err == nil || pushGone(err) {
		t.Errorf("somebody else's app: %v", err)
	}
	if len(production.paths) != 0 {
		t.Errorf("production got %v", production.paths)
	}
}

func TestAPNsSignsInOnlyNowAndThen(t *testing.T) {
	sender, _, _, _ := testAPNs(t)
	now := time.Now()
	first, _ := sender.signIn(now)
	if again, _ := sender.signIn(now.Add(apnsSignInFor - time.Second)); again != first {
		t.Error("Apple refuses whoever signs in anew all the time")
	}
	if later, _ := sender.signIn(now.Add(apnsSignInFor)); later == first {
		t.Error("Apple refuses a sign-in that is an hour old")
	}
}

func TestAPNsOnlyForgetsDevicesThatAreGone(t *testing.T) {
	for _, tc := range []struct {
		code   int
		reason string
		gone   bool
	}{
		{410, "Unregistered", true},
		{410, "ExpiredToken", true},
		{400, "BadDeviceToken", true},
		{400, "DeviceTokenNotForTopic", false},
		{403, "InvalidProviderToken", false},
		{404, "BadPath", false},
		{429, "TooManyRequests", false},
		{503, "Shutdown", false},
	} {
		if err := apnsProblem(tc.code, []byte(`{"reason":"`+tc.reason+`"}`)); err == nil || pushGone(err) != tc.gone {
			t.Errorf("%d %s: %v, gone = %v", tc.code, tc.reason, err, pushGone(err))
		}
	}
}

func TestAPNsMessageFits(t *testing.T) {
	sender, production, _, _ := testAPNs(t)
	device := testDevice(t)
	if err := sender.send(models.AppleDevice{Topic: "app.fulmio", Token: appleToken}, device.public, device.auth, NotificationPayload{Title: "t", Body: strings.Repeat("ü", 5000)}); err != nil {
		t.Fatal(err)
	}
	if size := len(production.bodies[0]); size > 4096 || size < 3500 {
		t.Errorf("%d bytes, Apple takes 4096", size)
	}
}

func TestAPNsKeySaysNothingAboutItself(t *testing.T) {
	if sender, err := newAPNsSender(" ", "", "", ""); sender != nil || err != nil {
		t.Errorf("empty: %v, %v", sender, err)
	}
	for _, key := range []string{"no base64!", "c2VjcmV0", "-----BEGIN PRIVATE KEY-----\nsecret\n-----END PRIVATE KEY-----"} {
		if sender, err := newAPNsSender(key, "K", "T", ""); sender != nil || err == nil || strings.Contains(err.Error(), "secret") {
			t.Errorf("%q: %v, %v", key, sender, err)
		}
	}
	if _, err := newAPNsSender("x", "", "T", ""); err == nil {
		t.Error("a key without its ID")
	}
}

func TestSendPushReachesApple(t *testing.T) {
	sender, production, _, _ := testAPNs(t)
	device := testDevice(t)
	store := &fakePushStore{}
	n := &PushNotifier{pushRepo: store}
	endpoint := "apns:production:app.fulmio:" + appleToken
	if n.canSend(endpoint) || n.sendPush(endpoint, device.public, device.auth, NotificationPayload{}) != nil {
		t.Error("without the key of Apple nothing goes out, and nothing fails")
	}
	n.apns = sender
	if err := n.sendPush(endpoint, device.public, device.auth, NotificationPayload{Title: "x"}); err != nil || len(production.paths) != 1 {
		t.Errorf("%v, %v", err, production.paths)
	}
	production.code, production.reason = http.StatusGone, "Unregistered"
	if err := n.sendPush(endpoint, device.public, device.auth, NotificationPayload{Title: "x"}); !pushGone(err) || len(store.gone) != 1 {
		t.Errorf("gone: %v, deleted %v", err, store.gone)
	}
}
