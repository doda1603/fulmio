package api

import (
	"log"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/services"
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

// directVersions is for the app from our own page. It loads the update itself,
// so it also has to know what the file looks like.
type directVersions struct {
	Oldest string `json:"oldest,omitempty"`
	Newest string `json:"newest"`
	Size   int64  `json:"size"`
	SHA256 string `json:"sha256"`
	// Quiet: nothing will ask, so the app may install it while nobody is looking
	Quiet bool `json:"quiet,omitempty"`
}

// AppVersions answers GET /api/app/versions, also for people who are not signed
// in. `releases` is nil on a server that does not hand out the app itself.
func AppVersions(getenv func(string) string, releases *services.AppReleases) gin.HandlerFunc {
	ios, android := readAppVersions("IOS", getenv), readAppVersions("ANDROID", getenv)
	oldest := strings.TrimSpace(getenv("APP_DIRECT_OLDEST"))
	if oldest != "" && !versionPattern.MatchString(oldest) {
		log.Print("[WARN] APP_DIRECT_OLDEST is not a version like 10.49.0, ignored")
		oldest = ""
	}
	return func(c *gin.Context) {
		answer := gin.H{"ios": ios, "android": android}
		if now := releases.Current(); now != nil {
			direct := directVersions{Newest: now.Version, Size: now.Size, SHA256: now.SHA256, Quiet: now.Scanned}
			// Nobody may have to install what is not there yet
			if oldest != "" && !versionBefore(now.Version, oldest) {
				direct.Oldest = oldest
			}
			answer["direct"] = direct
		}
		c.JSON(http.StatusOK, answer)
	}
}

// AndroidApp answers GET /api/app/android/fulmio.apk, for the page /android and
// for the app when it updates itself. A download that broke off can go on.
func AndroidApp(releases *services.AppReleases) gin.HandlerFunc {
	return func(c *gin.Context) {
		file, release, err := releases.Open()
		if err != nil {
			c.AbortWithStatus(http.StatusNotFound)
			return
		}
		defer file.Close()
		c.Header("Content-Type", "application/vnd.android.package-archive")
		c.Header("Content-Disposition", `attachment; filename="Fulmio-`+release.Version+`.apk"`)
		c.Header("ETag", `"`+release.SHA256+`"`)
		http.ServeContent(c.Writer, c.Request, "", time.Time{}, file)
	}
}
