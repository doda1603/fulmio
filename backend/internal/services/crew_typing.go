package services

import (
	"log"
	"time"
)

// crewTypingPause is the least time between two times somebody begins to write.
// An app says it again every few seconds, see lib/crew/typing.ts.
const crewTypingPause = 700 * time.Millisecond

type crewTypingStore interface {
	TypingAudience(channelID, userID string) (userIDs []string, direct bool, err error)
}

// CrewTypist passes on that somebody is writing, for one connection. Nothing of
// it is stored: whoever hears no more of it forgets it after a moment.
//
// It belongs to the loop that reads the connection and needs no lock.
type CrewTypist struct {
	hub          *CrewHub
	store        crewTypingStore
	userID, name string

	on bool
	// voice: they do not write but record a voice message
	voice   bool
	channel string
	// place is the channel a device has to have on screen, empty between two people
	place    string
	audience []string
	asked    time.Time
}

type crewTypingEvent struct {
	Type    string `json:"t"`
	Channel string `json:"channel"`
	UserID  string `json:"user"`
	Name    string `json:"name"`
	On      bool   `json:"on"`
	Voice   bool   `json:"voice,omitempty"`
}

func NewCrewTypist(hub *CrewHub, store crewTypingStore, userID, name string) *CrewTypist {
	return &CrewTypist{hub: hub, store: store, userID: userID, name: name}
}

// Say passes on what the device says. Who may know it is asked every time, so
// somebody who was removed, blocked or does not want it any more is out at once.
func (t *CrewTypist) Say(channelID string, on, voice bool, now time.Time) {
	if !on {
		if channelID == t.channel {
			t.Stop()
		}
		return
	}
	if channelID != t.channel {
		t.Stop()
	}
	if channelID == "" || now.Sub(t.asked) < crewTypingPause {
		return
	}
	t.asked = now
	audience, direct, err := t.store.TypingAudience(channelID, t.userID)
	if err != nil {
		log.Printf("crew typing: %v", err)
		return
	}
	t.channel, t.place, t.audience, t.on, t.voice = channelID, channelID, audience, true, voice
	if direct {
		// Shows in the list too, for the one person it is meant for
		t.place = ""
	}
	t.tell()
}

// Stop is for somebody who has emptied the field, left the channel or is gone.
// After a message nobody has to say it, the message ends it.
func (t *CrewTypist) Stop() {
	if !t.on {
		return
	}
	t.on = false
	t.tell()
}

func (t *CrewTypist) tell() {
	t.hub.Offer(t.audience, t.place, crewTypingEvent{Type: "typing", Channel: t.channel, UserID: t.userID, Name: t.name, On: t.on, Voice: t.on && t.voice})
}
