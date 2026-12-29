package models

import (
	"cmp"
	"math"
	"regexp"
	"slices"
	"strings"
	"time"
)

// A server may run its agents on an OpenRouter account of its owner. Everything
// they do there is then paid with that key and counts against the limits below,
// never against those of the superadmin. Without a key a server uses what the
// superadmin offers.

// CrewSystemOwnKey stands in a private channel whose people have agreed that
// its agents run on the account of the owner, CrewSystemNoKey that they no longer do.
const (
	CrewSystemOwnKey = "own_key"
	CrewSystemNoKey  = "no_key"
)

// CrewServerAI is what the owner of a server has set. The key itself is in none
// of these fields, only its end, so that somebody recognises it.
type CrewServerAI struct {
	ServerID string `json:"-" db:"server_id"`
	// OwnerID has connected the account. The key only works as long as the
	// server belongs to them.
	OwnerID string `json:"-" db:"owner_id"`
	KeyTail string `json:"key_tail" db:"key_tail"`
	CrewServerLimits
	ConnectedAt time.Time `json:"connected_at" db:"connected_at"`
}

// How strong the agents of a server are. Which model stands behind it follows
// from the models of the server, see CrewPresetModels.
const (
	CrewPresetCheap    = "cheap"
	CrewPresetBalanced = "balanced"
	CrewPresetStrong   = "strong"
)

var CrewPresets = []string{CrewPresetCheap, CrewPresetBalanced, CrewPresetStrong}

// CrewServerLimits is what the owner decides for a server with an account of
// its own. Money in dollars, as OpenRouter bills it.
type CrewServerLimits struct {
	Preset string `json:"preset" db:"preset"`
	// Paused stops the agents of this server
	Paused        bool    `json:"paused" db:"paused"`
	DailyTotalUSD float64 `json:"daily_total_usd" db:"daily_total_usd"`
	// DailyUserUSD is per member, the owner only has the total
	DailyUserUSD float64 `json:"daily_user_usd" db:"daily_user_usd"`
	// AutoDaily caps what all agents together write on their own in a channel
	AutoDaily int `json:"auto_daily" db:"auto_daily"`
	// ZDROnly uses only providers that store nothing
	ZDROnly bool `json:"zdr_only" db:"zdr_only"`
	// Guests: members may bring agents of their own along, and those may search the internet
	Guests        bool `json:"guests" db:"guests"`
	GuestInternet bool `json:"guest_internet" db:"guest_internet"`
}

// DefaultCrewServerLimits are the ones everybody else has, too.
func DefaultCrewServerLimits() CrewServerLimits {
	usual := DefaultCrewSettings()
	return CrewServerLimits{Preset: CrewPresetBalanced, DailyTotalUSD: usual.DailyTotalUSD, DailyUserUSD: usual.DailyUserUSD, AutoDaily: usual.OthersAutoDaily, ZDROnly: usual.ZDROnly,
		Guests: true, GuestInternet: usual.AgentInternet}
}

func (l CrewServerLimits) Valid() bool {
	return slices.Contains(CrewPresets, l.Preset) && l.DailyTotalUSD >= 0 && l.DailyTotalUSD <= 100 && l.DailyUserUSD >= 0 && l.DailyUserUSD <= 100 && l.AutoDaily >= 0 && l.AutoDaily <= 1000
}

// Over puts what the owner of a server decides in the place of the settings of
// the superadmin.
func (l CrewServerLimits) Over(s CrewSettings) CrewSettings {
	s.Paused, s.DailyTotalUSD, s.DailyUserUSD, s.OthersAutoDaily, s.ZDROnly = l.Paused, l.DailyTotalUSD, l.DailyUserUSD, l.AutoDaily, l.ZDROnly
	s.AgentInternet = l.GuestInternet
	return s
}

var crewKeyShape = regexp.MustCompile(`^sk-or-[A-Za-z0-9_-]{16,200}$`)

// CleanCrewKey trims what somebody has pasted and says whether it can be a key
// of OpenRouter at all. Whether it works only OpenRouter knows.
func CleanCrewKey(text string) (key string, ok bool) {
	key = strings.TrimSpace(text)
	return key, crewKeyShape.MatchString(key)
}

// CrewKeyTail is how much of a key is shown.
func CrewKeyTail(key string) string { return key[max(0, len(key)-4):] }

