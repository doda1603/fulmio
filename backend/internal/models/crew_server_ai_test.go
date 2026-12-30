package models

import (
	"strings"
	"testing"
)

func TestCleanCrewKey(t *testing.T) {
	// Invented, and put together here: written out in one piece, scanners take it for a real one
	digits := strings.Repeat("0123456789abcdef", 4)
	key := "sk-or-v1-" + digits
	if got, ok := CleanCrewKey("  " + key + "\n"); !ok || got != key || CrewKeyTail(got) != "cdef" {
		t.Errorf("%q %v", got, ok)
	}
	for _, wrong := range []string{"", "sk-or-", "sk-proj-" + digits[:32], key + " " + key, "Bearer " + key, "sk-or-v1-kurz", key + "\nX: y"} {
		if _, ok := CleanCrewKey(wrong); ok {
			t.Errorf("%q is no key of OpenRouter", wrong)
		}
	}
}

func TestCrewServerLimitsOver(t *testing.T) {
	above := CrewSettings{DailyTotalUSD: 1, DailyUserUSD: 0.2, OthersAutoDaily: 20, ZDROnly: true, AgentsPerUser: 3, AgentModel: "m", AgentInternet: true, OwnKeys: true}
	got := CrewServerLimits{Preset: CrewPresetStrong, Paused: true, DailyTotalUSD: 5, DailyUserUSD: 2, AutoDaily: 7}.Over(above) // guests may not search
	want := CrewSettings{Paused: true, DailyTotalUSD: 5, DailyUserUSD: 2, OthersAutoDaily: 7, AgentsPerUser: 3, AgentModel: "m", OwnKeys: true}
	if got != want {
		t.Errorf("%+v", got)
	}
	if !DefaultCrewServerLimits().Valid() {
		t.Error("what everybody begins with")
	}
	for _, change := range []func(*CrewServerLimits){
		func(l *CrewServerLimits) { l.DailyTotalUSD = 101 }, func(l *CrewServerLimits) { l.DailyUserUSD = -1 },
		func(l *CrewServerLimits) { l.AutoDaily = 1001 }, func(l *CrewServerLimits) { l.Preset = "" }, func(l *CrewServerLimits) { l.Preset = "teuer" },
	} {
		if limits := DefaultCrewServerLimits(); func() bool { change(&limits); return limits.Valid() }() {
			t.Errorf("a typing error opens the purse: %+v", limits)
		}
	}
}

// Prices of December 2026, a usual answer costs 0.05, 0.05, 0.04 and 1 cent
func presetList() []CrewModel {
	return []CrewModel{
		{ID: "haiku", Score: 34, PromptPrice: 1e-7, CompletionPrice: 5e-7, UserChoice: true},
		{ID: "luna", Score: 36, PromptPrice: 1e-7, CompletionPrice: 5e-7, UserChoice: true},
		{ID: "mistral", Score: 31, PromptPrice: 1.05e-7, CompletionPrice: 3e-7, UserChoice: true},
		{ID: "sonnet", Score: 59, PromptPrice: 2e-6, CompletionPrice: 1e-5},
	}
}

func TestCrewPresetModels(t *testing.T) {
	const today = "2026-12-28"
	ids := func(list []CrewModel) string {
		found := CrewPresetModels(list, today)
		return found[CrewPresetCheap].ID + " " + found[CrewPresetBalanced].ID + " " + found[CrewPresetStrong].ID
	}
	with := func(more ...CrewModel) []CrewModel { return append(presetList(), more...) }
	for name, test := range map[string]struct {
		list []CrewModel
		want string
	}{
		"as it is":                         {presetList(), "mistral luna sonnet"},
		"a weak one is no saving":          {with(CrewModel{ID: "winzig", Score: 12, PromptPrice: 1e-9}), "mistral luna sonnet"},
		"too dear for the middle":          {with(CrewModel{ID: "teuer", Score: 58, PromptPrice: 1.9e-6, CompletionPrice: 9e-6}), "mistral luna sonnet"},
		"not rated":                        {with(CrewModel{ID: "neu", PromptPrice: 1e-9}), "mistral luna sonnet"},
		"gone and ended ones do not count": {with(CrewModel{ID: "weg", Score: 60, Gone: true}, CrewModel{ID: "aus", Score: 60, Expires: today}), "mistral luna sonnet"},
		"ends later":                       {with(CrewModel{ID: "noch", Score: 60, Expires: "2027-02-01", PromptPrice: 1e-5}), "mistral luna noch"},
		"two":                              {presetList()[2:], "mistral mistral sonnet"},
		"one":                              {presetList()[:1], "haiku haiku haiku"},
		"nobody has rated any":             {[]CrewModel{{ID: "a", PromptPrice: 1e-7}, {ID: "b", PromptPrice: 1e-5}, {ID: "c", PromptPrice: 3e-7}}, "a c b"},
		"none":                             {nil, "  "},
	} {
		if got := ids(test.list); got != test.want {
			t.Errorf("%s: %q, want %q", name, got, test.want)
		}
	}
}

