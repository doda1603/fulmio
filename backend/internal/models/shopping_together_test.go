package models

import (
	"strings"
	"testing"
)

func TestSaveShoppingTemplateRequestClean(t *testing.T) {
	amount, blank := " 500g ", "  "
	req := SaveShoppingTemplateRequest{Name: " Lasagne ", Items: []ShoppingTemplateItem{
		{Name: " Hack ", Quantity: &amount}, {Name: "  "}, {Name: "Parmesan", Quantity: &blank},
	}}
	if err := req.Clean(); err != nil {
		t.Fatalf("clean: %v", err)
	}
	if req.Name != "Lasagne" || len(req.Items) != 2 || req.Items[0].Name != "Hack" ||
		*req.Items[0].Quantity != "500g" || req.Items[1].Quantity != nil {
		t.Fatalf("cleaned to %+v", req)
	}

	many := make([]ShoppingTemplateItem, maxShoppingTemplateItems+1)
	for i := range many {
		many[i].Name = "Ei"
	}
	one := []ShoppingTemplateItem{{Name: "Ei"}}
	for name, bad := range map[string]SaveShoppingTemplateRequest{
		"no name":   {Items: one},
		"long name": {Name: strings.Repeat("ä", maxShoppingTemplateName+1), Items: one},
		"no items":  {Name: "Leer", Items: []ShoppingTemplateItem{{Name: " "}}},
		"too many":  {Name: "Viel", Items: many},
		"long item": {Name: "Lang", Items: []ShoppingTemplateItem{{Name: strings.Repeat("x", 256)}}},
	} {
		if bad.Clean() == nil {
			t.Errorf("%s: accepted", name)
		}
	}
	// Characters count, not bytes
	umlauts := SaveShoppingTemplateRequest{Name: strings.Repeat("ä", maxShoppingTemplateName), Items: one}
	if err := umlauts.Clean(); err != nil {
		t.Errorf("name of %d umlauts: %v", maxShoppingTemplateName, err)
	}
}

func TestShoppingTemplateItemsRoundTrip(t *testing.T) {
	amount := "2"
	value, err := ShoppingTemplateItems{{Name: "Käse", Quantity: &amount}, {Name: "Brot"}}.Value()
	if err != nil {
		t.Fatal(err)
	}
	var back ShoppingTemplateItems
	if err := back.Scan([]byte(value.(string))); err != nil {
		t.Fatal(err)
	}
	if len(back) != 2 || back[0].Name != "Käse" || *back[0].Quantity != "2" || back[1].Quantity != nil {
		t.Fatalf("read back %+v", back)
	}
	if back.Scan(5) == nil {
		t.Error("a number was read as items")
	}
}

func TestSetUnavailableAge(t *testing.T) {
	for given, want := range map[int64]int64{-5: 0, 0: 0, 90: 90, 1 << 40: maxPurchaseAge} {
		if got := (SetUnavailableRequest{AgeSeconds: given}).Age(); got != want {
			t.Errorf("age of %d = %d, want %d", given, got, want)
		}
	}
}
