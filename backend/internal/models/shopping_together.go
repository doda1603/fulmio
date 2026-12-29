package models

import (
	"database/sql/driver"
	"encoding/json"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"
)

// ShoppingShopper is someone who is out shopping for a list right now.
type ShoppingShopper struct {
	UserID   string    `json:"user_id" db:"user_id"`
	Username string    `json:"username" db:"username"`
	Since    time.Time `json:"since" db:"started_at"`
}

// SetShoppingTripRequest starts or ends the shopping trip of the current user.
// An empty list id is the default list.
type SetShoppingTripRequest struct {
	ListID   string `json:"list_id"`
	Shopping bool   `json:"shopping"`
}

// ShoppingTripResult says who shops now and whom the message reached, so the
// page can name them instead of promising that everyone knows.
type ShoppingTripResult struct {
	Shoppers []ShoppingShopper `json:"shoppers"`
	// Others are the names of everyone else on the list.
	Others []string `json:"others"`
	// Notified are those of them a device of whom accepted the push.
	Notified []string `json:"notified"`
	// AlreadyTold is true when a message about this list reached someone just before, so none was sent.
	AlreadyTold bool `json:"already_told"`
}

// SetUnavailableRequest marks an item the store did not have, or takes the mark back.
type SetUnavailableRequest struct {
	Unavailable bool `json:"unavailable"`
	// AgeSeconds: see SetPurchasedRequest
	AgeSeconds int64 `json:"age_seconds"`
}

// Age is the age in seconds within sensible limits, 0 for "just now".
func (r SetUnavailableRequest) Age() int64 {
	return clampAge(r.AgeSeconds)
}

// ShoppingNotifications are a user's settings for messages about shared lists.
type ShoppingNotifications struct {
	Trips bool `json:"trips" db:"trips"`
}

// Limits of templates. They hold what goes into one dish or one evening.
const (
	MaxShoppingTemplates = 60
	// MaxShoppingLists counts those somebody has made and those they have joined
	MaxShoppingLists = 100
	// MaxShoppingItems per list, with everything bought before
	MaxShoppingItems = 2000
	// MaxShoppingPurchases per list, the oldest make room
	MaxShoppingPurchases      = 20_000
	maxShoppingTemplateItems  = 80
	maxShoppingTemplateName   = 80
	maxShoppingTemplateEntry  = 255
	maxShoppingTemplateAmount = 100
)

// ShoppingTemplateItem is one ingredient.
type ShoppingTemplateItem struct {
	Name     string  `json:"name"`
	Quantity *string `json:"quantity,omitempty"`
}

// ShoppingTemplateItems is stored as one JSON column: a template is always read and written as a whole.
type ShoppingTemplateItems []ShoppingTemplateItem

// Value implements driver.Valuer.
func (items ShoppingTemplateItems) Value() (driver.Value, error) {
	raw, err := json.Marshal(items)
	return string(raw), err
}

// Scan implements sql.Scanner.
func (items *ShoppingTemplateItems) Scan(src interface{}) error {
	switch raw := src.(type) {
	case []byte:
		return json.Unmarshal(raw, items)
	case string:
		return json.Unmarshal([]byte(raw), items)
	}
	return fmt.Errorf("shopping template: cannot read items from %T", src)
}

// ShoppingTemplate puts several items on the list at once, such as "Lasagne".
// It belongs to a list, so everyone who shares the list has it.
type ShoppingTemplate struct {
	ID        string                `json:"id" db:"id"`
	Name      string                `json:"name" db:"name"`
	Items     ShoppingTemplateItems `json:"items" db:"items"`
	UpdatedAt time.Time             `json:"updated_at" db:"updated_at"`
}

// SaveShoppingTemplateRequest creates or replaces a template.
type SaveShoppingTemplateRequest struct {
	ListID string                 `json:"list_id"`
	Name   string                 `json:"name"`
	Items  []ShoppingTemplateItem `json:"items"`
}

// TemplateError says what is wrong with a template: in German, and with a code for the texts of the app.
type TemplateError struct {
	Code  string
	Limit int
	Text  string
}

func (e *TemplateError) Error() string { return e.Text }

// Clean trims everything, drops empty entries and says what is wrong, always as a TemplateError.
func (r *SaveShoppingTemplateRequest) Clean() error {
	r.Name = strings.TrimSpace(r.Name)
	if r.Name == "" {
		return &TemplateError{Code: "template_nameless", Text: "Die Vorlage braucht einen Namen."}
	}
	if utf8.RuneCountInString(r.Name) > maxShoppingTemplateName {
		return &TemplateError{"template_name_too_long", maxShoppingTemplateName, fmt.Sprintf("Der Name darf höchstens %d Zeichen haben.", maxShoppingTemplateName)}
	}
	items := make([]ShoppingTemplateItem, 0, len(r.Items))
	for _, item := range r.Items {
		item.Name = strings.TrimSpace(item.Name)
		if item.Name == "" {
			continue
		}
		if item.Quantity != nil {
			if quantity := strings.TrimSpace(*item.Quantity); quantity != "" {
				item.Quantity = &quantity
			} else {
				item.Quantity = nil
			}
		}
		if utf8.RuneCountInString(item.Name) > maxShoppingTemplateEntry ||
			(item.Quantity != nil && utf8.RuneCountInString(*item.Quantity) > maxShoppingTemplateAmount) {
			return &TemplateError{Code: "ingredient_too_long", Text: "Eine Zutat ist zu lang."}
		}
		items = append(items, item)
	}
	if len(items) == 0 {
		return &TemplateError{Code: "template_empty", Text: "Die Vorlage braucht mindestens eine Zutat."}
	}
	if len(items) > maxShoppingTemplateItems {
		return &TemplateError{"template_too_long", maxShoppingTemplateItems, fmt.Sprintf("Eine Vorlage fasst höchstens %d Zutaten.", maxShoppingTemplateItems)}
	}
	r.Items = items
	return nil
}
