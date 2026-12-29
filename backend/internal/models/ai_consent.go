package models

import "time"

// What somebody has to agree to before anything of theirs goes to an AI of
// another company. The texts are in lib/aiConsent.ts.
const (
	AIServiceCrew = "crew" // agents, through OpenRouter
)

// aiConsentVersions rise when something else goes out, or to somebody else.
// Then everybody is asked again: a yes counts only for the text it was given to.
var aiConsentVersions = map[string]int{AIServiceCrew: 1}

// AIConsentVersion is 0 for a service that does not exist.
func AIConsentVersion(service string) int { return aiConsentVersions[service] }

// AIConsent is a yes that still counts.
type AIConsent struct {
	Service string    `json:"service" db:"service"`
	Version int       `json:"version" db:"version"`
	GivenAt time.Time `json:"given_at" db:"given_at"`
}
