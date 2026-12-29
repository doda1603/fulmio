package api

import (
	"log"
	"net/http"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/i18n"
	"fulmio/backend/internal/models"
)

// languageOf is the language of the account that asks, German without one.
func languageOf(c *gin.Context) string {
	value, _ := c.Get("user")
	if user, ok := value.(*models.User); ok && user != nil {
		return models.LanguageOr(user.Language)
	}
	return models.DefaultLanguage
}

func sayTo(c *gin.Context) i18n.Say { return i18n.In(languageOf(c)) }

// fail answers with a sentence in the language of the account that asks. german is the key for its
// translation (internal/i18n). For what somebody without an account can see there is refuse.
func fail(c *gin.Context, status int, german string, args ...any) {
	failWith(c, status, sayTo(c)(german, args...))
}

// failWith is fail for a sentence that has gone through sayTo already.
func failWith(c *gin.Context, status int, said string) {
	c.JSON(status, saidBy(c, said))
}

// saidBy tells the app which language the sentence is in: a phone that has not heard of a change
// of the language yet then takes its own words.
func saidBy(c *gin.Context, said string) gin.H {
	return gin.H{"error": said, "lang": languageOf(c)}
}

// refuse answers with a message somebody gets to read. code names it for the app, which has the text in
// the language of the person (frontend/src/lib/i18n/serverText.ts, a test compares both). msg is for
// everything that does not know the code.
func refuse(c *gin.Context, status int, code, msg string) {
	c.JSON(status, gin.H{"error": msg, "code": code})
}

// TurnAway is refuse for a middleware, nothing behind it runs. Whoever asks may not be known yet.
func TurnAway(c *gin.Context, status int, code, msg string) {
	refuse(c, status, code, msg)
	c.Abort()
}

// refuseOver is refuse for a limit, the app puts the number into its text.
func refuseOver(c *gin.Context, code string, limit int, msg string) {
	c.JSON(http.StatusBadRequest, gin.H{"error": msg, "code": code, "limit": limit})
}

// internalErrorAs is internalError with a code, for messages that say more than that it failed.
func internalErrorAs(c *gin.Context, err error, code, msg string) {
	log.Printf("[API] %s %s: %v", c.Request.Method, c.FullPath(), err)
	refuse(c, http.StatusInternalServerError, code, msg)
}

// internalError logs err with the route and answers 500 with msg only. Error
// texts of the database or another service (SQL, table and column names,
// hosts, file paths) stay in the log. An empty msg says what failed in general,
// by the method: loading or saving.
func internalError(c *gin.Context, err error, msg string) {
	if msg == "" {
		msg = i18n.Mark("Konnte nicht gespeichert werden. Bitte später noch einmal.")
		if c.Request.Method == http.MethodGet {
			msg = i18n.Mark("Konnte nicht geladen werden. Bitte später noch einmal.")
		}
	}
	log.Printf("[API] %s %s: %v", c.Request.Method, c.FullPath(), err)
	fail(c, http.StatusInternalServerError, msg)
}

// upstreamError is internalError for a failed outside source (Open-Meteo, DWD,
// Frankfurter): 502, the source's own message stays in the log.
func upstreamError(c *gin.Context, err error, msg string) {
	log.Printf("[API] %s %s: upstream: %v", c.Request.Method, c.FullPath(), err)
	fail(c, http.StatusBadGateway, msg)
}
