package safe

import (
	"errors"
	"strings"
	"sync"
	"testing"
)

func TestDoTurnsPanicIntoError(t *testing.T) {
	err := Do("test job", func() error { panic("broken file") })
	if err == nil || !strings.Contains(err.Error(), "broken file") || !strings.Contains(err.Error(), "test job") {
		t.Fatalf("Do() = %v, want error naming job and panic", err)
	}
	want := errors.New("plain error")
	if err := Do("test job", func() error { return want }); err != want {
		t.Fatalf("Do() = %v, want the step's own error", err)
	}
	if err := Do("test job", func() error { return nil }); err != nil {
		t.Fatalf("Do() = %v, want nil", err)
	}
}

func TestFuncAndGoSurvivePanics(t *testing.T) {
	Func("test job", func() { var m map[string]int; m["x"] = 1 })

	done := make(chan struct{})
	Go("test job", func() {
		defer close(done)
		panic("in a goroutine")
	})
	<-done // the process is still alive and the deferred close ran
}

func TestRecoverKeepsWaitGroupDone(t *testing.T) {
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		defer Recover("test job")
		panic("part of an answer")
	}()
	wg.Wait() // would hang or crash without Recover
}
