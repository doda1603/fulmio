package repository

import (
	"errors"
	"os"
	"testing"

	"github.com/google/uuid"
	"github.com/jmoiron/sqlx"

	"fulmio/backend/internal/config"
	"fulmio/backend/internal/db"
	"fulmio/backend/internal/models"
)

// shoppingTestRepo connects to the test database, or skips the test.
func shoppingTestRepo(t *testing.T) (*ShoppingListRepository, *sqlx.DB) {
	t.Helper()
	if os.Getenv("SHOPPING_DB_TEST") != "1" {
		t.Skip("set SHOPPING_DB_TEST=1 to run against the database in cmd/.env")
	}
	envFile := os.Getenv("SHOPPING_DB_ENV")
	if envFile == "" {
		envFile = "../../cmd/.env"
	}
	if err := config.LoadEnvFile(envFile); err != nil {
		t.Fatalf("load env: %v", err)
	}
	cfg, err := db.GetConfigFromEnv()
	if err != nil {
		t.Fatalf("db config: %v", err)
	}
	conn, err := db.NewConnection(cfg)
	if err != nil {
		t.Fatalf("db connect: %v", err)
	}
	t.Cleanup(func() { conn.Close() })

	if err := NewUserRepository(conn).EnsureSchema(); err != nil {
		t.Fatalf("schema: %v", err)
	}
	repo := NewShoppingListRepository(conn)
	if err := repo.EnsureSchema(); err != nil {
		t.Fatalf("schema: %v", err)
	}
	return repo, conn
}

// TestShoppingItemRetry checks against a real database that the app can send
// the same change twice: a phone with bad reception repeats a request whose
// answer got lost. It also checks that nobody reaches an item of another
// account that way, that an empty quantity clears it, and that a purchase sent
// late is logged for the moment of the tap. It writes temporary
// items and removes them again, so it only runs on request:
//
//	SHOPPING_DB_TEST=1 go test ./internal/repository -run TestShoppingItemRetry -v
//
// It reads the connection from cmd/.env – point that at a test database, or
// set SHOPPING_DB_ENV to another file.
func TestShoppingItemRetry(t *testing.T) {
	repo, conn := shoppingTestRepo(t)
	anna := &models.User{ID: uuid.New().String(), Username: "anna"}
	ben := &models.User{ID: uuid.New().String(), Username: "ben"}
	t.Cleanup(func() {
		for _, user := range []*models.User{anna, ben} {
			conn.Exec(`DELETE FROM shopping_purchase_events WHERE owner_user_id = ?`, user.ID)
			conn.Exec(`DELETE FROM shopping_list_items WHERE user_id = ?`, user.ID)
		}
	})

	quantity := "2"
	req := &models.CreateShoppingListItemRequest{ID: uuid.New().String(), Name: "Milch", Quantity: &quantity}
	for try := 1; try <= 2; try++ {
		item, err := repo.CreateItemForUser(anna, req)
		if err != nil {
			t.Fatalf("create, try %d: %v", try, err)
		}
		if item.ID != req.ID {
			t.Fatalf("create, try %d: id %s, want %s", try, item.ID, req.ID)
		}
	}
	items, err := repo.ListItemsForUser(anna)
	if err != nil || len(items) != 1 {
		t.Fatalf("items after two tries: %d (%v), want 1", len(items), err)
	}

	// The same name with another id is still a duplicate
	if _, err := repo.CreateItemForUser(anna, &models.CreateShoppingListItemRequest{ID: uuid.New().String(), Name: "milch"}); !errors.Is(err, ErrDuplicateActive) {
		t.Errorf("same name: %v, want ErrDuplicateActive", err)
	}
	// Without an id the server picks one, as for older versions of the app
	bread, err := repo.CreateItemForUser(anna, &models.CreateShoppingListItemRequest{Name: "Brot"})
	if err != nil || bread.ID == "" {
		t.Errorf("without id: %+v, %v", bread, err)
	}
	// Someone else's id gives nothing away
	if item, err := repo.CreateItemForUser(ben, &models.CreateShoppingListItemRequest{ID: req.ID, Name: "Eier"}); err == nil {
		t.Errorf("ben got item %+v with anna's id", item)
	}
	if _, err := repo.CreateItemForUser(anna, &models.CreateShoppingListItemRequest{ListID: uuid.New().String(), Name: "Eier"}); !errors.Is(err, ErrListNotFound) {
		t.Errorf("unknown list: %v, want ErrListNotFound", err)
	}

	// Checked off twice is one purchase
	for try := 1; try <= 2; try++ {
		item, err := repo.SetPurchasedForUser(anna, req.ID, true, 3*3600)
		if err != nil || !item.IsPurchased || item.PurchaseCount != 1 {
			t.Fatalf("check off, try %d: %+v, %v", try, item, err)
		}
	}
	// Sent three hours late, but logged for the moment of the tap
	events, err := repo.PurchaseEvents(anna, "")
	if err != nil || len(events) != 1 {
		t.Fatalf("purchases: %d (%v), want 1", len(events), err)
	}
	var age int64
	if err := conn.Get(&age, `SELECT TIMESTAMPDIFF(SECOND, purchased_at, NOW()) FROM shopping_purchase_events WHERE owner_user_id = ?`, anna.ID); err != nil || age < 3*3600 || age > 3*3600+60 {
		t.Errorf("purchase is %d s old (%v), want three hours", age, err)
	}
	// A wrong tap taken back an hour after it, also sent late
	if _, err := repo.SetPurchasedForUser(anna, req.ID, false, 2*3600); err != nil {
		t.Fatalf("take back: %v", err)
	}
	if events, err := repo.PurchaseEvents(anna, ""); err != nil || len(events) != 0 {
		t.Errorf("purchases after taking back: %d (%v), want 0", len(events), err)
	}

	empty := ""
	item, err := repo.UpdateItemForUser(anna, req.ID, &models.UpdateShoppingListItemRequest{Quantity: &empty})
	if err != nil || item.Quantity != nil {
		t.Errorf("empty quantity: %v, %v, want none", item.Quantity, err)
	}
}
