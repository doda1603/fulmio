package api

import (
	"net/http"

	"github.com/gin-gonic/gin"
)

// CrewAtOnce is how many of the frequent requests of Crew are answered at the
// same time. gzip takes about 1 MB for each answer it is working on, and after
// a deploy every open device asks for everything within a second: with 1000 of
// them the server ran out of its 512 MB. Waiting costs next to nothing, the
// database only has 25 connections anyway.
const CrewAtOnce = 16

// The requests that come in crowds: when devices connect again, and when a
// message arrives where many are looking. All of them are short. Whatever may
// take long (files, everything that asks a model) must stay out, a few of
// those would hold up everybody else. Sending is not in it either, so that a
// message never waits behind the others.
var crewCrowds = map[string]bool{
	"GET /api/crew/state":                 true,
	"GET /api/crew/digest":                true,
	"GET /api/crew/waiting":               true,
	"GET /api/crew/lines":                 true,
	"GET /api/crew/channels/:id/messages": true,
	"GET /api/crew/channels/:id/changes":  true,
	"GET /api/crew/channels/:id/members":  true,
	"PUT /api/crew/channels/:id/read":     true,
	// Of everybody with keys, whenever a device connects
	"GET /api/crew/keys":                   true,
	"GET /api/crew/channels/:id/peer-keys": true,
	// Up to 500 KB of encrypted texts each, many of them at once would take the memory
	"GET /api/crew/channels/:id/sealed": true,
	"GET /api/crew/channels/:id/files":  true,
	"GET /api/crew/storage":             true,
}

// CrewQueue lets the frequent requests of Crew wait for their turn. It has to
// come before gzip, which finishes its work after the handler.
func CrewQueue(atOnce int) gin.HandlerFunc {
	places := make(chan struct{}, atOnce)
	return func(c *gin.Context) {
		if !crewCrowds[c.Request.Method+" "+c.FullPath()] {
			c.Next()
			return
		}
		select {
		case places <- struct{}{}:
			defer func() { <-places }()
			c.Next()
		case <-c.Request.Context().Done():
			// Nobody is waiting for the answer any more
			c.AbortWithStatus(http.StatusServiceUnavailable)
		}
	}
}
