package api

import (
	"slices"
	"strings"
)

// IOSAppScheme is what the page in the app for iPhone and iPad is loaded with.
const IOSAppScheme = "capacitor://"

// The apps carry the page in their package (mobile/), so it does not come from
// the web address. They are allowed whatever CORS_ORIGINS says: an old setting
// there must not lock them out.
var appOrigins = []string{IOSAppScheme + "localhost", "https://localhost"}

// AllowedOrigins reads the list from CORS_ORIGINS and adds the apps.
func AllowedOrigins(list string) []string {
	origins := []string{}
	for _, origin := range append(strings.Split(list, ","), appOrigins...) {
		if origin = strings.TrimSpace(origin); origin != "" && !slices.Contains(origins, origin) {
			origins = append(origins, origin)
		}
	}
	return origins
}
