package api

import (
	"strings"
	"unicode/utf8"
)

// clip trims surrounding whitespace and cuts the text to at most max runes.
func clip(s string, max int) string {
	s = strings.TrimSpace(s)
	if utf8.RuneCountInString(s) <= max {
		return s
	}
	return string([]rune(s)[:max])
}