// crewAnswerCost is the price of a usual answer in dollars: the last messages and
// the rules are read, a few paragraphs written. The page counts the same (lib/crew/models.ts).
func crewAnswerCost(m CrewModel) float64 { return 2500*m.PromptPrice + 500*m.CompletionPrice }

// CrewPresetModels finds the model behind every preset. All in the list have
// shown that they answer. Whether members may choose them for a channel does not
// matter here. A weak model is no saving, so nothing counts that is less than
// half as strong as the strongest.
func CrewPresetModels(list []CrewModel, today string) map[string]CrewModel {
	usable := slices.DeleteFunc(slices.Clone(list), func(m CrewModel) bool { return m.Gone || m.Expires != "" && m.Expires <= today })
	if len(usable) == 0 {
		return map[string]CrewModel{}
	}
	cost := func(a, b CrewModel) int { return cmp.Compare(crewAnswerCost(a), crewAnswerCost(b)) }
	name := func(a, b CrewModel) int { return strings.Compare(a.ID, b.ID) }
	strongest := func(a, b CrewModel) int { return cmp.Or(cmp.Compare(b.Score, a.Score), cost(a, b), name(a, b)) }
	strong := slices.MinFunc(usable, strongest)
	if strong.Score == 0 {
		// Nobody has rated any of them, then the price is the only hint
		strong = slices.MaxFunc(usable, func(a, b CrewModel) int { return cmp.Or(cost(a, b), name(b, a)) })
	}
	solid := slices.DeleteFunc(usable, func(m CrewModel) bool { return 2*m.Score < strong.Score })
	cheap := slices.MinFunc(solid, func(a, b CrewModel) int { return cmp.Or(cost(a, b), cmp.Compare(b.Score, a.Score), name(a, b)) })
	// In the middle, as prices go: they differ by factors, not by cents
	middle := math.Sqrt(crewAnswerCost(cheap) * crewAnswerCost(strong))
	between := slices.DeleteFunc(slices.Clone(solid), func(m CrewModel) bool {
		return m.ID == cheap.ID || m.ID == strong.ID || crewAnswerCost(m) > middle || m.Score < cheap.Score
	})
	balanced := cheap
	if len(between) > 0 {
		balanced = slices.MinFunc(between, strongest)
	}
	return map[string]CrewModel{CrewPresetCheap: cheap, CrewPresetBalanced: balanced, CrewPresetStrong: strong}
}

// CrewModelOnServer is CrewModelFor on a server with an account of its own, with
// its own list. An agent without a model follows the preset, and so do those of
// members: what they have chosen elsewhere is not for this owner to pay. The
// choice for a channel goes first, then for a spoken answer the one for talking.
func CrewModelOnServer(agent CrewAgent, own *CrewChannelAgent, spoken bool, list []CrewModel, settings CrewSettings, preset, today string) (model CrewModel, fallback string, internet, ok bool) {
	find := func(id string, offered bool) (CrewModel, bool) {
		for _, m := range list {
			if id != "" && m.ID == id && !m.Gone && (m.UserChoice || !offered) {
				return m, true
			}
		}
		return CrewModel{}, false
	}
	guest := agent.OwnerID != ""
	usual := CrewPresetModels(list, today)
	if model, ok = usual[preset]; !ok {
		if len(list) == 0 {
			return CrewModel{}, "", false, false
		}
		// All of them have ended, whoever is asked will say so
		model = list[0]
	}
	if chosen, known := find(agent.ModelID, false); known && !guest {
		model = chosen
	}
	if quick, known := find(agent.VoiceModelID, guest); known && spoken {
		model = quick
	}
	if own != nil {
		if chosen, known := find(own.ModelID, true); known {
			model = chosen
		}
	}
	if second, known := find(agent.FallbackID, false); known && !guest {
		fallback = second.ID
	}
	// Without one the next best steps in
	for _, id := range []string{CrewPresetBalanced, CrewPresetCheap, CrewPresetStrong} {
		if second, known := usual[id]; known && (fallback == "" || fallback == model.ID) && second.ID != model.ID {
			fallback = second.ID
		}
	}
	if fallback == model.ID {
		fallback = ""
	}
	return model, fallback, agent.Internet && (!guest || settings.AgentInternet), true
}
