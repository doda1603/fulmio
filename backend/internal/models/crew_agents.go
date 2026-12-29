package models

import (
	"database/sql"
	"encoding/json"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"fulmio/backend/internal/i18n"
)

// Agents of Crew. What an agent may do is decided here and in the engine, never
// by a text in its prompt: a persona changes how it talks, nothing else.

const (
	CrewAuthorAgent = "agent"

	// How an agent takes part in a channel it belongs to.
	CrewModeMention = "mention" // answers when somebody calls it
	CrewModeListen  = "listen"  // reads along and speaks up by itself

	// Why a run started.
	CrewTriggerMention = "mention"
	CrewTriggerListen  = "listen"
	CrewTriggerJob     = "job"
	CrewTriggerTry     = "try"   // sample answer while writing a persona
	CrewTriggerVoice   = "voice" // writing down what somebody said to an agent

	CrewRunQueued  = "queued"
	CrewRunRunning = "running"
	CrewRunDone    = "done"
	CrewRunFailed  = "failed"
	CrewRunStopped = "stopped"
	CrewRunSilent  = "silent" // read along and had nothing to say

	CrewMaxRole        = 6000
	CrewMaxPersona     = 1000
	CrewMaxPersonaName = 40
	CrewMaxDescription = 140
	CrewMaxJobPrompt   = 1000
	CrewMaxJobs        = 10 // per channel
	CrewMaxAgents      = 8  // per channel
	CrewMaxServerAgent = 30 // per server with an account of its own
	CrewMaxModels      = 60 // in one list to choose from
	CrewAvatarBytes    = 48 << 10
	CrewAvatarSide     = 256

	// Messages an agent reads: its own channel further back than a visit.
	CrewContextFixed = 40
	CrewContextVisit = 12
	// Agents may answer each other this often until a person says something.
	CrewChainMax = 6
)

func ValidCrewMode(mode string) bool { return mode == CrewModeMention || mode == CrewModeListen }

// CrewModel is a model of OpenRouter the superadmin allows. Prices in dollars per token.
type CrewModel struct {
	ID              string  `json:"id" db:"id"`
	Name            string  `json:"name" db:"name"`
	PromptPrice     float64 `json:"prompt_price" db:"prompt_price"`
	CompletionPrice float64 `json:"completion_price" db:"completion_price"`
	ContextLength   int     `json:"context_length" db:"context_length"`
	Images          bool    `json:"images" db:"images"`
	// UserChoice offers it to the owners of channels
	UserChoice bool `json:"user_choice" db:"user_choice"`
	// Score is the Intelligence Index of Artificial Analysis, 0 if nobody has
	// rated the model. TopScore is the best one there was to choose from.
	Score    int `json:"score" db:"score"`
	TopScore int `json:"top_score" db:"top_score"`
	// SentenceMS is how long Crew waits for the first sentence, 0 if not measured.
	// The numbers of OpenRouter are no help: they come from everybody's requests,
	// and whether a model thinks first matters more than its speed.
	SentenceMS int `json:"sentence_ms" db:"sentence_ms"`
	// Expires is the day it is switched off (2027-02-09), Gone: it is no longer offered
	Expires string `json:"expires" db:"expires"`
	Gone    bool   `json:"gone" db:"gone"`
	// Private: there is a provider that stores nothing
	Private bool `json:"-" db:"-"`
}

// CrewPersona is how an agent appears: manner, and if wanted a name and picture.
type CrewPersona struct {
	Text   string `json:"text"`
	Name   string `json:"name"`
	Avatar string `json:"avatar"`
}

func (p CrewPersona) Empty() bool { return p.Text == "" && p.Name == "" && p.Avatar == "" }

type CrewAgent struct {
	ID            string `json:"id" db:"id"`
	Name          string `json:"name" db:"name"`
	Description   string `json:"description" db:"description"`
	Role          string `json:"role" db:"role"`
	ModelID       string `json:"model_id" db:"model_id"`
	FallbackID    string `json:"fallback_id" db:"fallback_id"`
	Internet      bool   `json:"internet" db:"internet"`
	PersonaText   string `json:"persona_text" db:"persona_text"`
	PersonaName   string `json:"persona_name" db:"persona_name"`
	PersonaAvatar string `json:"persona_avatar" db:"persona_avatar"`
	PersonaLocked bool   `json:"persona_locked" db:"persona_locked"`
	MaxTokens     int    `json:"max_tokens" db:"max_tokens"`
	// AutoDaily is how many messages a day it may write on its own per channel
	AutoDaily int  `json:"auto_daily" db:"auto_daily"`
	Active    bool `json:"active" db:"active"`
	// Voice is what it speaks with in voice channels, empty: it only writes
	Voice string `json:"voice" db:"voice"`
	// VoiceModelID answers in conversations, where speed counts more. Empty: the same.
	VoiceModelID string `json:"voice_model_id" db:"voice_model_id"`
	// OwnerID is empty for the agents of the superadmin, they are for everybody
	OwnerID string `json:"owner_id" db:"owner_id"`
	// ServerID is the server it belongs to, one with an account of its own. Empty
	// for all others. A name is taken only once in one place.
	ServerID string `json:"server_id" db:"server_id"`
}

