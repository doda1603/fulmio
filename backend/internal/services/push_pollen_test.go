package services

import (
	"strings"
	"testing"
	"time"
)

func TestFormatPollenPush(t *testing.T) {
	pollen := map[string]DWDPollenForecast{
		"Birke":   {Today: "2-3", NameDE: "Birke"},
		"Graeser": {Today: "3", NameDE: "Gräser"},
		"Erle":    {Today: "1-2", NameDE: "Erle"},
		"Hasel":   {Today: "", NameDE: "Hasel"},
	}

	p, ok := formatPollenPush(german, []string{"Birke", "Graeser", "Erle"}, pollen, "Köln")
	if !ok {
		t.Fatal("expected a push")
	}
	if p.Body != "Köln: Birke mittel bis hoch, Gräser hoch." {
		t.Fatalf("body %q", p.Body)
	}

	if _, ok := formatPollenPush(german, []string{"Erle", "Hasel", "Roggen"}, pollen, "Köln"); ok {
		t.Fatal("low, empty and missing values must not push")
	}

	// Plants the user did not pick stay out, even at a high load.
	if p, ok := formatPollenPush(german, []string{"Birke"}, pollen, ""); !ok || strings.Contains(p.Body, "Gräser") {
		t.Fatalf("got %q, %v", p.Body, ok)
	}
}

func TestPollenDayOffset(t *testing.T) {
	loc, err := time.LoadLocation("Europe/Berlin")
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		name string
		now  time.Time
		want int
	}{
		{"same day after the update", time.Date(2026, 10, 30, 14, 0, 0, 0, loc), 0},
		{"next morning before the update", time.Date(2026, 10, 31, 8, 0, 0, 0, loc), 1},
		{"two days stale", time.Date(2026, 11, 1, 8, 0, 0, 0, loc), 2},
		{"clock before the feed", time.Date(2026, 10, 29, 8, 0, 0, 0, loc), 0},
	} {
		if got := pollenDayOffset("2026-10-30 11:00 Uhr", c.now); got != c.want {
			t.Errorf("%s: got %d, want %d", c.name, got, c.want)
		}
	}
	if got := pollenDayOffset("kaputt", time.Now()); got != 0 {
		t.Fatalf("unparsable stamp must not shift, got %d", got)
	}
}

func TestShiftPollenForecast(t *testing.T) {
	v := DWDPollenValues{Today: "1", Tomorrow: "2", DayAfterTo: "3"}
	if got := shiftPollenForecast(v, 0); got.Today != "1" || got.Tomorrow != "2" || got.DayAfterTo != "3" {
		t.Fatalf("offset 0: %+v", got)
	}
	if got := shiftPollenForecast(v, 1); got.Today != "2" || got.Tomorrow != "3" || got.DayAfterTo != "" {
		t.Fatalf("offset 1: %+v", got)
	}
	if got := shiftPollenForecast(v, 5); got.Today != "" {
		t.Fatalf("offset 5: %+v", got)
	}
}