func TestCrewModelOnServer(t *testing.T) {
	const today = "2026-12-28"
	list, settings := presetList(), CrewSettings{AgentInternet: true}
	follows := CrewAgent{VoiceModelID: "mistral", Internet: true}
	theirs := CrewAgent{ModelID: "luna", VoiceModelID: "haiku", OwnerID: "ben", Internet: true}
	in := func(model string) *CrewChannelAgent { return &CrewChannelAgent{ModelID: model} }
	for name, test := range map[string]struct {
		agent    CrewAgent
		own      *CrewChannelAgent
		spoken   bool
		preset   string
		want     string
		fallback string
	}{
		"follows the preset":                           {follows, nil, false, CrewPresetStrong, "sonnet", "luna"},
		"the one it was given":                         {CrewAgent{ModelID: "haiku"}, nil, false, CrewPresetStrong, "haiku", "luna"},
		"one that is no longer in the list":            {CrewAgent{ModelID: "weg"}, nil, false, CrewPresetCheap, "mistral", "luna"},
		"its own substitute":                           {CrewAgent{FallbackID: "haiku"}, nil, false, CrewPresetStrong, "sonnet", "haiku"},
		"a substitute that is the model itself":        {CrewAgent{FallbackID: "luna"}, nil, false, CrewPresetBalanced, "luna", "mistral"},
		"a member's choice does not cost the owner":    {theirs, nil, false, CrewPresetCheap, "mistral", "luna"},
		"the choice for a channel goes first":          {follows, in("luna"), true, CrewPresetStrong, "luna", "mistral"},
		"but not one nobody may choose":                {follows, in("sonnet"), false, CrewPresetCheap, "mistral", "luna"},
		"a channel without a choice":                   {follows, in(""), false, CrewPresetStrong, "sonnet", "luna"},
		"talking needs a quick one":                    {follows, nil, true, CrewPresetStrong, "mistral", "luna"},
		"talking, and the agent has none for it":       {CrewAgent{}, nil, true, CrewPresetStrong, "sonnet", "luna"},
		"a member's for talking, everybody may choose": {theirs, nil, true, CrewPresetStrong, "haiku", "luna"},
	} {
		model, fallback, internet, ok := CrewModelOnServer(test.agent, test.own, test.spoken, list, settings, test.preset, today)
		if !ok || model.ID != test.want || fallback != test.fallback || internet != test.agent.Internet {
			t.Errorf("%s: %s, then %s, internet %v %v", name, model.ID, fallback, internet, ok)
		}
	}
	if _, _, internet, _ := CrewModelOnServer(theirs, nil, false, list, CrewSettings{}, CrewPresetCheap, today); internet {
		t.Error("the owner does not let agents of members search")
	}
	if _, _, internet, _ := CrewModelOnServer(follows, nil, false, list, CrewSettings{}, CrewPresetCheap, today); !internet {
		t.Error("that says nothing about the agents of the server")
	}
	if model, fallback, _, ok := CrewModelOnServer(follows, nil, false, list[:1], settings, CrewPresetStrong, today); !ok || model.ID != "haiku" || fallback != "" {
		t.Errorf("only one: %s %q", model.ID, fallback)
	}
	if model, _, _, ok := CrewModelOnServer(follows, nil, false, []CrewModel{{ID: "aus", Gone: true}}, settings, CrewPresetStrong, today); !ok || model.ID != "aus" {
		t.Errorf("whoever is asked says that it has ended: %s %v", model.ID, ok)
	}
	if _, _, _, ok := CrewModelOnServer(follows, nil, false, nil, settings, CrewPresetStrong, today); ok {
		t.Error("there is no model at all")
	}
}
