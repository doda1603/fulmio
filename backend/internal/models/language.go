package models

import "slices"

// Languages the app speaks. The frontend has the same list (src/lib/i18n/languages.ts), a test compares both.
var Languages = []string{"de", "en"}

// DefaultLanguage is the one of accounts from before there was a choice.
const DefaultLanguage = "de"

func IsLanguage(language string) bool {
	return slices.Contains(Languages, language)
}

// LanguageOr returns language if the app speaks it, else the default. Registering must not fail over it.
func LanguageOr(language string) string {
	if IsLanguage(language) {
		return language
	}
	return DefaultLanguage
}
