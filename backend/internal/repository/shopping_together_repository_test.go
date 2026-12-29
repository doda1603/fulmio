package repository

import (
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	"fulmio/backend/internal/models"
)

// TestShoppingTogether checks trips, items the store did not have, templates
// and the message settings against a real database, and that a stranger gets
// at none of them. Like TestShoppingItemRetry it only runs on request:
//
//	SHOPPING_DB_TEST=1 go test ./internal/repository -run TestShoppingTogether -v
func TestShoppingTogether(t *testing.T) {
	repo, conn := shoppingTestRepo(t)
	anna := &models.User{ID: uuid.New().String(), Username: "anna"}
	ben := &models.User{ID: uuid.New().String(), Username: "ben"}
	stranger := &models.User{ID: uuid.New().String(), Username: "stranger"}
	list, err := repo.CreateList(anna, &models.CreateShoppingListRequest{Name: "Test zu zweit"})
	if err != nil {
		t.Fatalf("create list: %v", err)
	}
	t.Cleanup(func() {
		if err := repo.DeleteList(anna, list.ID); err != nil && !errors.Is(err, ErrListNotFound) {
			t.Errorf("clean up: %v", err)
		}
		for _, user := range []*models.User{anna, ben, stranger} {
			repo.deleteScope("default:" + user.ID)
			conn.Exec(`DELETE FROM shopping_notifications WHERE user_id = ?`, user.ID)
		}
	})
	if _, err := conn.Exec(`INSERT INTO shopping_list_shares (id, list_id, user_id, invited_by) VALUES (?, ?, ?, ?)`,
		uuid.New().String(), list.ID, ben.ID, anna.ID); err != nil {
		t.Fatalf("share: %v", err)
	}

	// ---- Trips
	start := func(user *models.User) bool {
		t.Helper()
		tell, err := repo.StartTrip(user, list.ID)
		if err != nil {
			t.Fatalf("start %s: %v", user.Username, err)
		}
		return tell
	}
	if !start(ben) {
		t.Error("the first trip tells nobody")
	}
	if start(ben) {
		t.Error("starting twice tells the others twice")
	}
	shoppers, err := repo.Shoppers(anna, list.ID)
	if err != nil || len(shoppers) != 1 || shoppers[0].UserID != ben.ID {
		t.Fatalf("anna sees %+v (%v), want ben", shoppers, err)
	}
	began := shoppers[0].Since
	// Also when the database runs in another time zone
	if off := time.Since(began).Abs(); off > time.Minute {
		t.Errorf("the trip that just began is %v off", off)
	}
	if err := repo.EndTrip(ben, list.ID); err != nil {
		t.Fatal(err)
	}
	if shoppers, _ := repo.Shoppers(anna, list.ID); len(shoppers) != 0 {
		t.Errorf("after the end still %+v", shoppers)
	}
	if start(ben) {
		t.Error("a second store minutes later tells the others again")
	}
	// Unless the message reached nobody
	if err := repo.ForgetTripMessage(ben, list.ID); err != nil {
		t.Fatal(err)
	}
	if !start(ben) {
		t.Error("nobody was reached, but the next start tells nobody either")
	}
	// Half an hour later it is news again, and a trip still running keeps its start
	conn.Exec(`UPDATE shopping_trips SET started_at = started_at - INTERVAL 40 MINUTE, notified_at = notified_at - INTERVAL 40 MINUTE WHERE scope = ? AND user_id = ?`, list.ID, ben.ID)
	if !start(ben) {
		t.Error("after 40 minutes nobody is told")
	}
	if shoppers, _ := repo.Shoppers(anna, list.ID); len(shoppers) != 1 || !shoppers[0].Since.Before(began) {
		t.Errorf("the running trip lost its start: %+v, began %v", shoppers, began)
	}
	// Forgotten trips end by themselves, and the next one starts afresh
	conn.Exec(`UPDATE shopping_trips SET started_at = started_at - INTERVAL 4 HOUR WHERE scope = ? AND user_id = ?`, list.ID, ben.ID)
	if shoppers, _ := repo.Shoppers(anna, list.ID); len(shoppers) != 0 {
		t.Errorf("after four hours still %+v", shoppers)
	}
	start(ben)
	if shoppers, _ := repo.Shoppers(anna, list.ID); len(shoppers) != 1 || shoppers[0].Since.Before(began) {
		t.Errorf("the new trip has the old start: %+v", shoppers)
	}

	// ---- Not in the store
	quantity := "2"
	milk, err := repo.CreateItemForUser(anna, &models.CreateShoppingListItemRequest{ID: uuid.New().String(), ListID: list.ID, Name: "Milch", Quantity: &quantity})
	if err != nil {
		t.Fatal(err)
	}
	marked, err := repo.SetUnavailableForUser(ben, milk.ID, true, 120)
	if err != nil || marked.UnavailableAt == nil || marked.IsPurchased {
		t.Fatalf("marked: %+v, %v", marked, err)
	}
	if off := (time.Since(*marked.UnavailableAt) - 2*time.Minute).Abs(); off > time.Minute {
		t.Errorf("marked two minutes ago, stored %v off", off)
	}
	if again, _ := repo.SetUnavailableForUser(ben, milk.ID, true, 0); !again.UnavailableAt.After(*marked.UnavailableAt) {
		t.Errorf("the age of a late tap is lost: %v, then %v", marked.UnavailableAt, again.UnavailableAt)
	}
	if back, _ := repo.SetUnavailableForUser(anna, milk.ID, false, 0); back.UnavailableAt != nil {
		t.Errorf("mark not taken back: %v", back.UnavailableAt)
	}
	repo.SetUnavailableForUser(ben, milk.ID, true, 0)
	if bought, err := repo.SetPurchasedForUser(ben, milk.ID, true, 0); err != nil || bought.UnavailableAt != nil {
		t.Errorf("bought but still marked: %+v, %v", bought, err)
	}
	repo.SetPurchasedForUser(ben, milk.ID, false, 0)

	lists, err := repo.GetListsForUser(ben)
	if err != nil || len(lists) != 1 || lists[0].OpenCount != 1 {
		t.Errorf("ben's lists: %+v (%v), want one with one open item", lists, err)
	}
	if name, open, err := repo.ListSummary(ben, list.ID); err != nil || name != "Test zu zweit" || open != 1 {
		t.Errorf("summary: %q, %d, %v", name, open, err)
	}

	// ---- Templates
	req := &models.SaveShoppingTemplateRequest{ListID: list.ID, Name: "Lasagne", Items: []models.ShoppingTemplateItem{{Name: "Hack", Quantity: &quantity}, {Name: "Käse"}}}
	id := uuid.New().String()
	if saved, err := repo.SaveTemplate(anna, id, req); err != nil || saved.ID != id || len(saved.Items) != 2 {
		t.Fatalf("save: %+v, %v", saved, err)
	}
	req.Name = "Lasagne für vier"
	if _, err := repo.SaveTemplate(ben, id, req); err != nil {
		t.Errorf("ben cannot change it: %v", err)
	}
	templates, err := repo.Templates(anna, list.ID)
	if err != nil || len(templates) != 1 || templates[0].Name != "Lasagne für vier" || *templates[0].Items[0].Quantity != "2" {
		t.Errorf("templates: %+v, %v", templates, err)
	}

	// ---- Someone who is not on the list
	if _, err := repo.StartTrip(stranger, list.ID); !errors.Is(err, ErrListNotFound) {
		t.Errorf("stranger starts a trip: %v", err)
	}
	if _, err := repo.Shoppers(stranger, list.ID); !errors.Is(err, ErrListNotFound) {
		t.Errorf("stranger sees the shoppers: %v", err)
	}
	if _, err := repo.OtherMembers(stranger, list.ID); !errors.Is(err, ErrListNotFound) {
		t.Errorf("stranger sees the members: %v", err)
	}
	if _, err := repo.SetUnavailableForUser(stranger, milk.ID, true, 0); err == nil {
		t.Error("stranger marks an item")
	}
	if _, err := repo.Templates(stranger, list.ID); !errors.Is(err, ErrListNotFound) {
		t.Errorf("stranger reads the templates: %v", err)
	}
	// With the id of a template he knows, from a list of his own
	steal := &models.SaveShoppingTemplateRequest{Name: "Meins", Items: req.Items}
	if _, err := repo.SaveTemplate(stranger, id, steal); !errors.Is(err, ErrTemplateNotFound) {
		t.Errorf("stranger takes over a template: %v", err)
	}
	if err := repo.DeleteTemplate(stranger, "", id); !errors.Is(err, ErrTemplateNotFound) {
		t.Errorf("stranger deletes a template: %v", err)
	}
	if others, err := repo.OtherMembers(stranger, ""); err != nil || len(others) != 0 {
		t.Errorf("a private default list has others: %+v, %v", others, err)
	}

	// ---- Settings
	if s, err := repo.Notifications(ben.ID); err != nil || !s.Trips {
		t.Errorf("messages are not on by default: %+v, %v", s, err)
	}
	for _, on := range []bool{false, true, false} {
		if err := repo.SaveNotifications(ben.ID, models.ShoppingNotifications{Trips: on}); err != nil {
			t.Fatal(err)
		}
		if s, _ := repo.Notifications(ben.ID); s.Trips != on {
			t.Errorf("saved %v, read %v", on, s.Trips)
		}
	}

	// ---- Leaving and deleting
	if err := repo.LeaveList(ben, list.ID); err != nil {
		t.Fatal(err)
	}
	if shoppers, _ := repo.Shoppers(anna, list.ID); len(shoppers) != 0 {
		t.Errorf("ben left but still shops: %+v", shoppers)
	}
	if err := repo.DeleteList(anna, list.ID); err != nil {
		t.Fatal(err)
	}
	var rest int
	conn.Get(&rest, `SELECT (SELECT COUNT(*) FROM shopping_templates WHERE scope = ?) + (SELECT COUNT(*) FROM shopping_trips WHERE scope = ?)`, list.ID, list.ID)
	if rest != 0 {
		t.Errorf("%d rows left after deleting the list", rest)
	}
}

