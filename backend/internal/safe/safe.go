// Package safe keeps a panic in one goroutine from ending the whole process.
//
// gin.Recovery only covers the goroutine of a request. A panic in any other
// goroutine, a background loop or one a handler starts for a part of its
// answer, ends the server for every user, and in a loop at every tick again.
// Where someone waits for the goroutine (a channel, a WaitGroup, a
// single-flight entry), the result must still arrive: use Do and hand on its
// error, a bare recover would leave the waiter hanging.
package safe

import (
	"fmt"
	"log"
	"runtime/debug"
)

// Do runs fn and turns a panic into an error naming job.
func Do(job string, fn func() error) (err error) {
	defer func() {
		if r := recover(); r != nil {
			log.Printf("[PANIC] %s: %v\n%s", job, r, debug.Stack())
			err = fmt.Errorf("%s: panic: %v", job, r)
		}
	}()
	return fn()
}

// Func runs fn and logs a panic instead of passing it on.
func Func(job string, fn func()) {
	_ = Do(job, func() error {
		fn()
		return nil
	})
}

// Go runs fn in a new goroutine, protected like Func. For fire-and-forget work
// nobody waits for.
func Go(job string, fn func()) {
	go Func(job, fn)
}

// Recover is for a deferred call at the top of a goroutine that already ends
// with "defer wg.Done()": defer it after that, so it runs first and Done still
// follows. Only where a missing result is fine for the waiter.
func Recover(job string) {
	if r := recover(); r != nil {
		log.Printf("[PANIC] %s: %v\n%s", job, r, debug.Stack())
	}
}
