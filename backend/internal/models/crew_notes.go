package models

import (
	"encoding/json"
	"strings"
	"time"
	"unicode/utf8"
)

// What agents keep: the memory of a channel and skills. Both belong to a
// channel, nothing an agent learns in one shows up in another. Notes are data
// for the model and never change what an agent may do.

const (
	CrewMaxMemories    = 60 // per channel, all of them are in every prompt
	CrewMaxMemory      = 300
	CrewMaxSkills      = 20 // per channel, and as many for all channels
	CrewMaxProposals   = 10
	CrewMaxSkillName   = 40
	CrewMaxSkillNote   = 200
	CrewMaxSkillBody   = 4000
	CrewWritesPerRun   = 5 // what an agent may write down in one answer
	CrewMaxOwnAgents   = 50
	CrewOwnAgentTokens = 1200
	CrewOwnAgentAuto   = 10

	// What stands below a message of an agent.
	CrewNoteRemembered = "remembered"
	CrewNoteForgot     = "forgot"
	CrewNoteSkill      = "skill"
	CrewNoteProposed   = "proposed"
)

// CrewMemory is something the agents of a channel know from now on.
type CrewMemory struct {
	ID        string `json:"id" db:"id"`
	ChannelID string `json:"-" db:"channel_id"`
	Text      string `json:"text" db:"text"`
	// ByID is the person who wanted it, AgentID the agent that wrote it down
	ByID      string `json:"by_id" db:"by_id"`
	ByName    string `json:"by_name" db:"by_name"`
	AgentID   string `json:"-" db:"agent_id"`
	AgentName string `json:"agent_name" db:"agent_name"`
	// Hidden: from the time when the channel was private. Agents would tell it to everybody.
	Hidden    bool      `json:"hidden" db:"hidden"`
	CreatedAt time.Time `json:"created_at" db:"created_at"`
}

// MayChange: whoever it comes from, or whoever runs the channel.
func (m CrewMemory) MayChange(manages bool, userID string) bool {
	return userID != "" && (manages || m.ByID == userID)
}

// CrewSkill is a guide for a task that comes up again. Without a channel it is
// for all of them and comes from the superadmin.
type CrewSkill struct {
	ID        string `json:"id" db:"id"`
	ChannelID string `json:"-" db:"channel_id"`
	Name      string `json:"name" db:"name"`
	Note      string `json:"note" db:"note"` // when it helps, agents always see this line
	Body      string `json:"body" db:"body"`
	// Proposed by an agent and not used before the owner of the channel agrees
	Proposed  bool      `json:"proposed" db:"proposed"`
	ByID      string    `json:"-" db:"by_id"`
	ByName    string    `json:"by_name" db:"by_name"`
	AgentName string    `json:"agent_name" db:"agent_name"`
	Hidden    bool      `json:"hidden" db:"hidden"`
	UpdatedAt time.Time `json:"updated_at" db:"updated_at"`
}

// Clean trims a skill and says whether it is complete and fits.
func (s CrewSkill) Clean() (CrewSkill, bool) {
	name, nameOK := CleanCrewLine(s.Name, CrewMaxSkillName)
	note, noteOK := CleanCrewLine(s.Note, CrewMaxSkillNote)
	body, _ := CleanCrewBody(s.Body)
	s.Name, s.Note, s.Body = strings.Trim(name, `"„“`), note, body
	return s, nameOK && noteOK && s.Name != "" && note != "" && body != "" && utf8.RuneCountInString(body) <= CrewMaxSkillBody
}

// CrewNote says below a message what the agent has kept or used for it.
type CrewNote struct {
	Kind string `json:"kind"`
	Text string `json:"text"`
}

// CrewNotes is stored as JSON next to the message.
type CrewNotes []CrewNote

func (n CrewNotes) JSON() string {
	if len(n) == 0 {
		return ""
	}
	data, err := json.Marshal(n)
	if err != nil {
		return ""
	}
	return string(data)
}

func (n *CrewNotes) Scan(value any) error {
	*n = nil
	var data []byte
	switch v := value.(type) {
	case []byte:
		data = v
	case string:
		data = []byte(v)
	}
	if len(data) == 0 {
		return nil
	}
	return json.Unmarshal(data, n)
}

// CrewModelFor is what an agent really works with. The model chosen for a
// channel wins, then for a spoken answer the one for conversations. An agent of a user gets only
// models users may choose, and the internet only if the superadmin allows it.
func CrewModelFor(agent CrewAgent, own *CrewChannelAgent, spoken bool, list []CrewModel, settings CrewSettings) (model CrewModel, fallback string, internet, ok bool) {
	find := func(id string, offered bool) (CrewModel, bool) {
		for _, m := range list {
			if m.ID == id && (m.UserChoice || !offered) {
				return m, true
			}
		}
		return CrewModel{}, false
	}
	internet, fallback = agent.Internet, agent.FallbackID
	wanted := agent.ModelID
	if _, known := find(agent.VoiceModelID, agent.OwnerID != ""); spoken && known {
		wanted = agent.VoiceModelID
	}
	if own != nil && own.ModelID != "" {
		wanted = own.ModelID
	}
	if agent.OwnerID == "" {
		model, ok = find(wanted, false)
		return model, fallback, internet, ok
	}
	internet = internet && settings.AgentInternet
	standard, known := find(settings.AgentModel, false)
	if !known {
		for _, m := range list {
			if m.UserChoice {
				standard, known = m, true
				break
			}
		}
	}
	if model, ok = find(wanted, true); !ok {
		model, ok = standard, known
	}
	if fallback = ""; known && standard.ID != model.ID {
		fallback = standard.ID
	}
	return model, fallback, internet, ok
}
