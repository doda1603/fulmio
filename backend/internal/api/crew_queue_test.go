package api

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
)

// crewQueueServer answers a request once something comes out of free.
func crewQueueServer(atOnce int, free <-chan struct{}) (r *gin.Engine, inside, most, done *atomic.Int32) {
	gin.SetMode(gin.TestMode)
	inside, most, done = &atomic.Int32{}, &atomic.Int32{}, &atomic.Int32{}
	r = gin.New()
	r.Use(CrewQueue(atOnce))
	r.GET("/api/crew/state", func(c *gin.Context) {
		now := inside.Add(1)
		for old := most.Load(); now > old && !most.CompareAndSwap(old, now); old = most.Load() {
		}
		<-free
		inside.Add(-1)
		done.Add(1)
		c.String(http.StatusOK, "ok")
	})
	r.POST("/api/crew/channels/:id/messages", func(c *gin.Context) { c.String(http.StatusOK, "sent") })
	return r, inside, most, done
}

func crewAsk(r http.Handler, ctx context.Context, method, path string) int {
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(method, path, nil).WithContext(ctx))
	return w.Code
}

func eventually(t *testing.T, what string, ok func() bool) {
	t.Helper()
	for until := time.Now().Add(5 * time.Second); !ok(); time.Sleep(time.Millisecond) {
		if time.Now().After(until) {
			t.Fatal(what)
		}
	}
}

func TestCrewQueueAnswersEverybodyAFewAtATime(t *testing.T) {
	free := make(chan struct{})
	r, inside, most, done := crewQueueServer(3, free)
	var all sync.WaitGroup
	for range 40 {
		all.Go(func() {
			if code := crewAsk(r, context.Background(), "GET", "/api/crew/state"); code != http.StatusOK {
				t.Errorf("answered with %d", code)
			}
		})
	}
	eventually(t, "the places do not fill", func() bool { return inside.Load() == 3 })
	// Whoever sends does not wait behind them
	if code := crewAsk(r, context.Background(), "POST", "/api/crew/channels/1/messages"); code != http.StatusOK {
		t.Errorf("sending answered with %d", code)
	}
	close(free)
	all.Wait()
	if most.Load() != 3 || done.Load() != 40 {
		t.Errorf("%d at once and %d answered, want 3 and 40", most.Load(), done.Load())
	}
}

func TestCrewQueueForgetsWhoHasLeft(t *testing.T) {
	free := make(chan struct{})
	r, inside, _, done := crewQueueServer(1, free)
	var first sync.WaitGroup
	first.Go(func() { crewAsk(r, context.Background(), "GET", "/api/crew/state") })
	eventually(t, "the first one is not let in", func() bool { return inside.Load() == 1 })

	gone, leave := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer leave()
	if code := crewAsk(r, gone, "GET", "/api/crew/state"); code != http.StatusServiceUnavailable {
		t.Errorf("answered with %d", code)
	}
	close(free)
	first.Wait()
	if done.Load() != 1 {
		t.Errorf("%d were worked on, the second one had left", done.Load())
	}
	if code := crewAsk(r, context.Background(), "GET", "/api/crew/state"); code != http.StatusOK {
		t.Errorf("the place is not free again: %d", code)
	}
}

// A route with another name would silently not wait any more, and behind gzip
// the queue would be of no use.
func TestCrewQueueKnowsTheRoutes(t *testing.T) {
	source, err := os.ReadFile("../../cmd/main.go")
	if err != nil {
		t.Fatal(err)
	}
	main := string(source)
	for route := range crewCrowds {
		method, path, _ := strings.Cut(route, " ")
		if !strings.Contains(main, `crewProtected.`+method+`("`+strings.TrimPrefix(path, "/api/crew")+`"`) {
			t.Errorf("main.go has no route %s", route)
		}
	}
	queue, zip := strings.Index(main, "r.Use(api.CrewQueue("), strings.Index(main, "r.Use(gzip.Gzip(")
	if queue < 0 || zip < 0 || queue > zip {
		t.Error("the queue has to come before gzip")
	}
}
