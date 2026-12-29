package repository

import (
	"errors"
	"fmt"
	"testing"

	"github.com/google/uuid"

	"fulmio/backend/internal/models"
)

// Without a limit one account could fill the database, and everything it has
// stored is loaded at once. Like the other tests against a database these only
// run on request, see TestShoppingItemRetry and crewTest.

func TestShoppingLimits(t *testing.T) {
	repo, conn := shoppingTestRepo(t)
	anna := &models.User{ID: uuid.New().String(), Username: "anna"}
	ben := &models.User{ID: uuid.New().String(), Username: "ben"}
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := conn.Exec(query, args...); err != nil {
			t.Fatal(err)
		}
	}
	t.Cleanup(func() {
		for _, user := range []*models.User{anna, ben} {
			conn.Exec(`DELETE FROM shopping_purchase_events WHERE owner_user_id = ?`, user.ID)
			conn.Exec(`DELETE i FROM shopping_list_items i LEFT JOIN shopping_lists l ON l.id = i.list_id WHERE i.user_id = ? OR l.owner_id = ?`, user.ID, user.ID)
			conn.Exec(`DELETE FROM shopping_list_shares WHERE user_id = ?`, user.ID)
			conn.Exec(`DELETE FROM shopping_lists WHERE owner_id = ?`, user.ID)
		}
	})
	fill := func(column, value string) {
		t.Helper()
		exec(fmt.Sprintf(`INSERT INTO shopping_list_items (id, %s, name, is_purchased, sort_order) SELECT UUID(), ?, CONCAT('a', seq), TRUE, seq FROM seq_1_to_%d`, column, models.MaxShoppingItems-1), value)
	}

	// The list everybody has, and one that was made
	fill("user_id", anna.ID)
	list, err := repo.CreateList(anna, &models.CreateShoppingListRequest{Name: "Voll"})
	if err != nil {
		t.Fatal(err)
	}
	fill("list_id", list.ID)
	for _, listID := range []string{"", list.ID} {
		last := &models.CreateShoppingListItemRequest{ID: uuid.New().String(), ListID: listID, Name: "der letzte"}
		if _, err := repo.CreateItemForUser(anna, last); err != nil {
			t.Fatalf("list %q: the last one still fits: %v", listID, err)
		}
		if _, err := repo.CreateItemForUser(anna, &models.CreateShoppingListItemRequest{ListID: listID, Name: "einer zu viel"}); !errors.Is(err, ErrTooManyItems) {
			t.Errorf("list %q: %v, want ErrTooManyItems", listID, err)
		}
		// Sent again because the answer got lost, and what is there already
		if _, err := repo.CreateItemForUser(anna, last); err != nil {
			t.Errorf("list %q: the same item again: %v", listID, err)
		}
	}
	if _, err := repo.CreateItemForUser(ben, &models.CreateShoppingListItemRequest{Name: "Brot"}); err != nil {
		t.Errorf("the list of ben is empty: %v", err)
	}

	// Lists: those of others count as well
	exec(fmt.Sprintf(`INSERT INTO shopping_lists (id, owner_id, name, created_at, updated_at) SELECT UUID(), ?, CONCAT('l', seq), NOW(), NOW() FROM seq_1_to_%d`, models.MaxShoppingLists-1), ben.ID)
	exec(`UPDATE shopping_lists SET share_code = ? WHERE id = ?`, "code"+anna.ID[:8], list.ID)
	if _, err := repo.JoinListByCode(ben, "code"+anna.ID[:8]); err != nil {
		t.Fatalf("one more fits: %v", err)
	}
	if _, err := repo.CreateList(ben, &models.CreateShoppingListRequest{Name: "zu viel"}); !errors.Is(err, ErrTooManyLists) {
		t.Errorf("one more list: %v, want ErrTooManyLists", err)
	}
	if err := repo.LeaveList(ben, list.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.CreateList(ben, &models.CreateShoppingListRequest{Name: "geht wieder"}); err != nil {
		t.Error(err)
	}
	if _, err := repo.JoinListByCode(ben, "code"+anna.ID[:8]); !errors.Is(err, ErrTooManyLists) {
		t.Errorf("join: %v, want ErrTooManyLists", err)
	}

	// The oldest purchase makes room for the newest
	exec(fmt.Sprintf(`INSERT INTO shopping_purchase_events (id, item_id, owner_user_id, name, purchased_by, purchased_at)
		SELECT UUID(), UUID(), ?, CONCAT('e', seq), ?, '2020-01-01' + INTERVAL seq MINUTE FROM seq_1_to_%d`, models.MaxShoppingPurchases), ben.ID, ben.ID)
	items, err := repo.ListItemsForUser(ben)
	if err != nil || len(items) != 1 {
		t.Fatal(len(items), err)
	}
	if _, err := repo.SetPurchasedForUser(ben, items[0].ID, true, 0); err != nil {
		t.Fatal(err)
	}
	var left struct {
		N      int `db:"n"`
		Oldest int `db:"oldest"`
		Newest int `db:"newest"`
	}
	if err := conn.Get(&left, `SELECT COUNT(*) AS n, SUM(name = 'e1') AS oldest, SUM(name = 'Brot') AS newest FROM shopping_purchase_events WHERE owner_user_id = ?`, ben.ID); err != nil {
		t.Fatal(err)
	}
	if left.N != models.MaxShoppingPurchases || left.Oldest != 0 || left.Newest != 1 {
		t.Errorf("purchases: %+v", left)
	}
}

