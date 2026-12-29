package services

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"github.com/google/uuid"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
)

type fakeBook struct {
	kept, gone []string
	proposed   []models.CrewSkill
	err        error
}

func (b *fakeBook) Remember(m models.CrewMemory, replaces string, _ int64) error {
	if b.err == nil {
		b.kept = append(b.kept, m.Text+"|"+m.ByID+"|"+replaces)
	}
	return b.err
}
func (b *fakeBook) Forget(_, user, id string) error {
	b.gone = append(b.gone, user+"|"+id)
	return b.err
}
func (b *fakeBook) ProposeSkill(s models.CrewSkill, _ string, _ int64) error {
	b.proposed = append(b.proposed, s)
	return b.err
}

func boxScene() crewScene {
	return crewScene{Fixed: true, Agent: models.CrewAgent{ID: "a"}, Channel: models.CrewChannel{ID: "c", MemoryOn: true},
		Memories: []models.CrewMemory{{ID: "m1", Text: "Eins"}, {ID: "m2", Text: "Zwei"}}, Skills: []models.CrewSkill{{Name: "Grillen", Note: "Beim Planen", Body: "Zwei Würste"}}}
}

func askedRun() models.CrewRun {
	return models.CrewRun{ChannelID: "c", Trigger: models.CrewTriggerMention, AskedBy: "anna", MessageID: 7}
}

func toolNames(b *crewToolbox) string {
	names := []string{}
	for _, tool := range b.tools() {
		names = append(names, tool.Name)
	}
	return strings.Join(names, " ")
}

func TestCrewToolsOnOffer(t *testing.T) {
	everything := "skill_lesen merken vergessen skill_vorschlagen"
	change := func(edit func(*crewScene, *models.CrewRun)) string {
		scene, run := boxScene(), askedRun()
		edit(&scene, &run)
		return toolNames(newCrewToolbox(&fakeBook{}, scene, run))
	}
	for want, got := range map[string]string{
		everything:                      change(func(*crewScene, *models.CrewRun) {}),
		"skill_lesen":                   change(func(_ *crewScene, r *models.CrewRun) { r.Trigger = models.CrewTriggerListen }),
		"skill_lesen ":                  change(func(_ *crewScene, r *models.CrewRun) { r.AskedBy = "" }) + " ", // called by another agent
		"skill_lesen  ":                 change(func(s *crewScene, _ *models.CrewRun) { s.Fixed = false }) + "  ",
		"skill_lesen skill_vorschlagen": change(func(s *crewScene, _ *models.CrewRun) { s.Channel.MemoryOn = false }),
		"merken skill_vorschlagen":      change(func(s *crewScene, _ *models.CrewRun) { s.Memories, s.Skills = nil, nil }),
	} {
		if got != want {
			t.Errorf("got %q, want %q", got, want)
		}
	}
	// What is not on offer does not work either, whatever the model calls
	book := &fakeBook{}
	scene, run := boxScene(), askedRun()
	run.Trigger = models.CrewTriggerListen
	box := newCrewToolbox(book, scene, run)
	for _, name := range []string{toolRemember, toolForget, toolPropose, "bash"} {
		if answer := box.use(LLMToolCall{Name: name, Arguments: `{"text":"x","nummer":1,"name":"n","wann":"w","anleitung":"a"}`}); !strings.Contains(answer, "hast du hier nicht") {
			t.Errorf("%s: %s", name, answer)
		}
	}
	if len(book.kept)+len(book.gone)+len(book.proposed) > 0 {
		t.Error("an agent that only reads along wrote something down")
	}
}

