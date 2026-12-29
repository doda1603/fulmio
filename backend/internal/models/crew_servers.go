package models

import (
	"time"

	"fulmio/backend/internal/i18n"
)

// A server is a circle of people with channels of its own. Whoever is in it is
// in all of its open channels, private ones are for those somebody has added.

const (
	CrewRoleOwner  = "owner" // exactly one per server
	CrewRoleMod    = "mod"
	CrewRoleMember = "member"

	// How many servers one account may own
	CrewMaxServers        = 10
	CrewMaxServerChannels = 100
	CrewMaxInvitations    = 50
)

// CrewFirstChannel is the open channel every server begins with, in the language of whoever makes it.
// People who come and go are named there.
var CrewFirstChannel = i18n.Mark("allgemein")

// CrewLeads: may invite people, make channels and run those it is in.
func CrewLeads(role string) bool { return role == CrewRoleOwner || role == CrewRoleMod }

// CrewMayRemove says whether one role may take somebody with another one out.
func CrewMayRemove(actor, target string) bool {
	switch target {
	case CrewRoleOwner:
		return false
	case CrewRoleMod:
		return actor == CrewRoleOwner
	default:
		return CrewLeads(actor)
	}
}

// CrewManages decides who runs a channel: owner and moderators of its server,
// and whoever has made it. Only for people who are in the channel, a private
// one of others stays closed to the owner of the server too. The two of a
// direct channel have the same rights, so nobody runs it.
func CrewManages(channel CrewChannel, userID, role string) bool {
	return channel.Kind != CrewKindDirect && userID != "" && (CrewLeads(role) || channel.OwnerID == userID)
}

// CrewServer is a server as one account sees it.
type CrewServer struct {
	ID          string    `json:"id" db:"id"`
	Name        string    `json:"name" db:"name"`
	Role        string    `json:"role" db:"role"`
	Notify      string    `json:"notify" db:"notify"`
	MemberCount int       `json:"member_count" db:"member_count"`
	CreatedAt   time.Time `json:"-" db:"created_at"`
	// Media is the most any voice channel here allows
	Media CrewMedia `json:"media" db:"media"`
	// Strict: what the filter finds is not accepted here at all
	Strict bool `json:"strict" db:"strict"`
	// AIOwner is whose OpenRouter account the agents run on, empty for that of
	// the superadmin. Everybody on the server may know.
	AIOwner  string `json:"ai_owner" db:"ai_owner"`
	AIPreset string `json:"-" db:"ai_preset"`
	AIGuests bool   `json:"-" db:"ai_guests"`
}

type CrewServerMember struct {
	UserID   string `json:"user_id" db:"user_id"`
	Username string `json:"username" db:"username"`
	Role     string `json:"role" db:"role"`
}

// CrewInvitation waits for the answer of the one it is for. Nobody ends up in a
// server without having agreed.
type CrewInvitation struct {
	ServerID    string `json:"server_id" db:"server_id"`
	Name        string `json:"name" db:"name"`
	ByName      string `json:"by_name" db:"by_name"`
	MemberCount int    `json:"member_count" db:"member_count"`
}

// CrewInviteLink is the one link a server has, empty without one.
type CrewInviteLink struct {
	Code      string   `json:"code" db:"code"`
	ExpiresAt NullTime `json:"expires_at" db:"expires_at"`
}

// CrewInviteInfo is what somebody sees of a server before joining.
type CrewInviteInfo struct {
	CrewInvitation
	Member bool `json:"member" db:"member"`
}
