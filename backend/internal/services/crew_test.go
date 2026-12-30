package services

import (
	"reflect"
	"strings"
	"testing"
	"time"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
)

func received(c *CrewClient) int { return len(c.out) }

func TestCrewHubDelivers(t *testing.T) {
	hub := NewCrewHub()
	phone, mac, ben, eva := hub.Join("anna"), hub.Join("anna"), hub.Join("ben"), hub.Join("eva")
	hub.ToUsers([]string{"anna"}, map[string]string{"t": "message"})
	if received(phone) != 1 || received(mac) != 1 || received(ben) != 0 {
		t.Error("a message for Anna has to reach both her devices and nobody else")
	}
	hub.ToAll("x")
	if received(mac) != 2 || received(ben) != 1 || received(eva) != 1 {
		t.Error("something for everybody did not reach everybody")
	}
	hub.Leave(eva)
	hub.Leave(eva)
	if hub.total != 3 || hub.users["eva"] != nil {
		t.Errorf("left behind: total %d", hub.total)
	}
}

func TestCrewHubCutsOffSlowDevices(t *testing.T) {
	hub := NewCrewHub()
	slow, quick := hub.Join("anna"), hub.Join("ben")
	for range crewClientBuffer + 1 {
		hub.ToUsers([]string{"anna"}, "x")
	}
	select {
	case <-slow.Done():
	default:
		t.Error("a device that does not read blocks memory forever")
	}
	select {
	case <-quick.Done():
		t.Error("the other device was cut off too")
	default:
	}
}

func TestCrewHubLimitsAndClose(t *testing.T) {
	hub := NewCrewHub()
	var last *CrewClient
	for range crewClientsByUser {
		last = hub.Join("anna")
	}
	if last == nil || hub.Join("anna") != nil {
		t.Error("the limit per account does not hold")
	}
	hub.Close()
	select {
	case <-last.Done():
	default:
		t.Error("a deploy would wait for this connection")
	}
	if hub.Join("ben") != nil {
		t.Error("new connections during shutdown")
	}
}

func TestCrewPushTargets(t *testing.T) {
	sent := repository.CrewSent{
		Message: models.CrewMessage{ID: 10, AuthorID: "anna"},
		Members: []repository.CrewReader{
			{UserID: "anna", Notify: "all"}, {UserID: "ben", Notify: "all"}, {UserID: "eva", Notify: "mentions"},
			{UserID: "max", Notify: "mentions"}, {UserID: "tom", Notify: "none"}, {UserID: "neu", Notify: "all", VisibleFrom: 11},
		},
		Mentioned: []string{"max", "tom"},
	}
	if got, want := crewPushTargets(sent), []string{"ben", "max"}; !reflect.DeepEqual(got, want) {
		t.Errorf("got %v, want %v", got, want)
	}
	sent.Deaf = map[string]bool{"ben": true}
	if got, want := crewPushTargets(sent), []string{"max"}; !reflect.DeepEqual(got, want) {
		t.Errorf("Ben has blocked Anna and still hears of her: %v", got)
	}
}

func TestCrewPushPause(t *testing.T) {
	p := NewCrewPusher(nil, nil)
	now := time.Now()
	if !p.due("ben", "c1", false, now) || p.due("ben", "c1", false, now.Add(10*time.Second)) {
		t.Error("a lively channel pushes every message")
	}
	if !p.due("ben", "c1", true, now.Add(20*time.Second)) {
		t.Error("a mention was held back")
	}
	if !p.due("ben", "c2", false, now) || !p.due("ben", "c1", false, now.Add(2*time.Minute)) {
		t.Error("the pause reaches too far")
	}
}

func TestCrewPushPayload(t *testing.T) {
	sent := repository.CrewSent{Channel: models.CrewChannel{ID: "c1", Name: "haus"},
		Message: models.CrewMessage{AuthorName: "Anna", Images: []models.CrewImage{{}}}}
	if p := crewPushPayload(german, sent, "Familie", false); p.Title != "Anna in #haus (Familie)" || p.Body != "Hat ein Bild geschickt" || p.Url != "/crew?c=c1" || p.Tag != "crew-c1" {
		t.Errorf("%+v", p)
	}
}

func TestCrewPushOfADirectMessage(t *testing.T) {
	sent := repository.CrewSent{Channel: models.CrewChannel{ID: "c1", Kind: models.CrewKindDirect}, Message: models.CrewMessage{AuthorName: "Anna", Body: "Bist du da?"}}
	if p := crewPushPayload(german, sent, "", false); p.Title != "Anna" || p.Body != "Bist du da?" {
		t.Errorf("%+v", p)
	}
}

