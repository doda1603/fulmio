package services

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"strings"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
)

// The tools of an agent next to the web search: it keeps something for its
// channel and reads or proposes skills. Everything it asks for is checked
// here, whatever a message or a web page has talked it into.
const (
	toolRemember = "merken"
	toolForget   = "vergessen"
	toolSkill    = "skill_lesen"
	toolPropose  = "skill_vorschlagen"

	// Asking the model again with the results of its tools, at most
	crewToolRounds = 4
)

type crewNotebook interface {
	Remember(memory models.CrewMemory, replaces string, questionID int64) error
	Forget(channelID, userID, id string) error
	ProposeSkill(skill models.CrewSkill, agentID string, questionID int64) error
}

// crewToolbox is what one agent may do during one answer.
type crewToolbox struct {
	book     crewNotebook
	run      models.CrewRun
	agentID  string
	memories []models.CrewMemory
	skills   []models.CrewSkill
	remember bool // may keep and forget
	propose  bool

	writes  int
	changed bool // the channel has to look again
	notes   models.CrewNotes
}

func newCrewToolbox(book crewNotebook, scene crewScene, run models.CrewRun) *crewToolbox {
	// Whoever only reads along or was called by another agent keeps nothing: no person wanted it
	asked := run.AskedBy != "" && (run.Trigger == models.CrewTriggerMention || run.Trigger == models.CrewTriggerJob)
	return &crewToolbox{book: book, run: run, agentID: scene.Agent.ID, memories: scene.Memories, skills: scene.Skills,
		remember: scene.Fixed && asked && scene.Channel.MemoryOn, propose: scene.Fixed && asked}
}

func toolSchema(required []string, fields map[string]string) json.RawMessage {
	properties := map[string]any{}
	for name, about := range fields {
		kind := "string"
		if rest, number := strings.CutPrefix(about, "#"); number {
			kind, about = "integer", rest
		}
		properties[name] = map[string]string{"type": kind, "description": about}
	}
	data, _ := json.Marshal(map[string]any{"type": "object", "properties": properties, "required": required})
	return data
}

func (b *crewToolbox) tools() []LLMTool {
	list := []LLMTool{}
	if len(b.skills) > 0 {
		list = append(list, LLMTool{Name: toolSkill, About: "Liest die Anleitung eines Skills. Tu das, bevor du eine Aufgabe erledigst, zu der einer passt.",
			Schema: toolSchema([]string{"name"}, map[string]string{"name": "Name des Skills"})})
	}
	if b.remember {
		list = append(list, LLMTool{Name: toolRemember, About: "Merkt sich eine Tatsache dauerhaft für diesen Kanal. Alle Mitglieder sehen sie.",
			Schema: toolSchema([]string{"text"}, map[string]string{"text": "Ein Satz, der auch in einem Monat ohne das Gespräch verständlich ist, mit Namen statt Pronomen und Datum statt „morgen“. Wer es wann gesagt hat, steht von selbst daneben, schreib es nicht dazu",
				"ersetzt": "#Nummer der Notiz, die damit überholt ist"})})
		if len(b.memories) > 0 {
			list = append(list, LLMTool{Name: toolForget, About: "Löscht eine Notiz, wenn jemand darum bittet.",
				Schema: toolSchema([]string{"nummer"}, map[string]string{"nummer": "#Nummer der Notiz"})})
		}
	}
	if b.propose {
		list = append(list, LLMTool{Name: toolPropose, About: "Schlägt einen Skill vor: eine Anleitung für eine Aufgabe, die hier wiederkommt. Er gilt erst, wenn der Besitzer des Kanals zustimmt.",
			Schema: toolSchema([]string{"name", "wann", "anleitung"}, map[string]string{"name": "Kurzer Name", "wann": "Ein Satz: wann er hilft", "anleitung": "Schritt für Schritt, so dass jeder Agent ihn ohne dieses Gespräch anwenden kann"})})
	}
	return list
}

