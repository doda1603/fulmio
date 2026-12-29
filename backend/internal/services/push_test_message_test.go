package services

import (
	"testing"
	"time"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
)

func TestDeviceTestReachesOnlyTheDeviceThatAsks(t *testing.T) {
	store := &fakePushStore{subs: []models.PushSubscription{
		{UserID: "anna", Endpoint: "https://web.push.apple.com/phone", Enabled: true},
		{UserID: "anna", Endpoint: "https://fcm.googleapis.com/fcm/send/mac", Enabled: true},
		{UserID: "anna", Endpoint: "https://fcm.googleapis.com/fcm/send/off"},
		{UserID: "anna", Endpoint: "https://fcm.googleapis.com/fcm/send/gone", Enabled: true},
		{UserID: "ben", Endpoint: "https://fcm.googleapis.com/fcm/send/ben", Enabled: true},
	}}
	var sent []sentPush
	n := &PushNotifier{pushRepo: store, sendFn: func(endpoint, _, _ string, payload NotificationPayload) error {
		if endpoint == "https://fcm.googleapis.com/fcm/send/gone" {
			return &pushStatusError{code: 410}
		}
		sent = append(sent, sentPush{endpoint, payload})
		return nil
	}}

	got, err := n.SendDeviceTest("anna", "https://web.push.apple.com/phone", "m1")
	if err != nil || !got.Accepted || got.Gone || len(sent) != 1 || sent[0].endpoint != "https://web.push.apple.com/phone" || sent[0].payload.Data["test"] != "m1" {
		t.Fatalf("got %+v, %v, sent %+v", got, err, sent)
	}
	// Switched off, dead, or of somebody else: the device has to sign up anew
	for _, endpoint := range []string{"https://fcm.googleapis.com/fcm/send/off", "https://fcm.googleapis.com/fcm/send/gone", "https://fcm.googleapis.com/fcm/send/ben", "https://fcm.googleapis.com/x"} {
		if got, err := n.SendDeviceTest("anna", endpoint, "m2"); err != nil || got.Accepted || !got.Gone {
			t.Errorf("%s: %+v, %v", endpoint, got, err)
		}
	}
	if len(sent) != 1 {
		t.Errorf("sent %+v", sent)
	}
}

func TestPushKeepsWhatIsStillWorthReading(t *testing.T) {
	if got := (NotificationPayload{}).keepSeconds(); got != 3600 {
		t.Errorf("default %d", got)
	}
	if got := (NotificationPayload{TTL: pushKeepMessage}).keepSeconds(); got != 7*24*3600 {
		t.Errorf("message %d", got)
	}
	if got := (NotificationPayload{TTL: pushKeepCall}).keepSeconds(); got != 45 {
		t.Errorf("call %d", got)
	}
}

func TestPushTopicIsOnePerTag(t *testing.T) {
	a, b := NotificationPayload{Tag: "crew-1"}.topic(), NotificationPayload{Tag: "crew-2"}.topic()
	if len(a) != 32 || a == b || a != (NotificationPayload{Tag: "crew-1"}).topic() {
		t.Errorf("%q %q", a, b)
	}
	if got := (NotificationPayload{}).topic(); got != "" {
		t.Errorf("without a tag %q", got)
	}
}

func TestCrewMessagesWaitForAPhoneThatIsOff(t *testing.T) {
	payload := crewPushPayload(german, repository.CrewSent{Channel: models.CrewChannel{ID: "c1", Name: "haus"}, Message: models.CrewMessage{AuthorName: "Anna", Body: "Hallo"}}, "Familie", false)
	if time.Duration(payload.keepSeconds())*time.Second < 24*time.Hour {
		t.Errorf("kept for %d seconds", payload.keepSeconds())
	}
	if payload.Urgent {
		t.Error("urgent is only what is meant for one person")
	}
}
