package api

import (
	"encoding/base64"
	"fmt"
	"testing"

	"golang.org/x/crypto/bcrypt"
)

func TestSaltOfNobody(t *testing.T) {
	key := nobodysKey("ein Geheimnis")
	same := func(a, b string) bool { return fmt.Sprint(saltOfNobody(key, a)) == fmt.Sprint(saltOfNobody(key, b)) }
	// The database takes these for the same name. If the answers differed only where nobody is, they would tell.
	for _, name := range []string{"anna", "ANNA", "Ánna", "a\u0301nna", "anna  "} {
		if !same("anna", name) {
			t.Errorf("%q gets another answer than anna", name)
		}
	}
	if same("anna", "ben") || fmt.Sprint(saltOfNobody(nobodysKey("ein anderes"), "anna")) == fmt.Sprint(saltOfNobody(key, "anna")) {
		t.Error("everybody gets the same")
	}
	old := 0
	for n := range 1000 {
		answer := saltOfNobody(key, fmt.Sprint("name", n))
		if len(answer) != 1 {
			t.Fatalf("%v looks like no real answer", answer)
		}
		if salt, ok := answer["old"].(string); ok {
			old++
			// Looks like one bcrypt has made: its last letter only stands for four bits
			if cost, err := bcrypt.Cost([]byte(salt + "0123456789012345678901234567890")); err != nil || cost != bcrypt.DefaultCost || len(salt) != 29 {
				t.Fatalf("%q: %v", salt, err)
			}
			if raw, err := bcryptLetters.Strict().DecodeString(salt[7:]); err != nil || len(raw) != 16 {
				t.Fatalf("%q: %v", salt, err)
			}
			continue
		}
		if raw, err := base64.StdEncoding.Strict().DecodeString(answer["salt"].(string)); err != nil || len(raw) != 16 {
			t.Fatalf("%v: %v", answer, err)
		}
	}
	if old < 200 || old > 300 {
		t.Errorf("%d of 1000 look like old accounts, so few or many would stand out", old)
	}
}
