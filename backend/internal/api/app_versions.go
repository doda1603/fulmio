package api

import (
	"log"
	"net/http"
	"regexp"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
)

// appVersions is what the apps of one store have to know. They compare it with
// their own version themselves, so nobody tells the server what they run.
type appVersions struct {
	// Oldest still works with this server. Everything before it asks for the update and does nothing else.
	Oldest string `json:"oldest,omitempty"`
	// Newest is what the store has. Everything before it offers the update.
	Newest string `json:"newest,omitempty"`
	// Store is the page of the app there. The apps only open addresses of the two stores.
	Store string `json:"store,omitempty"`
}

var versionPattern = regexp.MustCompile(`^\d{1,4}\.\d{1,2}\.\d{1,2}$`)

// versionBefore compares two versions that match versionPattern.
func versionBefore(a, b string) bool {
	left, right := strings.Split(a, "."), strings.Split(b, ".")
	for i := range left {
		l, _ := strconv.Atoi(left[i])
		r, _ := strconv.Atoi(right[i])
		if l != r {
			return l < r
		}
	}
	return false
}

// readAppVersions takes APP_<store>_OLDEST, _NEWEST and _STORE. A slip there
// must not lock everybody out: what makes no sense counts as not set.
func readAppVersions(store string, getenv func(string) string) appVersions {
	read := func(name string) string {
		name = "APP_" + store + "_" + name
		value := strings.TrimSpace(getenv(name))
		if value != "" && !versionPattern.MatchString(value) {
			log.Printf("[WARN] %s is not a version like 10.49.0, ignored", name)
			return ""
		}
		return value
	}
	v := appVersions{Oldest: read("OLDEST"), Newest: read("NEWEST"), Store: strings.TrimSpace(getenv("APP_" + store + "_STORE"))}
	if v.Oldest != "" && (v.Newest == "" || versionBefore(v.Newest, v.Oldest)) {
		log.Printf("[WARN] APP_%s_OLDEST asks for a version the store does not have according to APP_%s_NEWEST, ignored", store, store)
		v.Oldest = ""
	}
	return v
}

// AppVersions answers GET /api/app/versions, also for people who are not signed in.
func AppVersions(getenv func(string) string) gin.HandlerFunc {
	answer := gin.H{"ios": readAppVersions("IOS", getenv), "android": readAppVersions("ANDROID", getenv)}
	return func(c *gin.Context) { c.JSON(http.StatusOK, answer) }
}
