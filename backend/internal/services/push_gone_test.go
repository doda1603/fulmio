package services

import (
	"errors"
	"reflect"
	"testing"
)

func TestSendWebPushDeletesGoneSubscriptions(t *testing.T) {
	store := &fakePushStore{}
	answers := map[string]error{
		"https://fcm.googleapis.com/fcm/send/gone":    &pushStatusError{code: 410},
		"https://updates.push.services.mozilla.com/x": &pushStatusError{code: 404},
		"https://web.push.apple.com/busy":             &pushStatusError{code: 429},
		"https://web.push.apple.com/down":             &pushStatusError{code: 503},
		"https://fcm.googleapis.com/fcm/send/net":     errors.New("dial tcp: timeout"),
		"https://fcm.googleapis.com/fcm/send/ok":      nil,
	}
	n := &PushNotifier{pushRepo: store, sendFn: func(endpoint, _, _ string, _ NotificationPayload) error {
		return answers[endpoint]
	}}
	for endpoint, want := range answers {
		if err := n.sendWebPush(endpoint, "", "", NotificationPayload{}); err != want {
			t.Errorf("sendWebPush(%s) = %v, want the send error %v", endpoint, err, want)
		}
	}
	got := map[string]bool{}
	for _, e := range store.gone {
		got[e] = true
	}
	want := map[string]bool{
		"https://fcm.googleapis.com/fcm/send/gone":    true,
		"https://updates.push.services.mozilla.com/x": true,
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("deleted %v, want only the gone ones %v", store.gone, want)
	}
}