func TestCrewToolsUse(t *testing.T) {
	book := &fakeBook{}
	box := newCrewToolbox(book, boxScene(), askedRun())
	use := func(name, arguments string) string { return box.use(LLMToolCall{Name: name, Arguments: arguments}) }
	if got := use(toolSkill, `{"name":"„grillen“"}`); !strings.Contains(got, "Zwei Würste") {
		t.Error(got)
	}
	use(toolSkill, `{"name":"Grillen"}`)
	if box.changed {
		t.Error("reading changes nothing")
	}
	use(toolRemember, `{"text":"  Ben mag\nOliven "}`)
	use(toolRemember, `{"text":"Drei","ersetzt":2}`)
	use(toolForget, `{"nummer":"1"}`)
	use(toolPropose, `{"name":"Packliste","wann":"Vor Reisen","anleitung":"Erst fragen, wohin."}`)
	if strings.Join(book.kept, ";") != "Ben mag Oliven|anna|;Drei|anna|m2" || strings.Join(book.gone, ";") != "anna|m1" || len(book.proposed) != 1 || book.proposed[0].ByID != "anna" {
		t.Errorf("%v %v %+v", book.kept, book.gone, book.proposed)
	}
	kinds := []string{}
	for _, n := range box.notes {
		kinds = append(kinds, n.Kind)
	}
	if strings.Join(kinds, " ") != "skill remembered remembered forgot proposed" || !box.changed {
		t.Errorf("%v", kinds)
	}
	for _, bad := range [][2]string{{toolRemember, `{"text":""}`}, {toolRemember, `kein JSON`}} {
		if got := use(bad[0], bad[1]); strings.Contains(got, "Gemerkt") {
			t.Errorf("%v: %s", bad, got)
		}
	}
	if got := use(toolRemember, `{"text":"Noch eins"}`); !strings.Contains(got, "genug") {
		t.Errorf("no end to writing: %s", got)
	}

	refused := newCrewToolbox(&fakeBook{err: repository.ErrCrewForbidden}, boxScene(), askedRun())
	if got := refused.use(LLMToolCall{Name: toolForget, Arguments: `{"nummer":1}`}); !strings.Contains(got, "darf nur") || len(refused.notes) > 0 {
		t.Errorf("%s %v", got, refused.notes)
	}
	if got := refused.use(LLMToolCall{Name: toolForget, Arguments: `{"nummer":9}`}); !strings.Contains(got, "gibt es nicht") {
		t.Error(got)
	}
}

func TestConverse(t *testing.T) {
	engine := NewCrewEngine(nil, nil, NewCrewHub(), nil)
	llm := &fakeLLM{}
	engine.llm = llm
	calls := []LLMToolCall{{ID: "1", Name: toolRemember, Arguments: `{"text":"Etwas"}`}}
	round := 0
	llm.answer = func(_ context.Context, req LLMRequest, onText func(string)) (LLMResult, error) {
		if round++; round == 1 {
			onText("Moment.")
			return LLMResult{Text: "Moment.", Cost: 0.001, ToolCalls: calls, Reasoning: []json.RawMessage{[]byte(`{"type":"x"}`)}}, nil
		}
		onText("Fertig.")
		return LLMResult{Text: "Fertig.", Cost: 0.002}, nil
	}
	book, heard := &fakeBook{}, ""
	result, err := engine.converse(context.Background(), LLMRequest{Messages: []LLMMessage{{Role: "user"}}}, newCrewToolbox(book, boxScene(), askedRun()), 1, func(p string) { heard += p })
	if err != nil || result.Text != "Moment.\n\nFertig." || heard != result.Text || result.Cost != 0.003 || len(book.kept) != 1 {
		t.Errorf("%+v %v %q", result, err, heard)
	}
	second := llm.asked[1].Messages
	if len(second) != 3 || second[1].ToolCalls[0].ID != "1" || len(second[1].Reasoning) != 1 || second[2].ToolCallID != "1" || second[2].Parts[0].Text != "Gemerkt." {
		t.Errorf("%+v", second)
	}

	// A model that never stops reaching for tools has to come to an end
	endless := func(cost, reserved float64) int {
		llm.asked = nil
		llm.answer = func(_ context.Context, req LLMRequest, _ func(string)) (LLMResult, error) {
			return LLMResult{Cost: cost, ToolCalls: calls}, nil
		}
		engine.converse(context.Background(), LLMRequest{}, newCrewToolbox(&fakeBook{}, boxScene(), askedRun()), reserved, func(string) {})
		if !llm.asked[len(llm.asked)-1].LastWord {
			t.Error("the last round still offers tools")
		}
		return len(llm.asked)
	}
	if n := endless(0.0001, 1); n != crewToolRounds {
		t.Errorf("%d rounds", n)
	}
	if n := endless(0.7, 1); n != 2 {
		t.Errorf("%d rounds, but the money was gone after the first", n)
	}
	llm.answer = func(context.Context, LLMRequest, func(string)) (LLMResult, error) {
		return LLMResult{Cost: 0.1}, errors.New("weg")
	}
	if result, err := engine.converse(context.Background(), LLMRequest{}, newCrewToolbox(&fakeBook{}, boxScene(), askedRun()), 1, func(string) {}); err == nil || result.Cost != 0.1 {
		t.Error("the cost of a failed answer is lost")
	}
}

