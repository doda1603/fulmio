package models

import (
	"slices"
	"time"
)

// What a conversation leaves behind in its channel, once everybody has gone. The
// line says only that there was one, CrewCallLine has the rest.
const (
	CrewSystemCall = "call"
	// CrewSystemMissed: between two people, and the other one never came. The only
	// line that counts as unread.
	CrewSystemMissed = "call:missed"

	// Whoever is alone in a voice channel for a shorter time has only looked in:
	// by then nobody was told that they are there (crewPushDelay).
	CrewCallAlone = 4 * time.Second
	// A call nobody has been seen in for so long is over, its server is gone
	CrewCallLost = 3 * time.Minute
	// So many names go out with a line, the others are only counted
	CrewCallNames = 12
)

func IsCrewCall(body string) bool { return body == CrewSystemCall || body == CrewSystemMissed }

// CrewCall is a conversation from the first who comes until the last one goes.
type CrewCall struct {
	ID        string
	ChannelID string
	CallerID  string
	// Pair: a call between two people. In a voice channel somebody can also just be there.
	Pair bool
	// Server is the process that looks after it, after a restart another one
	Server  string
	Started time.Time
	// Answered is when the second person came, zero as long as nobody has
	Answered time.Time
	Ended    time.Time
	// People were in it at some time, whoever came first at the top
	People []string
}

// Came notes that somebody is in it. False if they were in it before.
func (c *CrewCall) Came(userID string, now time.Time) bool {
	if slices.Contains(c.People, userID) {
		return false
	}
	c.People = append(c.People, userID)
	if len(c.People) == 2 && c.Answered.IsZero() {
		c.Answered = now
	}
	return true
}

// Since is where counting begins: a voice channel from the first person on, a
// call only once it is answered. Zero as long as it rings.
func (c CrewCall) Since() time.Time {
	if c.Pair {
		return c.Answered
	}
	return c.Started
}

// Seconds is how long they talked, or how long it rang if nobody came.
func (c CrewCall) Seconds() int {
	from := c.Since()
	if from.IsZero() {
		from = c.Started
	}
	return int(max(0, c.Ended.Sub(from)).Round(time.Second) / time.Second)
}

// Worth says whether it leaves a line behind.
func (c CrewCall) Worth() bool {
	return c.Pair || !c.Answered.IsZero() || c.Ended.Sub(c.Started) >= CrewCallAlone
}

func (c CrewCall) Line() string {
	if c.Pair && c.Answered.IsZero() {
		return CrewSystemMissed
	}
	return CrewSystemCall
}

// CrewCallLine is what the members get to know about a conversation that is over.
type CrewCallLine struct {
	MessageID int64     `json:"-" db:"message_id"`
	StartedAt time.Time `json:"started_at" db:"started_at"`
	EndedAt   time.Time `json:"ended_at" db:"ended_at"`
	// Seconds: see CrewCall
	Seconds  int  `json:"seconds" db:"seconds"`
	Answered bool `json:"answered" db:"answered"`
	// People who were in it, without those whose account is gone. Count is all of them.
	People []CrewPerson `json:"people" db:"-"`
	Count  int          `json:"count" db:"-"`
}
