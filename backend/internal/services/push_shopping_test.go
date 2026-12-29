package services

import (
	"errors"
	"reflect"
	"sort"
	"sync"
	"testing"

	"fulmio/backend/internal/models"
)

type fakeShoppingSettings map[string]bool

func (f fakeShoppingSettings) Notifications(userID string) (models.ShoppingNotifications, error) {
	if on, ok := f[userID]; ok {
		return models.ShoppingNotifications{Trips: on}, nil
	}
	return models.ShoppingNotifications{Trips: true}, nil
}

func TestSendShoppingTripReachesWhoWantsIt(t *testing.T) {
	sub := func(user, endpoint string, enabled bool) models.PushSubscription {
		return models.PushSubscription{ID: endpoint, UserID: user, Endpoint: endpoint, TimeZone: "UTC", Enabled: enabled}
	}
	asleep := models.DefaultPushPreferences("asleep")
	asleep.QuietEnabled, asleep.QuietStart, asleep.QuietEnd = true, "00:00", "23:59"
	store := &fakePushStore{
		subs: []models.PushSubscription{
			sub("anna", "anna-phone", true), sub("anna", "anna-laptop", true), sub("anna", "anna-old", false),
			sub("muted", "muted", true), sub("asleep", "asleep", true), sub("switched-off", "off", false),
			sub("broken", "broken", true), sub("stranger", "stranger", true),
		},
		prefs: map[string]models.PushPreferences{"asleep": asleep},
	}
	var mu sync.Mutex
	var got []string
	n := &PushNotifier{pushRepo: store, sendFn: func(endpoint, _, _ string, payload NotificationPayload) error {
		mu.Lock()
		defer mu.Unlock()
		if endpoint == "broken" {
			return errors.New("push service down")
		}
		if payload.Title != "Ben geht jetzt einkaufen" || payload.Body != "„Unsere Liste“: 3 Artikel offen. Fehlt noch etwas?" ||
			payload.Url != "/shopping-list?list=l1" {
			t.Errorf("payload = %+v", payload)
		}
		got = append(got, endpoint)
		return nil
	}}
	member := func(id string) models.ShoppingListMember { return models.ShoppingListMember{UserID: id, Username: id} }
	others := []models.ShoppingListMember{
		member("muted"), member("asleep"), member("switched-off"), member("no-device"), member("broken"), member("anna"),
	}
	trip := ShoppingTrip{Shopper: "Ben", ListID: "l1", ListName: "Unsere Liste", Open: 3}

	if reached := n.SendShoppingTrip(trip, others); len(reached) != 0 {
		t.Fatalf("without settings it reached %v", reached)
	}
	n.SetShoppingNotifications(fakeShoppingSettings{"muted": false})
	reached := n.SendShoppingTrip(trip, others)
	sort.Strings(got)
	if !reflect.DeepEqual(reached, []string{"anna"}) || !reflect.DeepEqual(got, []string{"anna-laptop", "anna-phone"}) {
		t.Fatalf("reached %v on %v, want anna on her two active devices", reached, got)
	}
}

func TestShoppingTripPayloadForTheDefaultList(t *testing.T) {
	p := shoppingTripPayload(german, ShoppingTrip{Shopper: "Ben", Open: 0})
	if p.Body != "„Gemeinsame Liste“: noch leer. Fehlt noch etwas?" || p.Url != "/shopping-list?list=default" {
		t.Fatalf("payload = %+v", p)
	}
}

// Without VAPID keys the sender would report success for a push that never left.
func TestShoppingTripReachesNobodyWithoutKeys(t *testing.T) {
	t.Setenv("VAPID_PUBLIC_KEY", "")
	t.Setenv("VAPID_PRIVATE_KEY", "")
	n := &PushNotifier{pushRepo: &fakePushStore{subs: []models.PushSubscription{{UserID: "anna", Endpoint: "x", Enabled: true}}}, shoppingNotify: fakeShoppingSettings{}}
	if reached := n.SendShoppingTrip(ShoppingTrip{Shopper: "Ben"}, []models.ShoppingListMember{{UserID: "anna", Username: "anna"}}); len(reached) != 0 {
		t.Fatalf("reached %v", reached)
	}
}
