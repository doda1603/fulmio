package models

import (
	"fmt"
	"os"
	"strings"
	"testing"
)

func TestCrewMediaValid(t *testing.T) {
	for _, good := range []CrewMedia{{}, {Voice: 64, Camera: 720, Screen: 1080, Frames: 30}, {Voice: 32, Camera: 360, Screen: 720, Frames: 15}} {
		if !good.Valid() {
			t.Errorf("%+v should be allowed", good)
		}
	}
	for _, bad := range []CrewMedia{{Voice: 500}, {Camera: 1}, {Screen: -1}, {Frames: 60}} {
		if bad.Valid() {
			t.Errorf("%+v should not be allowed", bad)
		}
	}
}

// Whatever the page offers has to get through here, otherwise saving fails.
func TestCrewMediaStepsMatchFrontend(t *testing.T) {
	source, err := os.ReadFile("../../../frontend/src/lib/crew/media.ts")
	if err != nil {
		t.Skip(err)
	}
	for name, steps := range CrewMediaSteps {
		want := fmt.Sprintf("%s: [%s]", name, strings.Trim(strings.Join(strings.Fields(fmt.Sprint(steps)), ", "), "[]"))
		if !strings.Contains(string(source), want) {
			t.Errorf("media.ts does not say %q", want)
		}
	}
}
