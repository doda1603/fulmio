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

func TestCrewWithhold(t *testing.T) {
	user := func(id, name, body string, reply *models.CrewReply) models.CrewMessage {
		return models.CrewMessage{AuthorID: id, AuthorName: name, AuthorKind: models.CrewAuthorUser, Body: body, Reply: reply,
			Files: []models.CrewFile{{Name: name + ".pdf"}}, Images: []models.CrewImage{}}
	}
	quote := &models.CrewReply{ID: 1, AuthorID: "b", AuthorKind: models.CrewAuthorUser, AuthorName: "Quentin", Body: "Quentins Geheimnis"}
	messages := []models.CrewMessage{user("b", "Quentin", "Quentins Geheimnis", nil), user("a", "anna", "Weiß jemand mehr?", quote),
		{AuthorID: "x", AuthorKind: models.CrewAuthorAgent, AuthorName: "Bravo", Body: "Ich nicht."}}
	scene := crewScene{Agent: models.CrewAgent{ID: "y", Name: "Alfa", Role: "Test"}, Fixed: true, Messages: messages, AskedBy: "anna",
		Memories: []models.CrewMemory{{ByID: "b", ByName: "Quentin", Text: "Quentin mag Nüsse"}, {ByID: "a", ByName: "anna", Text: "Freitag ist Pizza"}, {Text: "von früher"}}}
	members := []models.CrewMember{{UserID: "a", Username: "anna"}, {UserID: "b", Username: "Quentin"}}

	scene.withhold(members, map[string]bool{"a": true})
	sent, _ := json.Marshal(crewPrompt(scene))
	for _, private := range []string{"Quentin", "Geheimnis", "Nüsse"} {
		if strings.Contains(string(sent), private) {
			t.Errorf("%q goes out: %s", private, sent)
		}
	}
	for _, wanted := range []string{"Weiß jemand mehr?", "Ich nicht.", "Freitag ist Pizza", "von früher", "nicht zugestimmt"} {
		if !strings.Contains(string(sent), wanted) {
			t.Errorf("%q is missing: %s", wanted, sent)
		}
	}
	if messages[1].Reply == nil {
		t.Error("the message itself was changed")
	}

	scene.Messages = messages
	scene.withhold(members, map[string]bool{"a": true, "b": true})
	sent, _ = json.Marshal(crewPrompt(scene))
	if !strings.Contains(string(sent), "Quentins Geheimnis") || strings.Contains(string(sent), "nicht zugestimmt") {
		t.Errorf("everybody has agreed: %s", sent)
	}
}

func TestCrewConsent(t *testing.T) {
	f := accountTest(t)
	f.agrees(f.ben, false)
	_, err := f.repo.AddMember(f.channel, f.anna, f.ben)
	f.must(err)
	write := func(who, text string) repository.CrewSent {
		t.Helper()
		sent, err := f.repo.Send(repository.CrewDraft{ChannelID: f.channel, AuthorID: who, ClientID: uuid.New().String(), Body: text})
		f.must(err)
		f.engine.Heard(sent)
		f.idle()
		return sent
	}
	last := func() string {
		f.llm.mu.Lock()
		defer f.llm.mu.Unlock()
		sent, _ := json.Marshal(f.llm.asked[len(f.llm.asked)-1].Messages)
		return string(sent)
	}
	f.fixed("Alfa", models.CrewModeListen)

	// Without a yes nothing goes out, whether somebody only writes or asks
	write(f.ben, "bens Geheimnis")
	write(f.ben, "@"+f.name("Alfa")+" hallo?")
	if f.llm.count() != 0 {
		t.Fatalf("something of ben went out: %s", last())
	}
	// Also not if somebody else asks
	write(f.anna, "@"+f.name("Alfa")+" was meint er?")
	if f.llm.count() == 0 || strings.Contains(last(), "Geheimnis") || strings.Contains(last(), "ben_") {
		t.Fatalf("asked %d times: %s", f.llm.count(), last())
	}
	f.agrees(f.ben, true)
	write(f.anna, "@"+f.name("Alfa")+" und jetzt?")
	if !strings.Contains(last(), "bens Geheimnis") {
		t.Fatalf("ben has agreed: %s", last())
	}

	// A no counts from the next run on, also for recordings and for trying out
	f.agrees(f.ben, false)
	write(f.anna, "@"+f.name("Alfa")+" noch einmal")
	if strings.Contains(last(), "Geheimnis") {
		t.Fatalf("still goes out: %s", last())
	}
	before := f.llm.count()
	if _, err := f.engine.Try(context.Background(), f.ben, f.channel, f.agents["Alfa"], models.CrewPersona{Text: "Pirat"}, "Hallo"); !errors.Is(err, ErrCrewNoConsent) {
		t.Errorf("try: %v", err)
	}
	job := models.CrewRun{ID: uuid.New().String(), ChannelID: f.channel, AgentID: f.agents["Alfa"], Trigger: models.CrewTriggerJob, AskedBy: f.ben, Payer: f.anna, Autonomous: true, Prompt: "Tu was"}
	if err := f.engine.queue(job); !errors.Is(err, ErrCrewNoConsent) || !CrewLimitReached(err) {
		t.Errorf("job: %v", err)
	}
	if f.llm.count() != before {
		t.Error("the model was asked all the same")
	}
}

func TestCrewConsentVersions(t *testing.T) {
	f := engineTest(t)
	consents := repository.NewAIConsentRepository(f.db)
	counts := func(want bool) {
		t.Helper()
		given, err := consents.Of(f.anna)
		f.must(err)
		agreed, err := f.repo.AgreedToAgents([]string{f.anna})
		f.must(err)
		if len(given) > 0 != want || agreed[f.anna] != want {
			t.Errorf("want %v: %+v, %v", want, given, agreed)
		}
	}
	counts(true)
	f.must(consents.Give(f.anna, models.AIServiceCrew, models.AIConsentVersion(models.AIServiceCrew)-1)) // to a text from before
	counts(false)
	f.agrees(f.anna, true)
	counts(true)
	f.must(consents.Give(f.anna, "weather", 1)) // of the weather chat, which is gone
	f.agrees(f.anna, false)
	counts(false)
}
