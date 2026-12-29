package api

import (
	"log"
	"net/http"

	"github.com/gin-gonic/gin"
)

// refuse answers with a message somebody gets to read. code names it for the app, which has the text in
// the language of the person (frontend/src/lib/i18n/serverText.ts, a test compares both). msg is for
// everything that does not know the code.
func refuse(c *gin.Context, status int, code, msg string) {
	c.JSON(status, gin.H{"error": msg, "code": code})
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
		msg = "Konnte nicht gespeichert werden. Bitte später noch einmal."
		if c.Request.Method == http.MethodGet {
			msg = "Konnte nicht geladen werden. Bitte später noch einmal."
		}
	}
	log.Printf("[API] %s %s: %v", c.Request.Method, c.FullPath(), err)
	c.JSON(http.StatusInternalServerError, gin.H{"error": msg})
}

// upstreamError is internalError for a failed outside source (Open-Meteo, DWD,
// Frankfurter): 502, the source's own message stays in the log.
func upstreamError(c *gin.Context, err error, msg string) {
	log.Printf("[API] %s %s: upstream: %v", c.Request.Method, c.FullPath(), err)
	c.JSON(http.StatusBadGateway, gin.H{"error": msg})
}