func TestConsumptionLimits(t *testing.T) {
	f := crewTest(t, "anna", "ben")
	conn, repo := f.repo.db, NewConsumptionRepository(f.repo.db)
	f.must(repo.EnsureSchema())
	anna, ben := f.users["anna"], f.users["ben"]
	tables := []string{"consumption_readings", "consumption_meter_prices", "consumption_meters", "consumption_locations"}
	t.Cleanup(func() {
		for _, table := range tables {
			conn.Exec(`DELETE FROM `+table+` WHERE user_id IN (?, ?)`, anna, ben)
		}
	})
	full := func(what string, err error) {
		t.Helper()
		if !errors.Is(err, ErrConsumptionFull) {
			t.Errorf("%s: %v, want ErrConsumptionFull", what, err)
		}
	}
	home, err := repo.CreateLocation(anna, &models.CreateLocationRequest{Name: "Zuhause"})
	f.must(err)
	one, seven := 1.0, 7.0
	request := &models.CreateMeterRequest{LocationID: home.ID, Name: "Strom", MeterType: models.MeterTypeElectricity, Unit: "kWh"}
	meter, err := repo.CreateMeter(anna, request)
	f.must(err)

	_, err = conn.Exec(fmt.Sprintf(`INSERT INTO consumption_readings (id, meter_id, user_id, reading_date, value) SELECT UUID(), ?, ?, '1900-01-01' + INTERVAL seq DAY, seq FROM seq_1_to_%d`, models.MaxConsumptionReadings), meter.ID, anna)
	f.must(err)
	_, err = repo.CreateReading(anna, meter.ID, &models.CreateReadingRequest{ReadingDate: "2026-12-29", Value: &one})
	full("one more reading", err)
	if corrected, err := repo.CreateReading(anna, meter.ID, &models.CreateReadingRequest{ReadingDate: "1900-01-02", Value: &seven}); err != nil || corrected.Value != 7 {
		t.Errorf("a day that is there can still be corrected: %v", err)
	}

	price := 0.3
	_, err = conn.Exec(fmt.Sprintf(`INSERT INTO consumption_meter_prices (id, meter_id, user_id, valid_from) SELECT UUID(), ?, ?, '2000-01-01' + INTERVAL seq DAY FROM seq_1_to_%d`, models.MaxConsumptionPrices), meter.ID, anna)
	f.must(err)
	_, err = repo.CreatePricePeriod(anna, meter.ID, &models.CreatePricePeriodRequest{ValidFrom: "2026-01-01", PricePerUnit: &price})
	full("one more price", err)
	if _, err := repo.CreatePricePeriod(anna, meter.ID, &models.CreatePricePeriodRequest{ValidFrom: "2000-01-02", PricePerUnit: &price}); err != nil {
		t.Errorf("a price that is there can still be corrected: %v", err)
	}

	_, err = conn.Exec(fmt.Sprintf(`INSERT INTO consumption_meters (id, user_id, location_id, name, meter_type, unit) SELECT UUID(), ?, ?, CONCAT('m', seq), 'water', 'm³' FROM seq_1_to_%d`, models.MaxConsumptionMeters-1), anna, home.ID)
	f.must(err)
	_, err = repo.CreateMeter(anna, request)
	full("one more meter", err)
	_, err = conn.Exec(fmt.Sprintf(`INSERT INTO consumption_locations (id, user_id, name) SELECT UUID(), ?, CONCAT('o', seq) FROM seq_1_to_%d`, models.MaxConsumptionLocations-1), anna)
	f.must(err)
	_, err = repo.CreateLocation(anna, &models.CreateLocationRequest{Name: "zu viel"})
	full("one more place", err)

	if _, err := repo.CreateLocation(ben, &models.CreateLocationRequest{Name: "Zuhause"}); err != nil {
		t.Errorf("ben has nothing yet: %v", err)
	}
}
