package api

import (
	"errors"
	"io"
	"log"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
)

// Uploads over a slow line. The server gives every request two minutes to
// arrive, counted from its start: 4 MB with one bar of reception take longer
// and broke off every time. Here only standing still counts.

const (
	uploadStall = 90 * time.Second // nothing has come for so long: the line is dead
	uploadMax   = 30 * time.Minute // nobody holds a connection longer than that
	uploadStore = 5 * time.Minute  // for what happens once everything has arrived

	uploadMemory = 1 << 20 // beyond that it waits on the disk, the memory is small
)

// CrewUploads are the paths that gzip has to leave alone: its writer hides the
// connection, and without that no time can be extended.
const CrewUploads = `^/api/crew/channels/[^/]+/(files|photos|recordings|sealed)/upload$`

// received takes in the whole upload, or answers with the problem. tooLarge has gone through sayTo.
func received(c *gin.Context, tooLarge string) bool {
	err := receiveUpload(c, uploadStall)
	if err == nil {
		return true
	}
	var limit *http.MaxBytesError
	if errors.As(err, &limit) {
		failWith(c, http.StatusRequestEntityTooLarge, tooLarge)
		return false
	}
	log.Printf("[API] %s %s: upload broke off: %v", c.Request.Method, c.FullPath(), err)
	fail(c, http.StatusBadRequest, "Die Datei ist nicht ganz angekommen. Bitte noch einmal versuchen.")
	return false
}

func receiveUpload(c *gin.Context, stall time.Duration) error {
	control := http.NewResponseController(c.Writer)
	latest := time.Now().Add(uploadMax)
	if err := errors.Join(control.SetReadDeadline(time.Now().Add(stall)), control.SetWriteDeadline(latest.Add(uploadStore))); err != nil {
		log.Printf("[API] %s %s: slow uploads will break off: %v", c.Request.Method, c.FullPath(), err)
	}
	c.Request.Body = &arriving{ReadCloser: c.Request.Body, control: control, stall: stall, latest: latest}
	err := c.Request.ParseMultipartForm(uploadMemory)
	// The server goes on listening whether the client is still there. If that
	// ran out of time, it would call off the storing.
	stored := time.Now().Add(uploadStore)
	_ = control.SetReadDeadline(stored)
	_ = control.SetWriteDeadline(stored)
	return err
}

// arriving is a body that may take its time as long as something comes in.
type arriving struct {
	io.ReadCloser
	control *http.ResponseController
	stall   time.Duration
	latest  time.Time
	next    time.Time
}

func (b *arriving) Read(p []byte) (int, error) {
	if now := time.Now(); now.After(b.next) {
		b.next = now.Add(b.stall / 10)
		until := now.Add(b.stall)
		if until.After(b.latest) {
			until = b.latest
		}
		_ = b.control.SetReadDeadline(until)
	}
	return b.ReadCloser.Read(p)
}
