package api

import (
	"log"
	"net/http"

	"github.com/gin-gonic/gin"
)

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
