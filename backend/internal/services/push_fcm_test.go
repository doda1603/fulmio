package services

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/golang-jwt/jwt/v5"
)

func unbase64(t *testing.T, text string) []byte {
	t.Helper()
	raw, err := base64.RawURLEncoding.DecodeString(text)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

// The example of RFC 8291, section 5. PushSealTest.java opens the same one.
func TestSealPushFollowsTheStandard(t *testing.T) {
	sender, err := ecdh.P256().NewPrivateKey(unbase64(t, "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"))
	if err != nil {
		t.Fatal(err)
	}
	sealed, err := sealPushWith(sender, unbase64(t, "DGv6ra1nlYgDCS1FRnbzlw"),
		"BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", "BTBZMqHH6r4Tts7J_aSIgg",
		[]byte("When I grow up, I want to be a watermelon"))
	if err != nil {
		t.Fatal(err)
	}
	want := "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN"
	if got := base64.RawURLEncoding.EncodeToString(sealed); got != want {
		t.Fatalf("sealed\n%s, want\n%s", got, want)
	}
	if len(sealed) != len("When I grow up, I want to be a watermelon")+sealOverhead {
		t.Errorf("sealing adds %d bytes, not %d", len(sealed)-41, sealOverhead)
	}
}

func TestSealPushRefusesBrokenKeys(t *testing.T) {
	key, secret := testDevice(t).public, "BTBZMqHH6r4Tts7J_aSIgg"
	for name, keys := range map[string][2]string{"no point on the curve": {strings.Repeat("A", 87), secret}, "no base64": {"%%%", secret}, "short secret": {key, "AAAA"}} {
		if _, err := sealPush(keys[0], keys[1], []byte("x")); err == nil {
			t.Errorf("%s: sealed all the same", name)
		}
	}
	// Some browsers write the usual base64 with padding
	raw := unbase64(t, key)
	if _, err := sealPush(base64.StdEncoding.EncodeToString(raw), "BTBZMqHH6r4Tts7J/aSIgg==", []byte("x")); err != nil {
		t.Errorf("usual base64: %v", err)
	}
}

type fakeDevice struct {
	key          *ecdh.PrivateKey
	public, auth string
}

func testDevice(t *testing.T) fakeDevice {
	t.Helper()
	key, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	secret := make([]byte, 16)
	rand.Read(secret)
	return fakeDevice{key, base64.RawURLEncoding.EncodeToString(key.PublicKey().Bytes()), base64.RawURLEncoding.EncodeToString(secret)}
}

// open is what the app does with a message.
func (d fakeDevice) open(t *testing.T, sealed []byte) []byte {
	t.Helper()
	salt, sender := sealed[:16], sealed[21:86]
	public, err := ecdh.P256().NewPublicKey(sender)
	if err != nil {
		t.Fatal(err)
	}
	shared, _ := d.key.ECDH(public)
	material, _ := hkdf.Key(sha256.New, shared, unbase64(t, d.auth), "WebPush: info\x00"+string(d.key.PublicKey().Bytes())+string(sender), 32)
	key, _ := hkdf.Key(sha256.New, material, salt, "Content-Encoding: aes128gcm\x00", 16)
	nonce, _ := hkdf.Key(sha256.New, material, salt, "Content-Encoding: nonce\x00", 12)
	block, _ := aes.NewCipher(key)
	gcm, _ := cipher.NewGCM(block)
	text, err := gcm.Open(nil, nonce, sealed[86:], nil)
	if err != nil || text[len(text)-1] != 2 {
		t.Fatalf("not readable: %v", err)
	}
	return text[:len(text)-1]
}

// fakeFCM stands in for both addresses at Google.
type fakeFCM struct {
	key      *rsa.PrivateKey
	signIns  int
	bodies   []string
	paths    []string
	answers  []int // Status per message, 200 after that
	lastBody string
}

func (g *fakeFCM) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path == "/token" {
		_ = r.ParseForm()
		claims := jwt.MapClaims{}
		_, err := jwt.ParseWithClaims(r.Form.Get("assertion"), claims, func(*jwt.Token) (any, error) { return &g.key.PublicKey, nil },
			jwt.WithValidMethods([]string{"RS256"}), jwt.WithAudience(fcmTokenURL), jwt.WithIssuer("fulmio@test.example"))
		if err != nil || claims["scope"] != fcmScope || r.Form.Get("grant_type") != "urn:ietf:params:oauth:grant-type:jwt-bearer" {
			http.Error(w, `{"error":"invalid_grant"}`, http.StatusBadRequest)
			return
		}
		g.signIns++
		_ = json.NewEncoder(w).Encode(map[string]any{"access_token": "access-" + string(rune('0'+g.signIns)), "expires_in": 3599})
		return
	}
	body, _ := io.ReadAll(r.Body)
	g.bodies, g.paths = append(g.bodies, string(body)), append(g.paths, r.URL.Path+" "+r.Header.Get("Authorization"))
	if len(g.answers) > 0 {
		code := g.answers[0]
		g.answers = g.answers[1:]
		if code != http.StatusOK {
			http.Error(w, g.lastBody, code)
			return
		}
	}
	_, _ = w.Write([]byte(`{"name":"projects/fulmio-test/messages/1"}`))
}