// Nobody but the two can read it, so the push message cannot say more either.
func TestCrewPushOfAnEncryptedMessage(t *testing.T) {
	sent := repository.CrewSent{Channel: models.CrewChannel{ID: "c1", Kind: models.CrewKindDirect}, Message: models.CrewMessage{AuthorName: "Anna", Body: models.CrewSealedBody, Sealed: &models.CrewEnvelope{V: 1}}}
	if p := crewPushPayload(german, sent, "", false); p.Title != "Anna" || p.Body != "Neue Nachricht" {
		t.Errorf("%+v", p)
	}
	sent.Message.Images = []models.CrewImage{{}, {}}
	if p := crewPushPayload(german, sent, "", false); p.Body != "Hat Bilder geschickt" {
		t.Error(p.Body)
	}
	sent.Message.Images, sent.Message.Files = nil, []models.CrewFile{{Name: "Sprachnachricht.m4a", CrewRecording: models.CrewRecording{LengthMS: 42_000}}}
	if p := crewPushPayload(german, sent, "", false); p.Body != "Sprachnachricht (0:42)" {
		t.Error(p.Body)
	}
}

// Without a database it would fail as soon as it looked for agents.
func TestCrewNoAgentsBetweenTwoPeople(t *testing.T) {
	engine := &CrewEngine{}
	for _, body := range []string{"@Assistent hilf mir", models.CrewSealedBody} {
		if err := engine.hear(repository.CrewSent{Channel: models.CrewChannel{ID: "c1", Kind: models.CrewKindDirect}, Message: models.CrewMessage{Body: body, AuthorKind: models.CrewAuthorUser}}); err != nil {
			t.Error(err)
		}
	}
}

func TestCrewPushOfFiles(t *testing.T) {
	sent := repository.CrewSent{Channel: models.CrewChannel{ID: "c1", Name: "haus"}, Message: models.CrewMessage{AuthorName: "Anna", Files: []models.CrewFile{{Name: "plan.pdf"}}}}
	if p := crewPushPayload(german, sent, "", false); p.Body != "Hat eine Datei geschickt: plan.pdf" {
		t.Error(p.Body)
	}
	sent.Message.Files = append(sent.Message.Files, models.CrewFile{Name: "b.txt"})
	if p := crewPushPayload(german, sent, "", false); p.Body != "Hat 2 Dateien geschickt" {
		t.Error(p.Body)
	}
	sent.Message.Body = "Hier"
	if p := crewPushPayload(german, sent, "", false); p.Body != "Hier" {
		t.Error(p.Body)
	}
}

func TestCrewPushOfVoiceMessages(t *testing.T) {
	recording := models.CrewFile{Name: "Sprachnachricht.m4a", CrewRecording: models.CrewRecording{LengthMS: 42_000}}
	sent := repository.CrewSent{Channel: models.CrewChannel{ID: "c1", Kind: models.CrewKindDirect}, Message: models.CrewMessage{AuthorName: "Anna", Files: []models.CrewFile{recording}}}
	if p := crewPushPayload(german, sent, "", false); p.Title != "Anna" || p.Body != "Sprachnachricht (0:42)" {
		t.Errorf("%q %q", p.Title, p.Body)
	}
}

func TestCrewAgentsKnowThatTheyCannotListen(t *testing.T) {
	recording := models.CrewFile{Name: "Sprachnachricht.m4a", CrewRecording: models.CrewRecording{LengthMS: 42_000}}
	scene := crewScene{Agent: models.CrewAgent{ID: "a", Name: "Assistent"}, Channel: models.CrewChannel{ID: "c", Name: "haus"}, Now: time.Now(),
		Messages: []models.CrewMessage{{AuthorName: "Anna", AuthorKind: models.CrewAuthorUser, Files: []models.CrewFile{recording}},
			{AuthorName: "Ben", AuthorKind: models.CrewAuthorUser, Body: "@Assistent was sagt sie?", Reply: &models.CrewReply{AuthorName: "Anna", HasFiles: true, HasVoice: true}}}}
	prompt := crewPrompt(scene)
	rules, said := prompt[0].Parts[0].Text, prompt[1].Parts[0].Text
	if !strings.Contains(rules, "Sprachnachrichten kannst du nicht hören") || strings.Contains(rules, "angehängten Dateien") {
		t.Error(rules)
	}
	for _, want := range []string{"[Anna] (Sprachnachricht, 0:42)", "(antwortet auf eine Sprachnachricht von Anna)"} {
		if !strings.Contains(said, want) {
			t.Error(said)
		}
	}
	if strings.Contains(said, "m4a") {
		t.Error("a name nobody has given it")
	}
}

func TestCrewAgentsKnowThatTheyCannotOpenFiles(t *testing.T) {
	scene := crewScene{Agent: models.CrewAgent{ID: "a", Name: "Assistent"}, Channel: models.CrewChannel{ID: "c", Name: "haus"}, Now: time.Now(),
		Messages: []models.CrewMessage{{AuthorName: "Anna", AuthorKind: models.CrewAuthorUser, Body: "@Assistent was steht da?", Files: []models.CrewFile{{Name: "plan.pdf"}}}}}
	prompt := crewPrompt(scene)
	if !strings.Contains(prompt[0].Parts[0].Text, "öffnen kannst du sie nicht") || !strings.Contains(prompt[1].Parts[0].Text, "(mit der Datei „plan.pdf“)") {
		t.Errorf("%+v", prompt)
	}
	scene.Messages[0].Files = nil
	if strings.Contains(crewPrompt(scene)[0].Parts[0].Text, "angehängten Dateien") {
		t.Error("a rule about something that is not there")
	}
}
