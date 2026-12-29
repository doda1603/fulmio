package models

import "slices"

// CrewMedia is how good voice, camera and shared screen may get in a server or
// in one of its voice channels. 0 stands for the best there is, also when
// something better comes later.
//
// The devices hold themselves to it: what they send goes encrypted from one to
// the other, this server never sees it.
type CrewMedia struct {
	Voice  int `json:"voice" db:"voice"`   // kbit/s
	Camera int `json:"camera" db:"camera"` // lines of the picture
	Screen int `json:"screen" db:"screen"` // the same
	Frames int `json:"frames" db:"frames"` // of a shared screen, per second
}

// CrewMediaSteps are what somebody can choose from. The page has the same in
// STEPS (lib/crew/media.ts).
var CrewMediaSteps = map[string][]int{
	"voice":  {0, 64, 32},
	"camera": {0, 720, 480, 360},
	"screen": {0, 1440, 1080, 720},
	"frames": {0, 30, 15},
}

func (m CrewMedia) Valid() bool {
	for name, value := range map[string]int{"voice": m.Voice, "camera": m.Camera, "screen": m.Screen, "frames": m.Frames} {
		if !slices.Contains(CrewMediaSteps[name], value) {
			return false
		}
	}
	return true
}
