// Package i18n is for what the server itself says to somebody: messages on a locked phone, and what
// went wrong. The German sentence stands in the code and is the key, as in the frontend. Its
// translations are in one file per language (english.go), a test finds sentences without one.
//
// What people can read before they have an account has a code instead (refuse in internal/api),
// and the app has the text: only an account has a language here.
package i18n

import "fmt"

// Say puts a German sentence into the language it was made for. args fill it in as in fmt.Sprintf,
// a translation may change their order (%[2]s). Without args the text is taken as it is.
type Say func(german string, args ...any) string

// The languages besides German, see models.Languages
var translations = map[string]map[string]string{
	"en": english,
}

// In speaks a language, German if it is none of ours.
func In(language string) Say {
	known := translations[language]
	return func(german string, args ...any) string {
		text, ok := known[german]
		if !ok {
			text = german
		}
		if len(args) == 0 {
			return text
		}
		return fmt.Sprintf(text, args...)
	}
}

// German tells whether sentences come out as they stand in the code. For what we only have in German.
func (say Say) German() bool { return say(ownName) == ownName }

var ownName = Mark("Deutsch")

// Knows tells whether a sentence would come out in that language and not in German.
func Knows(language, german string) bool {
	_, ok := translations[language][german]
	return ok
}

// Mark leaves a sentence as it is and tells the test that it is said later: because it is stored in
// German first, or because it goes to several people at once.
func Mark(german string) string { return german }

// All is one marked sentence in every language but German. Something that goes to
// several people at once carries them all, each app takes its own.
func All(german string) map[string]string {
	all := map[string]string{}
	for language, known := range translations {
		if text, ok := known[german]; ok {
			all[language] = text
		}
	}
	return all
}
