package api

import (
	"math"
	"runtime/debug"
	"testing"
	"time"
)

func TestRuntimeStatsReportsProcess(t *testing.T) {
	stats := runtimeStats(time.Now().Add(-90 * time.Second))

	if got := stats["uptime_seconds"].(int); got < 90 {
		t.Errorf("uptime_seconds = %d, want at least 90", got)
	}
	if got := stats["heap_mb"].(float64); got <= 0 {
		t.Errorf("heap_mb = %v, want > 0", got)
	}
	if got := stats["goroutines"].(int); got <= 0 {
		t.Errorf("goroutines = %d, want > 0", got)
	}
	if stats["go_version"].(string) == "" {
		t.Error("go_version is empty")
	}
}

func TestRuntimeStatsMemoryLimit(t *testing.T) {
	previous := debug.SetMemoryLimit(384 * bytesPerMB)
	defer debug.SetMemoryLimit(previous)

	if got := runtimeStats(time.Now())["memory_limit_mb"]; got != 384.0 {
		t.Errorf("memory_limit_mb = %v, want 384", got)
	}

	debug.SetMemoryLimit(math.MaxInt64)
	if _, ok := runtimeStats(time.Now())["memory_limit_mb"]; ok {
		t.Error("memory_limit_mb must be missing without a limit")
	}
}
