package services

import (
	"log"
	"os"
	"sync"

	"fulmio/backend/internal/i18n"
	"fulmio/backend/internal/models"
	"fulmio/backend/internal/safe"
)

// shoppingNotificationStore is the part of the shopping list repository the notifier needs.
type shoppingNotificationStore interface {
	Notifications(userID string) (models.ShoppingNotifications, error)
}

// SetShoppingNotifications connects the notifier to the settings of the
// shopping list. Without it no message about a trip goes out.
func (n *PushNotifier) SetShoppingNotifications(store shoppingNotificationStore) {
	n.shoppingNotify = store
}

// ShoppingTrip is what the others on a list learn when someone goes shopping.
type ShoppingTrip struct {
	Shopper string
	// ListID and ListName are empty for the default list.
	ListID   string
	ListName string
	Open     int
}

func shoppingTripPayload(say i18n.Say, trip ShoppingTrip) NotificationPayload {
	list, link := trip.ListName, trip.ListID
	if link == "" {
		list, link = say("Gemeinsame Liste"), "default"
	}
	state := say("%d Artikel offen", trip.Open)
	switch trip.Open {
	case 0:
		state = say("noch leer")
	case 1:
		state = say("1 Artikel offen")
	}
	return NotificationPayload{
		Title: say("%s geht jetzt einkaufen", trip.Shopper),
		Body:  say("„%s“: %s. Fehlt noch etwas?", list, state),
		Icon:  "/icon-192.png",
		Url:   "/shopping-list?list=" + link,
	}
}

// SendShoppingTrip tells the others on the list and returns the names of those
// it reached. Quiet hours drop it: tomorrow the trip is over.
func (n *PushNotifier) SendShoppingTrip(trip ShoppingTrip, others []models.ShoppingListMember) []string {
	reached := []string{}
	if n.shoppingNotify == nil || len(others) == 0 {
		return reached
	}
	// Without keys nothing leaves the server, and nobody was reached
	if n.sendFn == nil && (os.Getenv("VAPID_PUBLIC_KEY") == "" || os.Getenv("VAPID_PRIVATE_KEY") == "") {
		return reached
	}
	ids := make([]string, len(others))
	for i, member := range others {
		ids[i] = member.UserID
	}
	prefs, err := n.pushRepo.GetPreferencesForUsers(ids)
	if err != nil {
		log.Printf("shopping trip push: %v", err)
		return reached
	}
	// All at once: the shopper waits for the answer, and a slow push service takes up to 15 seconds
	delivered := make([]bool, len(others))
	var wg sync.WaitGroup
	for i, member := range others {
		wg.Add(1)
		go func() {
			defer wg.Done()
			defer safe.Recover("shopping trip push")
			delivered[i] = n.tellAboutTrip(member.UserID, prefs[member.UserID], trip)
		}()
	}
	wg.Wait()
	for i, member := range others {
		if delivered[i] {
			reached = append(reached, member.Username)
		}
	}
	return reached
}

func (n *PushNotifier) tellAboutTrip(userID string, prefs models.PushPreferences, trip ShoppingTrip) bool {
	stored, err := n.pushRepo.GetByUser(userID)
	if err != nil {
		log.Printf("shopping trip push user=%s: %v", userID, err)
		return false
	}
	var devices []models.PushSubscription
	for _, sub := range stored {
		if sub.Enabled {
			devices = append(devices, sub)
		}
	}
	if len(devices) == 0 || prefs.InQuietHours(localTime(devices[0])) {
		return false
	}
	settings, err := n.shoppingNotify.Notifications(userID)
	if err != nil {
		log.Printf("shopping trip push user=%s: %v", userID, err)
		return false
	}
	if !settings.Trips || !n.userHasShoppingList(userID) {
		return false
	}
	return n.sendToDevices(devices, shoppingTripPayload(sayFor(devices), trip), "shopping trip")
}

// userHasShoppingList checks the module right, only for users about to get a push.
func (n *PushNotifier) userHasShoppingList(userID string) bool {
	if n.userRepo == nil {
		return true
	}
	user, err := n.userRepo.GetUserByID(userID)
	if err != nil || user == nil {
		return false
	}
	return user.EffectiveModules().ShoppingList
}