// CrewVoice is a voice an agent can have.
type CrewVoice struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Provider string `json:"-"`
}

var CrewVoices = []CrewVoice{
	{ID: "mia", Name: i18n.Mark("Mia, hell"), Provider: "de-DE-Mia:MAI-Voice-2.1-Flash"},
	{ID: "harper", Name: i18n.Mark("Harper, mittel"), Provider: "de-DE-Harper:MAI-Voice-2.1-Flash"},
	{ID: "klaus", Name: i18n.Mark("Klaus, tief"), Provider: "de-DE-Klaus:MAI-Voice-2.1-Flash"},
	{ID: "grant", Name: i18n.Mark("Grant, sehr tief"), Provider: "de-DE-Grant:MAI-Voice-2.1-Flash"},
}

func CrewVoiceNamed(id string) (CrewVoice, bool) {
	for _, voice := range CrewVoices {
		if voice.ID == id {
			return voice, true
		}
	}
	return CrewVoice{}, false
}

func (a CrewAgent) Persona() CrewPersona {
	return CrewPersona{Text: a.PersonaText, Name: a.PersonaName, Avatar: a.PersonaAvatar}
}

// CrewChannelAgent is an agent that belongs to a channel.
type CrewChannelAgent struct {
	ChannelID     string `json:"-" db:"channel_id"`
	AgentID       string `json:"agent_id" db:"agent_id"`
	Mode          string `json:"mode" db:"mode"`
	ModelID       string `json:"model_id" db:"model_id"` // empty: the one of the agent
	PersonaText   string `json:"persona_text" db:"persona_text"`
	PersonaName   string `json:"persona_name" db:"persona_name"`
	PersonaAvatar string `json:"persona_avatar" db:"persona_avatar"`
	// AutoDaily is set by the superadmin for this channel only
	AutoDaily sql.NullInt64 `json:"-" db:"auto_daily"`
}

func (c CrewChannelAgent) Persona() CrewPersona {
	return CrewPersona{Text: c.PersonaText, Name: c.PersonaName, Avatar: c.PersonaAvatar}
}

// CrewPersonaFor picks the persona: that of the channel, else that of the
// agent. A locked agent keeps its own everywhere.
func CrewPersonaFor(agent CrewAgent, own *CrewChannelAgent) CrewPersona {
	if own != nil && !agent.PersonaLocked && !own.Persona().Empty() {
		return own.Persona()
	}
	return agent.Persona()
}

// CrewAutoLimit is how many messages a day the agent may write on its own there.
func CrewAutoLimit(agent CrewAgent, own *CrewChannelAgent) int {
	if own != nil && own.AutoDaily.Valid {
		return int(own.AutoDaily.Int64)
	}
	return agent.AutoDaily
}

// CrewSettings are the limits of the superadmin. Money in dollars, as OpenRouter bills it.
type CrewSettings struct {
	// Paused stops all agents at once
	Paused        bool    `json:"paused" db:"paused"`
	DailyTotalUSD float64 `json:"daily_total_usd" db:"daily_total_usd"`
	DailyUserUSD  float64 `json:"daily_user_usd" db:"daily_user_usd"`
	// OthersAutoDaily caps what all agents together write on their own in a
	// channel that belongs to somebody else
	OthersAutoDaily int `json:"others_auto_daily" db:"others_auto_daily"`
	ChannelsPerUser int `json:"channels_per_user" db:"channels_per_user"`
	// ZDROnly uses only providers that store nothing
	ZDROnly bool `json:"zdr_only" db:"zdr_only"`
	// Agents users make themselves: how many, with which model if they choose
	// none, and whether they may search the internet
	AgentsPerUser int    `json:"agents_per_user" db:"agents_per_user"`
	AgentModel    string `json:"agent_model" db:"agent_model"`
	AgentInternet bool   `json:"agent_internet" db:"agent_internet"`
	// OwnKeys: owners of servers may use an OpenRouter account of their own
	OwnKeys bool `json:"own_keys" db:"own_keys"`
}

func DefaultCrewSettings() CrewSettings {
	return CrewSettings{DailyTotalUSD: 1, DailyUserUSD: 0.2, OthersAutoDaily: 20, ChannelsPerUser: 20, ZDROnly: true, AgentsPerUser: 3, AgentInternet: true, OwnKeys: true}
}

// Valid keeps typing errors from opening the purse.
func (s CrewSettings) Valid() bool {
	return s.DailyTotalUSD >= 0 && s.DailyTotalUSD <= 100 && s.DailyUserUSD >= 0 && s.DailyUserUSD <= 100 &&
		s.OthersAutoDaily >= 0 && s.OthersAutoDaily <= 1000 && s.ChannelsPerUser >= 0 && s.ChannelsPerUser <= 500 &&
		s.AgentsPerUser >= 0 && s.AgentsPerUser <= CrewMaxOwnAgents
}