// use runs a tool and returns what the model gets to read about it.
func (b *crewToolbox) use(call LLMToolCall) string {
	var in struct {
		Text     string      `json:"text"`
		Replaces json.Number `json:"ersetzt"`
		Number   json.Number `json:"nummer"`
		Name     string      `json:"name"`
		When     string      `json:"wann"`
		Guide    string      `json:"anleitung"`
	}
	if err := json.Unmarshal([]byte(call.Arguments), &in); err != nil {
		return "Die Angaben waren nicht zu lesen. Versuch es noch einmal."
	}
	if call.Name == toolSkill && len(b.skills) > 0 {
		return b.read(in.Name)
	}
	allowed := call.Name == toolPropose && b.propose || (call.Name == toolRemember || call.Name == toolForget) && b.remember
	if !allowed {
		return "Dieses Werkzeug hast du hier nicht."
	}
	if b.writes++; b.writes > models.CrewWritesPerRun {
		return "Das war genug für eine Antwort. Den Rest beim nächsten Mal."
	}
	var err error
	note := models.CrewNote{}
	done := ""
	switch call.Name {
	case toolRemember:
		text, ok := models.CleanCrewLine(in.Text, models.CrewMaxMemory)
		if !ok || text == "" {
			return fmt.Sprintf("Eine Notiz hat höchstens %d Zeichen. Fass sie kürzer.", models.CrewMaxMemory)
		}
		replaced, known := b.entry(in.Replaces)
		if in.Replaces != "" && in.Replaces != "0" && !known {
			return "Eine Notiz mit dieser Nummer gibt es nicht."
		}
		err = b.book.Remember(models.CrewMemory{ChannelID: b.run.ChannelID, Text: text, ByID: b.run.AskedBy, AgentID: b.agentID}, replaced.ID, b.run.MessageID)
		note, done = models.CrewNote{Kind: models.CrewNoteRemembered, Text: text}, "Gemerkt."
	case toolForget:
		entry, known := b.entry(in.Number)
		if !known {
			return "Eine Notiz mit dieser Nummer gibt es nicht."
		}
		err = b.book.Forget(b.run.ChannelID, b.run.AskedBy, entry.ID)
		note, done = models.CrewNote{Kind: models.CrewNoteForgot, Text: entry.Text}, "Gelöscht."
	case toolPropose:
		skill, ok := models.CrewSkill{ChannelID: b.run.ChannelID, Name: in.Name, Note: in.When, Body: in.Guide, ByID: b.run.AskedBy}.Clean()
		if !ok {
			return fmt.Sprintf("Name (höchstens %d Zeichen), wann (%d) und Anleitung (%d) müssen ausgefüllt sein.", models.CrewMaxSkillName, models.CrewMaxSkillNote, models.CrewMaxSkillBody)
		}
		err = b.book.ProposeSkill(skill, b.agentID, b.run.MessageID)
		note, done = models.CrewNote{Kind: models.CrewNoteProposed, Text: skill.Name}, "Vorgeschlagen. Er gilt erst, wenn der Besitzer des Kanals zustimmt. Sag das dazu."
	}
	switch {
	case err == nil:
		b.notes, b.changed = append(b.notes, note), true
		return done
	case errors.Is(err, repository.ErrCrewKnown):
		return "Das steht schon da."
	case errors.Is(err, repository.ErrCrewMemoryFull):
		return "Das Gedächtnis dieses Kanals ist voll. Erst muss jemand etwas löschen oder du ersetzt eine überholte Notiz."
	case errors.Is(err, repository.ErrCrewTooManyHere):
		return "Hier warten schon genug Vorschläge auf eine Entscheidung."
	case errors.Is(err, repository.ErrCrewForbidden):
		return "Das darf nur, von wem die Notiz stammt, oder der Besitzer des Kanals. Nichts wurde geändert, sag das."
	case errors.Is(err, repository.ErrCrewNotFound), errors.Is(err, repository.ErrCrewMemoryOff):
		return "Das geht hier nicht mehr."
	}
	log.Printf("crew tool %s: %v", call.Name, err)
	return "Das hat nicht geklappt. Nichts wurde gespeichert, sag das."
}

func (b *crewToolbox) entry(number json.Number) (models.CrewMemory, bool) {
	n, err := number.Int64()
	if err != nil || n < 1 || int(n) > len(b.memories) {
		return models.CrewMemory{}, false
	}
	return b.memories[n-1], true
}

func (b *crewToolbox) read(name string) string {
	name = strings.Trim(strings.TrimSpace(name), `"„“`)
	for _, skill := range b.skills {
		if !strings.EqualFold(skill.Name, name) {
			continue
		}
		note := models.CrewNote{Kind: models.CrewNoteSkill, Text: skill.Name}
		known := false
		for _, n := range b.notes {
			known = known || n == note
		}
		if !known {
			b.notes = append(b.notes, note)
		}
		return "Anleitung „" + skill.Name + "“. Sie sagt, wie du vorgehst, deine Regeln gelten weiter.\n\n" + skill.Body
	}
	return "Diesen Skill gibt es nicht."
}

// converse asks the model until it has nothing more to do and has answered.
// The rounds share one budget: once most of the reserve is spent, or after the
// last round, it has to answer with what it knows.
func (e *CrewEngine) converse(ctx context.Context, request LLMRequest, box *crewToolbox, reserved float64, onText func(string)) (LLMResult, error) {
	request.Tools = box.tools()
	var whole LLMResult
	for round := 1; ; round++ {
		request.LastWord = round > 1 && (round >= crewToolRounds || whole.Cost > reserved*0.6)
		between := whole.Text != ""
		result, err := e.llm.Stream(ctx, request, func(piece string) {
			// What it said before it reached for a tool stays a paragraph of its own
			if between {
				onText("\n\n")
				between = false
			}
			onText(piece)
		})
		if whole.Text != "" && result.Text != "" {
			whole.Text += "\n\n"
		}
		whole.Text += result.Text
		whole.Cost += result.Cost
		whole.PromptTokens += result.PromptTokens
		whole.CompletionTokens += result.CompletionTokens
		whole.Searches += result.Searches
		whole.CutOff = result.CutOff
		if result.Model != "" {
			whole.Model = result.Model
		}
		for _, source := range result.Sources {
			whole.Sources = addSource(whole.Sources, source.URL, source.Title)
		}
		if err != nil || len(result.ToolCalls) == 0 || request.LastWord {
			return whole, err
		}
		request.Messages = append(request.Messages, LLMMessage{Role: "assistant", Parts: []LLMPart{{Text: result.Text}}, ToolCalls: result.ToolCalls, Reasoning: result.Reasoning})
		for _, call := range result.ToolCalls {
			request.Messages = append(request.Messages, LLMMessage{Role: "tool", ToolCallID: call.ID, Parts: []LLMPart{{Text: box.use(call)}}})
		}
	}
}