// Looking at an invitation must not change anything, and a removed member must
// not find a way back with the code they know.
func TestShoppingInvitation(t *testing.T) {
	repo, _ := shoppingTestRepo(t)
	anna := &models.User{ID: uuid.New().String(), Username: "anna"}
	ben := &models.User{ID: uuid.New().String(), Username: "ben"}
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	list, err := repo.CreateList(anna, &models.CreateShoppingListRequest{Name: "Test Einladung"})
	must(err)
	t.Cleanup(func() { must(repo.DeleteList(anna, list.ID)) })
	share, err := repo.GenerateShareCode(anna, list.ID)
	must(err)

	look := func(user *models.User) models.ListInvitation {
		t.Helper()
		invitation, err := repo.Invitation(user, share.ShareCode)
		must(err)
		return *invitation
	}
	for range 2 {
		if got := look(ben); got.Name != "Test Einladung" || got.MemberCount != 1 || got.ListID != "" {
			t.Fatalf("ben only looks: %+v", got)
		}
	}
	if got := look(anna); got.ListID != list.ID {
		t.Errorf("anna is in already: %+v", got)
	}
	_, err = repo.JoinListByCode(ben, share.ShareCode)
	must(err)
	if got := look(ben); got.MemberCount != 2 || got.ListID != list.ID {
		t.Errorf("ben has joined: %+v", got)
	}

	must(repo.RemoveMember(anna, list.ID, ben.ID))
	if _, err := repo.Invitation(ben, share.ShareCode); !errors.Is(err, ErrInvalidShareCode) {
		t.Errorf("the old code after ben was removed: %v", err)
	}
	if _, err := repo.JoinListByCode(ben, share.ShareCode); !errors.Is(err, ErrInvalidShareCode) {
		t.Errorf("ben joins again: %v", err)
	}
}
