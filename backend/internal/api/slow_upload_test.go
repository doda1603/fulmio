package api

import (
	"errors"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-contrib/gzip"
	"github.com/gin-gonic/gin"
)

// The server of the test grants 300 ms for a request and lets an upload stand
// still for as long, with gzip in front like in main.go.
func slowServer(t *testing.T, limit int64) *httptest.Server {
	gin.SetMode(gin.TestMode)
	const grant = 300 * time.Millisecond
	r := gin.New()
	r.Use(func(c *gin.Context) { c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, limit) })
	r.Use(gzip.Gzip(gzip.DefaultCompression, gzip.WithExcludedPathsRegexs([]string{CrewUploads})))
	r.POST("/api/crew/channels/:id/files/upload", func(c *gin.Context) {
		err := receiveUpload(c, grant)
		var tooLarge *http.MaxBytesError
		switch {
		case errors.As(err, &tooLarge):
			c.Status(http.StatusRequestEntityTooLarge)
			return
		case err != nil:
			c.Status(http.StatusBadRequest)
			return
		}
		// Storing takes a while as well
		select {
		case <-c.Request.Context().Done():
			c.Status(http.StatusBadGateway)
		case <-time.After(2 * grant):
			_, header, err := c.Request.FormFile("file")
			if err != nil {
				t.Errorf("file: %v", err)
				return
			}
			c.JSON(http.StatusOK, header.Size)
		}
	})
	server := httptest.NewUnstartedServer(r)
	server.Config.ReadTimeout = grant
	server.Start()
	t.Cleanup(server.Close)
	return server
}

// slowUpload sends the pieces one after the other, with a pause before each.
func slowUpload(t *testing.T, server *httptest.Server, pieces, size int, pause time.Duration) (int, string) {
	read, write := io.Pipe()
	form := multipart.NewWriter(write)
	go func() {
		part, err := form.CreateFormFile("file", "plan.pdf")
		for i := 0; i < pieces && err == nil; i++ {
			time.Sleep(pause)
			_, err = part.Write(make([]byte, size))
		}
		write.CloseWithError(errors.Join(err, form.Close()))
	}()
	request, _ := http.NewRequest(http.MethodPost, server.URL+"/api/crew/channels/1/files/upload", read)
	request.Header.Set("Content-Type", form.FormDataContentType())
	request.Header.Set("Accept-Encoding", "gzip") // like every browser
	response, err := server.Client().Do(request)
	if err != nil {
		return 0, err.Error() // cut off in the middle of sending
	}
	defer response.Body.Close()
	body, _ := io.ReadAll(response.Body)
	return response.StatusCode, string(body)
}

func TestSlowUploadArrives(t *testing.T) {
	// One second altogether, more than three times what the server grants
	status, body := slowUpload(t, slowServer(t, 10<<20), 10, 200<<10, 100*time.Millisecond)
	if status != http.StatusOK || body != "2048000" {
		t.Fatalf("%d %s", status, body)
	}
}

func TestStandingUploadEnds(t *testing.T) {
	start := time.Now()
	if status, body := slowUpload(t, slowServer(t, 10<<20), 2, 1<<10, 2*time.Second); status == http.StatusOK {
		t.Fatalf("%d %s", status, body)
	}
	if took := time.Since(start); took > 1500*time.Millisecond {
		t.Fatalf("waited %v for nothing", took)
	}
}

func TestLargeUploadIsRefused(t *testing.T) {
	if status, body := slowUpload(t, slowServer(t, 1<<20), 3, 1<<20, 0); status != http.StatusRequestEntityTooLarge && status != 0 {
		t.Fatalf("%d %s", status, body)
	}
}