// CrewJob is a task an agent does by itself at a set time.
type CrewJob struct {
	ID        string `json:"id" db:"id"`
	ChannelID string `json:"-" db:"channel_id"`
	AgentID   string `json:"agent_id" db:"agent_id"`
	CreatedBy string `json:"-" db:"created_by"`
	Prompt    string `json:"prompt" db:"prompt"`
	// Days has a bit per weekday, Monday first. 0 means once, on RunDate.
	Days      int       `json:"days" db:"days"`
	RunTime   string    `json:"time" db:"run_time"` // 07:30
	RunDate   string    `json:"date" db:"run_date"` // 2027-01-05, only for once
	Active    bool      `json:"active" db:"active"`
	NextRun   NullTime  `json:"next_run" db:"next_run"`
	LastRun   NullTime  `json:"last_run" db:"last_run"`
	LastError string    `json:"last_error" db:"last_error"`
	CreatedAt time.Time `json:"-" db:"created_at"`
}

// CrewZone is where the days and the times of the jobs count.
func CrewZone() *time.Location {
	zone, err := time.LoadLocation("Europe/Berlin")
	if err != nil {
		return time.Local
	}
	return zone
}

// CrewDay is the calendar day the limits belong to.
func CrewDay(at time.Time) string { return at.In(CrewZone()).Format(time.DateOnly) }

// Next is the first time after `after` the job is due, ok is false if there is none.
func (j CrewJob) Next(after time.Time) (next time.Time, ok bool) {
	zone := CrewZone()
	clock, err := time.Parse("15:04", j.RunTime)
	if err != nil {
		return time.Time{}, false
	}
	on := func(day time.Time) time.Time {
		return time.Date(day.Year(), day.Month(), day.Day(), clock.Hour(), clock.Minute(), 0, 0, zone)
	}
	if j.Days == 0 {
		day, err := time.Parse(time.DateOnly, j.RunDate)
		if err != nil {
			return time.Time{}, false
		}
		next = on(day)
		return next, next.After(after)
	}
	today := after.In(zone)
	for i := range 8 {
		day := time.Date(today.Year(), today.Month(), today.Day()+i, 12, 0, 0, 0, zone)
		weekday := (int(day.Weekday()) + 6) % 7 // Monday is 0
		if next = on(day); j.Days&(1<<weekday) != 0 && next.After(after) {
			return next, true
		}
	}
	return time.Time{}, false
}

// CrewRun is one time an agent was at work.
type CrewRun struct {
	ID         string  `db:"id"`
	ChannelID  string  `db:"channel_id"`
	AgentID    string  `db:"agent_id"`
	JobID      string  `db:"job_id"`
	Trigger    string  `db:"cause"`
	AskedBy    string  `db:"asked_by"` // empty if nobody did
	Payer      string  `db:"payer"`
	MessageID  int64   `db:"message_id"`
	Autonomous bool    `db:"autonomous"`
	Prompt     string  `db:"prompt"` // of a job, it may change meanwhile
	Status     string  `db:"status"`
	Reserved   float64 `db:"reserved"`
	// KeyServer is the server whose own account pays, empty for the superadmin's
	KeyServer string `db:"key_server"`
	// Spoken: the question came by voice, the answer is read aloud. Not stored,
	// after a restart nobody waits for the sound any more.
	Spoken bool `db:"-"`
}

// CrewSource is a page an agent has read.
type CrewSource struct {
	URL   string `json:"url"`
	Title string `json:"title"`
}

// CrewSources is stored as JSON next to the message.
type CrewSources []CrewSource

func (s CrewSources) JSON() string {
	if len(s) == 0 {
		return ""
	}
	data, err := json.Marshal(s)
	if err != nil {
		return ""
	}
	return string(data)
}

func (s *CrewSources) Scan(value any) error {
	*s = nil
	var data []byte
	switch v := value.(type) {
	case nil:
		return nil
	case []byte:
		data = v
	case string:
		data = []byte(v)
	}
	if len(data) == 0 {
		return nil
	}
	return json.Unmarshal(data, s)
}

var crewAgentName = regexp.MustCompile(`^[\p{L}\p{N}_]{2,24}$`)

// ValidCrewAgentName: one word, so that @ and the name are enough to call it.
func ValidCrewAgentName(name string) bool { return crewAgentName.MatchString(name) }

// CrewAgentsNamed returns the ids of the agents a message calls with @.
func CrewAgentsNamed(body string, agents []CrewAgent) []string {
	members := make([]CrewMember, len(agents))
	for i, agent := range agents {
		members[i] = CrewMember{UserID: agent.ID, Username: agent.Name}
	}
	return CrewMentioned(body, members)
}

// CleanCrewPersona trims a persona and says whether it fits.
func CleanCrewPersona(p CrewPersona) (CrewPersona, bool) {
	text, _ := CleanCrewBody(p.Text)
	name, nameOK := CleanCrewLine(p.Name, CrewMaxPersonaName)
	return CrewPersona{Text: text, Name: name, Avatar: strings.TrimSpace(p.Avatar)},
		nameOK && utf8.RuneCountInString(text) <= CrewMaxPersona
}
