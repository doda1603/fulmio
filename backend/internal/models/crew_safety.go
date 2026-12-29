package models

import "time"

const (
	// Longest text somebody can send along with a request
	CrewMaxRequest = 500
	// Requests one account may have waiting, and how long one waits
	CrewMaxRequests = 20
	CrewRequestDays = 30
	CrewMaxBlocks   = 500
	CrewMaxPeerName = 64

	// The superadmin has deleted a message. A line in the channel says so.
	CrewSystemModerated = "moderated"
)

// CrewRequest is the first message of a stranger. It becomes a conversation
// once the other one agrees.
type CrewRequest struct {
	ID        string    `json:"id" db:"id"`
	FromID    string    `json:"from_id" db:"from_id"`
	FromName  string    `json:"from_name" db:"from_name"`
	Body      string    `json:"body" db:"body"`
	CreatedAt time.Time `json:"created_at" db:"created_at"`
}

// CrewSentRequest is all the sender learns: the name as they have typed it, and
// that it waits. It looks the same whether the other one has declined, has
// blocked them or does not exist.
type CrewSentRequest struct {
	ID        string    `json:"id" db:"id"`
	ToName    string    `json:"to_name" db:"to_name"`
	CreatedAt time.Time `json:"created_at" db:"created_at"`
}
