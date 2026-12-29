package services

import (
	"log"

	"fulmio/backend/internal/i18n"
	"fulmio/backend/internal/models"
)

// DeviceTestResult says how far a test message for one device got.
type DeviceTestResult struct {
	// Configured is false without the keys for this kind of device: then nothing leaves the server.
	Configured bool `json:"configured"`
	// Accepted: the push service has taken it for the device.
	Accepted bool `json:"accepted"`
	// Gone: the push service does not know the device any more, it has to
	// subscribe anew.
	Gone bool `json:"gone"`
}

// SendDeviceTest sends a message to one device of the user, whatever the quiet
// hours and settings say. mark comes back with the message, by it the page
// knows that it has arrived.
func (n *PushNotifier) SendDeviceTest(userID, endpoint, mark string) (DeviceTestResult, error) {
	result := DeviceTestResult{Configured: n.canSend(endpoint)}
	subs, err := n.pushRepo.GetByUser(userID)
	if err != nil {
		return result, err
	}
	var device *models.PushSubscription
	for i := range subs {
		if subs[i].Endpoint == endpoint && subs[i].Enabled {
			device = &subs[i]
		}
	}
	if device == nil {
		result.Gone = true
		return result, nil
	}
	if !result.Configured {
		return result, nil
	}
	say := i18n.In(device.Language)
	err = n.sendPush(device.Endpoint, device.P256DH, device.Auth, NotificationPayload{
		Title:  say("Meldungen kommen an"),
		Body:   say("So meldet sich Fulmio auf diesem Gerät."),
		Icon:   "/icon-192.png",
		Url:    "/benachrichtigungen",
		Tag:    "push-test",
		Data:   map[string]string{"test": mark},
		TTL:    pushKeepCall,
		Urgent: true,
	})
	if err != nil {
		result.Gone = pushGone(err)
		log.Printf("push test failed user=%s: %v", userID, err)
		return result, nil
	}
	result.Accepted = true
	return result, nil
}