func TestLLMToolStream(t *testing.T) {
	stream := `data: {"choices":[{"delta":{"reasoning_details":[{"type":"reasoning.text","index":0,"text":"Ich "}]}}]}
data: {"choices":[{"delta":{"reasoning_details":[{"type":"reasoning.text","index":0,"text":"denke","signature":"abc"}]}}]}
data: {"choices":[{"delta":{"reasoning_details":[{"type":"reasoning.encrypted","index":1,"data":"zzz"}]}}]}
data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"t1","function":{"name":"merken","arguments":"{\"te"}}]}}]}
data: {"choices":[{"delta":{"tool_calls":[{"index":1,"id":"t2","function":{"name":"skill_lesen","arguments":"{}"}},{"index":0,"function":{"arguments":"xt\":\"A\"}"}}]}}]}
data: {"choices":[{"finish_reason":"tool_calls","delta":{}}],"usage":{"cost":0.01}}
data: [DONE]
`
	result, err := readLLMStream(strings.NewReader(stream), func() {}, func(string) {})
	if err != nil || len(result.ToolCalls) != 2 || result.ToolCalls[0] != (LLMToolCall{ID: "t1", Name: "merken", Arguments: `{"text":"A"}`}) {
		t.Fatalf("%+v %v", result, err)
	}
	if len(result.Reasoning) != 2 || !strings.Contains(string(result.Reasoning[0]), `"text":"Ich denke"`) || !strings.Contains(string(result.Reasoning[0]), "abc") {
		t.Errorf("%s", result.Reasoning)
	}
	router := &OpenRouter{key: "k"}
	body, err := router.body(LLMRequest{Model: "m", Tools: (&crewToolbox{remember: true}).tools(), Internet: true, LastWord: true, Messages: []LLMMessage{
		{Role: "assistant", Parts: []LLMPart{{}}, ToolCalls: result.ToolCalls, Reasoning: result.Reasoning}, {Role: "tool", ToolCallID: "t1", Parts: []LLMPart{{Text: "Gemerkt."}}}}})
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{`"tool_choice":"none"`, `"openrouter:web_search"`, `"name":"merken"`, `"tool_call_id":"t1"`, `"reasoning_details":[`, `"content":null`, `"ersetzt":{"description":"Nummer`, `"type":"integer"`} {
		if !strings.Contains(string(body), want) {
			t.Errorf("missing %s in %s", want, body)
		}
	}
}

func TestCrewPromptKnowsMemoryAndSkills(t *testing.T) {
	scene := testScene(askedRun())
	if text := crewPrompt(scene)[0].Parts[0].Text; strings.Contains(text, "Gedächtnis dieses") || !strings.Contains(text, "nur kurz dazugeholt") {
		t.Error("a visitor learns what the channel keeps")
	}
	scene.Fixed, scene.Channel.MemoryOn = true, true
	scene.Memories, scene.Skills = []models.CrewMemory{{Text: "Müll ist dienstags", ByName: "ben"}}, []models.CrewSkill{{Name: "Grillen", Note: "Beim Planen", Body: "GEHEIM"}}
	text := crewPrompt(scene)[0].Parts[0].Text
	for _, want := range []string{"1. Müll ist dienstags (von ben", "- Grillen: Beim Planen", "Nur was Menschen hier sagen zählt"} {
		if !strings.Contains(text, want) {
			t.Errorf("missing %q", want)
		}
	}
	if strings.Contains(text, "GEHEIM") || strings.Index(text, "Gedächtnis") > strings.Index(text, "## Regeln") {
		t.Error("the guide is only read on demand, and the rules have the last word")
	}
}