func testFCM(t *testing.T) (*fcmSender, *fakeFCM) {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	der, _ := x509.MarshalPKCS8PrivateKey(key)
	account, _ := json.Marshal(map[string]string{"type": "service_account", "project_id": "fulmio-test", "private_key_id": "k1",
		"client_email": "fulmio@test.example", "private_key": string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der}))})
	// As it comes from: base64 -i key.json
	sender, err := newFCMSender(base64.StdEncoding.EncodeToString(account) + "\n")
	if err != nil {
		t.Fatal(err)
	}
	if plain, err := newFCMSender(string(account)); err != nil || plain.project != "fulmio-test" {
		t.Fatalf("plain JSON: %v", err)
	}
	google := &fakeFCM{key: key}
	server := httptest.NewServer(google)
	t.Cleanup(server.Close)
	sender.tokenURL, sender.api = server.URL+"/token", server.URL
	return sender, google
}

func TestFCMSendsOnlyWhatTheDeviceCanRead(t *testing.T) {
	sender, google := testFCM(t)
	device := testDevice(t)
	count := 3
	payload := NotificationPayload{Title: "Anna", Body: "Kommst du heute Abend?", Url: "/crew?c=1", Tag: "crew-1", AppBadge: &count, TTL: 45 * time.Second, Urgent: true}
	for range 2 {
		if err := sender.send("dGVzdC1pbnN0YWxsYXRpb24", device.public, device.auth, payload); err != nil {
			t.Fatal(err)
		}
	}
	if google.signIns != 1 {
		t.Errorf("signed in %d times for two messages", google.signIns)
	}
	if want := "/v1/projects/fulmio-test/messages:send Bearer access-1"; google.paths[0] != want {
		t.Errorf("went to %q, want %q", google.paths[0], want)
	}
	body := google.bodies[0]
	for _, secret := range []string{"Anna", "Abend", "crew"} {
		if strings.Contains(body, secret) {
			t.Errorf("Google can read %q in %s", secret, body)
		}
	}
	var sent struct{ Message fcmMessage }
	if err := json.Unmarshal([]byte(body), &sent); err != nil {
		t.Fatal(err)
	}
	if sent.Message.FID != "dGVzdC1pbnN0YWxsYXRpb24" || sent.Message.Android != (fcmAndroid{"HIGH", "45s"}) {
		t.Errorf("sent %+v", sent.Message)
	}
	want, _ := json.Marshal(payload)
	if got := device.open(t, unbase64(t, sent.Message.Data["m"])); string(got) != string(want) {
		t.Errorf("the device reads %s, want %s", got, want)
	}
}

func TestFCMSignsInAgainWhenRefused(t *testing.T) {
	sender, google := testFCM(t)
	device := testDevice(t)
	google.answers = []int{http.StatusUnauthorized}
	if err := sender.send("dGVzdC1pbnN0YWxsYXRpb24", device.public, device.auth, NotificationPayload{Title: "x"}); err != nil {
		t.Fatal(err)
	}
	if google.signIns != 2 || len(google.bodies) != 2 {
		t.Errorf("%d sign-ins, %d messages", google.signIns, len(google.bodies))
	}
	google.answers = []int{http.StatusUnauthorized, http.StatusUnauthorized, http.StatusUnauthorized}
	if err := sender.send("dGVzdC1pbnN0YWxsYXRpb24", device.public, device.auth, NotificationPayload{Title: "x"}); err == nil || len(google.bodies) != 4 {
		t.Errorf("err %v after %d messages, want it to give up after the second", err, len(google.bodies))
	}
}

