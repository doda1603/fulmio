package api

import (
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
)

// RejectEmptyParams answers 404 when a part of the path is empty: gin also
// matches /channels//skills with /channels/:id/skills, and to some queries an
// empty id means "for everybody". Blanks count as empty, the database ignores
// them at the end of a text.
func RejectEmptyParams() gin.HandlerFunc {
	return func(c *gin.Context) {
		for _, param := range c.Params {
			if strings.TrimSpace(param.Value) == "" {
				c.AbortWithStatusJSON(http.StatusNotFound, gin.H{"error": "not found"})
				return
			}
		}
		c.Next()
	}
}