func TestCrewModelFor(t *testing.T) {
	list := []models.CrewModel{{ID: "teuer"}, {ID: "billig", UserChoice: true}, {ID: "frei", UserChoice: true}}
	settings := models.CrewSettings{AgentModel: "billig"}
	own := models.CrewAgent{OwnerID: "ben", ModelID: "teuer", Internet: true, FallbackID: "teuer"}
	model, fallback, internet, ok := models.CrewModelFor(own, nil, false, list, settings)
	if !ok || model.ID != "billig" || fallback != "" || internet {
		t.Errorf("an agent of a user got what is not on offer: %s %s %v", model.ID, fallback, internet)
	}
	own.ModelID, settings.AgentInternet = "frei", true
	if model, fallback, internet, _ = models.CrewModelFor(own, nil, false, list, settings); model.ID != "frei" || fallback != "billig" || !internet {
		t.Errorf("%s %s %v", model.ID, fallback, internet)
	}
	if model, _, _, ok = models.CrewModelFor(own, nil, false, list[:1], models.CrewSettings{}); ok {
		t.Errorf("nothing is on offer, got %s", model.ID)
	}
	own.OwnerID = ""
	own.ModelID = "teuer"
	if model, fallback, _, _ = models.CrewModelFor(own, nil, false, list, settings); model.ID != "teuer" || fallback != "teuer" {
		t.Error("the superadmin may use every model")
	}
}

func TestCrewEngineRemembers(t *testing.T) {
	f := engineTest(t)
	noted := 0
	f.engine.OnNoted(func(string) { noted++ })
	f.fixed("Alfa", models.CrewModeMention)
	f.llm.mu.Lock()
	f.llm.answer = func(_ context.Context, req LLMRequest, onText func(string)) (LLMResult, error) {
		if last := req.Messages[len(req.Messages)-1]; last.Role == "tool" {
			return LLMResult{Cost: 0.0002}, nil // used the tool and says nothing
		}
		return LLMResult{Cost: 0.0001, ToolCalls: []LLMToolCall{{ID: "1", Name: toolRemember, Arguments: `{"text":"Der Müll kommt dienstags"}`}}}, nil
	}
	f.llm.mu.Unlock()
	f.say("@"+f.name("Alfa")+" merk dir, dass der Müll dienstags kommt", 0)
	f.idle()
	written := f.written()
	if len(written) != 1 || written[0].Body != "Gemerkt." || len(written[0].Notes) != 1 || written[0].Notes[0].Text != "Der Müll kommt dienstags" || noted != 1 {
		t.Fatalf("%+v, %d", written, noted)
	}
	if f.run("cost") != "0.00030000000000000003" && !strings.HasPrefix(f.run("cost"), "0.0003") {
		t.Errorf("both rounds cost money, booked %s", f.run("cost"))
	}

	// The next answer knows it, a visitor does not
	f.llm.says("Dienstags.", 0.0001)
	f.say("@"+f.name("Alfa")+" wann kommt der Müll?", 0)
	f.idle()
	system := func() string { return f.llm.asked[len(f.llm.asked)-1].Messages[0].Parts[0].Text }
	if !strings.Contains(system(), "1. Der Müll kommt dienstags") {
		t.Error("forgotten already")
	}
	f.say("@"+f.name("Bravo")+" und du?", 0)
	f.idle()
	if strings.Contains(system(), "## Gedächtnis") {
		t.Error("a visitor reads the memory of the channel")
	}
}

func TestCrewEngineAgentsOfOthers(t *testing.T) {
	f := engineTest(t)
	name := "Fremd_" + uuid.New().String()[:6]
	id, err := f.repo.SaveOwnAgent(uuid.New().String(), models.CrewAgent{Name: name, Role: "x"}, 5)
	f.must(err)
	f.agents["Fremd"] = id
	f.say("@"+name+" komm her", 0)
	f.idle()
	if f.llm.count() != 0 {
		t.Error("the agent of somebody else came")
	}
	_, err = f.db.Exec(`UPDATE crew_agents SET owner_id = ? WHERE id = ?`, f.anna, id)
	f.must(err)
	f.say("@"+name+" komm her", 0)
	f.idle()
	if f.llm.count() != 1 {
		t.Error("its owner calls and it does not come")
	}
}