func TestFCMOnlyForgetsDevicesThatAreGone(t *testing.T) {
	detail := `{"error":{"code":%s,"message":"m","status":"%s","details":[{"@type":"type.googleapis.com/google.firebase.fcm.v1.FcmError","errorCode":"%s"}]}}`
	for _, tc := range []struct {
		code              int
		status, errorCode string
		gone              bool
	}{
		{404, "NOT_FOUND", "UNREGISTERED", true},
		{404, "NOT_FOUND", "", false}, // the project does not exist
		{403, "PERMISSION_DENIED", "SENDER_ID_MISMATCH", false},
		{400, "INVALID_ARGUMENT", "INVALID_ARGUMENT", false},
		{503, "UNAVAILABLE", "UNAVAILABLE", false},
	} {
		body := strings.NewReplacer("%s", "0").Replace(strings.Replace(strings.Replace(detail, `"status":"%s"`, `"status":"`+tc.status+`"`, 1), `"errorCode":"%s"`, `"errorCode":"`+tc.errorCode+`"`, 1))
		if err := fcmProblem(tc.code, []byte(body)); err == nil || pushGone(err) != tc.gone {
			t.Errorf("%d %s %s: %v, gone = %v", tc.code, tc.status, tc.errorCode, err, pushGone(err))
		}
	}
	if err := fcmProblem(404, []byte("<html>Not Found</html>")); err == nil || pushGone(err) {
		t.Errorf("a page instead of an answer: %v", err)
	}
}

func TestPushTextFits(t *testing.T) {
	waiting := make([]string, 100)
	for i := range waiting {
		waiting[i] = "crew-invitation-12345678"
	}
	read := func(payload NotificationPayload) NotificationPayload {
		t.Helper()
		text := pushText(payload)
		if len(text) > pushMaxText {
			t.Fatalf("%d bytes", len(text))
		}
		var back NotificationPayload
		if err := json.Unmarshal(text, &back); err != nil || !utf8.ValidString(back.Body) {
			t.Fatalf("not readable: %v", err)
		}
		return back
	}
	if back := read(NotificationPayload{Title: "t", Body: "short", Waiting: waiting[:20]}); len(back.Waiting) != 20 || back.Body != "short" {
		t.Errorf("shortened without need: %+v", back)
	}
	if back := read(NotificationPayload{Title: "t", Body: strings.Repeat("b", 600), Waiting: waiting}); back.Waiting != nil || len(back.Body) != 600 {
		t.Errorf("wants the text whole and no list at all: %d waiting, %d bytes", len(back.Waiting), len(back.Body))
	}
	for _, letter := range []string{"ü", "☔", "\"", "<"} {
		back := read(NotificationPayload{Title: "t", Body: strings.Repeat(letter, 5000)})
		if !strings.HasSuffix(back.Body, "…") || len(back.Body) < 300 {
			t.Errorf("%q: %d bytes left", letter, len(back.Body))
		}
	}
	// What FCM counts: keys and values
	if size := len("m") + base64.RawURLEncoding.EncodedLen(pushMaxText+sealOverhead); size > 4096 {
		t.Errorf("sealed it has %d bytes, FCM takes 4096", size)
	}
}

func TestFCMAccountSaysNothingAboutTheKey(t *testing.T) {
	if sender, err := newFCMSender("  "); sender != nil || err != nil {
		t.Errorf("empty: %v, %v", sender, err)
	}
	for _, account := range []string{"no base64!", "bm8ganNvbg==", `{"project_id":"p","client_email":"e","private_key":"very secret"}`, `{"project_id":"very secret`} {
		sender, err := newFCMSender(account)
		if sender != nil || err == nil || strings.Contains(err.Error(), "secret") {
			t.Errorf("%q: %v, %v", account, sender, err)
		}
	}
}

func TestSendPushGoesTheRightWay(t *testing.T) {
	t.Setenv("VAPID_PUBLIC_KEY", "")
	t.Setenv("VAPID_PRIVATE_KEY", "")
	sender, google := testFCM(t)
	device := testDevice(t)
	store := &fakePushStore{}
	n := &PushNotifier{pushRepo: store}
	const app = "fcm:dGVzdC1pbnN0YWxsYXRpb24"
	if n.canSend(app) || n.sendPush(app, device.public, device.auth, NotificationPayload{}) != nil {
		t.Error("without the key of Firebase nothing goes out, and nothing fails")
	}
	n.fcm = sender
	if !n.canSend(app) || n.canSend("https://web.push.apple.com/x") {
		t.Error("the keys of one way say nothing about the other")
	}
	google.answers, google.lastBody = []int{http.StatusNotFound}, `{"error":{"status":"NOT_FOUND","details":[{"errorCode":"UNREGISTERED"}]}}`
	if err := n.sendPush(app, device.public, device.auth, NotificationPayload{Title: "x"}); !pushGone(err) {
		t.Errorf("gone: %v", err)
	}
	if len(store.gone) != 1 || store.gone[0] != app {
		t.Errorf("deleted %v", store.gone)
	}
}
