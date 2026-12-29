package models

import (
	"os"
	"regexp"
	"slices"
	"testing"
)

func TestLanguagesMatchFrontend(t *testing.T) {
	source, err := os.ReadFile("../../../frontend/src/lib/i18n/languages.ts")
	if err != nil {
		t.Skip("no frontend next to the backend")
	}
	var there []string
	for _, m := range regexp.MustCompile(`(?m)^\t(\w+): \{ name: `).FindAllSubmatch(source, -1) {
		there = append(there, string(m[1]))
	}
	if !slices.Equal(there, Languages) {
		t.Fatalf("frontend has %v, backend %v", there, Languages)
	}
}

func TestLanguageOr(t *testing.T) {
	for given, want := range map[string]string{"en": "en", "de": "de", "": "de", "EN": "de", "fr": "de", "en-GB": "de"} {
		if got := LanguageOr(given); got != want {
			t.Errorf("LanguageOr(%q) = %q, want %q", given, got, want)
		}
	}
}
