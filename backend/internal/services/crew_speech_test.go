package services

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
)

func testWav(seconds float64, rate uint32) []byte {
	size := uint32(seconds * float64(rate) * 2)
	var b bytes.Buffer
	b.WriteString("RIFF")
	binary.Write(&b, binary.LittleEndian, 36+size)
	b.WriteString("WAVEfmt ")
	for _, v := range []any{uint32(16), uint16(1), uint16(1), rate, rate * 2, uint16(2), uint16(16)} {
		binary.Write(&b, binary.LittleEndian, v)
	}
	b.WriteString("data")
	binary.Write(&b, binary.LittleEndian, size)
	b.Write(make([]byte, size))
	return b.Bytes()
}

func TestCrewWavLength(t *testing.T) {
	if seconds, err := CrewWavLength(testWav(2, CrewWavRate)); err != nil || seconds != 2 {
		t.Errorf("%v %v", seconds, err)
	}
	for name, wav := range map[string][]byte{"nothing": nil, "no sound file": bytes.Repeat([]byte("x"), 90), "other rate": testWav(2, 48000), "too short": testWav(0.1, CrewWavRate), "too long": testWav(40, CrewWavRate)} {
		if _, err := CrewWavLength(wav); !errors.Is(err, ErrCrewBadSound) {
			t.Errorf("%s: %v", name, err)
		}
	}
}

func TestNextSentence(t *testing.T) {
	cases := []struct {
		text  string
		first bool
		want  string
	}{
		{"Morgen wird es sonnig. Ab Mittag", true, "Morgen wird es sonnig."},
		{"Ja. Morgen wird es sonnig. Ab Mittag", true, "Ja. Morgen wird es sonnig."},
		{"Hallo Ben! Für acht Leute", true, "Hallo Ben!"},
		{"Der Kurs beginnt am 3. Januar um", true, ""},
		{"Nimm z. B. einen Topf mit ca. 5 Litern dafür. Dann", true, "Nimm z. B. einen Topf mit ca. 5 Litern dafür."},
		{"Das kostet etwa 3.500 Euro im", true, ""},
		{"Morgen wird es sonnig.", true, ""}, // might go on with a digit
		{"Morgen wird es sonnig. Ab Mittag", false, ""},
		{"Ein erster Gedanke dazu\nund ein zweiter", true, "Ein erster Gedanke dazu\n"},
	}
	for _, c := range cases {
		got, rest, ok := nextSentence(c.text, c.first)
		if got != c.want || ok != (c.want != "") || got+rest != c.text {
			t.Errorf("%q: %q, rest %q", c.text, got, rest)
		}
	}
}

func TestSpeakable(t *testing.T) {
	for text, want := range map[string]string{
		"**Ja**, _gern_! 🎉":                               "Ja, gern!",
		"- Eins\n- Zwei":                                  "Eins Zwei",
		"## Plan\n1. Holz kaufen":                         "Plan Holz kaufen",
		"Siehe [die Seite](https://example.org/x) dazu.":  "Siehe die Seite dazu.",
		"Mehr unter https://example.org/abc?x=1 dort":     "Mehr unter dort",
		"Nimm das:\n```js\nlet a = 1;\n```\nund dann das": "Nimm das: und dann das",
		"[ben] Hallo @Recherche, a | b":                   "ben Hallo Recherche, a b",
		"👍":                                               "",
		" . ":                                             "",
	} {
		if got := speakable(text); got != want {
			t.Errorf("%q: %q, want %q", text, got, want)
		}
	}
}

func TestCrewClipsAreForgotten(t *testing.T) {
	var clips crewClips
	now := time.Now()
	old := clips.put("c", []byte("alt"), now)
	young := clips.put("c", []byte("neu"), now.Add(crewClipLife+time.Second))
	if _, ok := clips.get(old); ok {
		t.Error("an old one is still there")
	}
	if clip, ok := clips.get(young); !ok || string(clip.sound) != "neu" || clip.channelID != "c" {
		t.Errorf("%+v", clip)
	}
	for range 10 {
		clips.put("c", make([]byte, 3<<20), now.Add(crewClipLife+time.Second))
	}
	if clips.size > crewClipsMax {
		t.Errorf("%d MB in memory", clips.size>>20)
	}
}

// fakeSpeech needs longest for the first sentence, and fails on a word.
type fakeSpeech struct {
	mu    sync.Mutex
	heard string
	said  []string
}

func (f *fakeSpeech) Transcribe(context.Context, LLMVia, []byte) (string, float64, error) {
	return f.heard, 0.0002, nil
}
func (f *fakeSpeech) Speak(ctx context.Context, _ LLMVia, text, voice string) ([]byte, error) {
	f.mu.Lock()
	f.said = append(f.said, text)
	n := len(f.said)
	f.mu.Unlock()
	time.Sleep(time.Duration(30/n) * time.Millisecond)
	if strings.Contains(text, "kaputt") {
		return nil, &LLMError{Status: 503}
	}
	return []byte(voice + ":" + text), ctx.Err()
}

func speechTest() (*CrewEngine, *fakeSpeech, *CrewClient) {
	hub, voice, speech := NewCrewHub(), NewCrewVoice(), &fakeSpeech{}
	engine := NewCrewEngine(nil, nil, hub, &fakeLLM{})
	engine.SetVoice(voice, speech)
	anna := hub.Join("anna")
	voice.Join(anna, "c", person("a1", "anna"), nil)
	for len(anna.out) > 0 {
		<-anna.out
	}
	return engine, speech, anna
}

func speechOf(t *testing.T, engine *CrewEngine, client *CrewClient) (said []string, last crewSpeechEvent) {
	t.Helper()
	for len(client.out) > 0 {
		var event crewSpeechEvent
		json.Unmarshal(<-client.out, &event)
		if last = event; event.Last {
			return
		}
		sound, channel, ok := engine.Clip(event.Clip)
		if !ok || channel != "c" {
			t.Errorf("no sound for %+v", event)
		}
		said = append(said, string(sound))
	}
	return
}

func TestCrewSpeakerKeepsTheOrder(t *testing.T) {
	engine, _, anna := speechTest()
	speaker := engine.newSpeaker(context.Background(), models.CrewRun{ID: "r", ChannelID: "c", AgentID: "x"}, "mia", LLMVia{ZDROnly: true})
	text := "Morgen wird es sonnig. Am Nachmittag ziehen von Westen her ein paar harmlose Wolken durch. Abends bleibt es trocken, und **nachts** kühlt es auf drei Grad ab. Viel Spaß"
	for _, word := range strings.SplitAfter(text, " ") {
		speaker.add(word)
	}
	cost := speaker.finish()
	said, last := speechOf(t, engine, anna)
	if strings.Join(said, "|") != "mia:Morgen wird es sonnig.|mia:Am Nachmittag ziehen von Westen her ein paar harmlose Wolken durch.|mia:Abends bleibt es trocken, und nachts kühlt es auf drei Grad ab.|mia:Viel Spaß" {
		t.Errorf("%q", said)
	}
	if !last.Last || last.Problem != "" || last.Run != "r" || cost <= 0 || cost > 0.01 {
		t.Errorf("%+v, %f", last, cost)
	}
}

func TestCrewSpeakerSaysWhenTheVoiceFails(t *testing.T) {
	engine, _, anna := speechTest()
	speaker := engine.newSpeaker(context.Background(), models.CrewRun{ID: "r", ChannelID: "c"}, "mia", LLMVia{ZDROnly: true})
	speaker.add("Das hier ist ganz kaputt. Und das hier kommt danach, denn ein Satz allein soll nicht alles verstummen lassen. Ende")
	cost := speaker.finish()
	said, last := speechOf(t, engine, anna)
	if len(said) != 2 || !last.Last || !strings.Contains(last.Problem, "Ein Teil") || cost != crewSpeechCost(strings.TrimPrefix(said[0], "mia:"))+crewSpeechCost("Ende") {
		t.Errorf("%v %+v %f", said, last, cost)
	}
	speaker = engine.newSpeaker(context.Background(), models.CrewRun{ID: "r", ChannelID: "c"}, "mia", LLMVia{ZDROnly: true})
	speaker.add("Hier ist alles kaputt.")
	speaker.finish()
	if said, last := speechOf(t, engine, anna); len(said) != 0 || !strings.Contains(last.Problem, "nicht zu erreichen") {
		t.Errorf("%v %+v", said, last)
	}
}

func TestCrewAnswerWithoutNamesInFront(t *testing.T) {
	people := []string{"anna", "ben"}
	for text, want := range map[string]string{
		"[ben] Hallo Ben!":            "Hallo Ben!",
		"[ben]: Hallo":                "Hallo",
		"ben: zwei, anna: drei":       "ben: zwei, anna: drei",
		"[ben](https://example.org)":  "[ben](https://example.org)",
		"[Rezept](https://a.b) dazu.": "[Rezept](https://a.b) dazu.",
	} {
		if got := cleanStart(text, people); got != want {
			t.Errorf("%q: %q", text, got)
		}
	}
	engine, _, anna := speechTest()
	speaker := engine.newSpeaker(context.Background(), models.CrewRun{ID: "r", ChannelID: "c"}, "mia", LLMVia{ZDROnly: true})
	speaker.clean = func(first string) string { return cleanStart(first, people) }
	speaker.add("[ben] Hallo Ben! Nimm sechzehn")
	speaker.finish()
	if said, _ := speechOf(t, engine, anna); len(said) == 0 || said[0] != "mia:Hallo Ben!" {
		t.Errorf("%q", said)
	}
}

func TestCrewSpeakerDoesNotReadNovels(t *testing.T) {
	engine, _, anna := speechTest()
	speaker := engine.newSpeaker(context.Background(), models.CrewRun{ID: "r", ChannelID: "c"}, "mia", LLMVia{ZDROnly: true})
	speaker.add(strings.Repeat("Und dann kam noch jemand vorbei und erzählte eine lange Geschichte. ", 60))
	speaker.finish()
	// In the order the devices hear it: two sentences are made at the same time
	said, _ := speechOf(t, engine, anna)
	length := 0
	for _, s := range said {
		length += len(s) - len("mia:")
	}
	if length > crewSpeechMax+100 || said[len(said)-1] != "mia:Der Rest steht im Kanal." {
		t.Errorf("%d characters, last %q", length, said[len(said)-1])
	}
}

func TestOpenRouterHearsAndSpeaks(t *testing.T) {
	asked := []string{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Model, Voice, Input string
			Audio               struct{ Data, Format string } `json:"input_audio"`
			Provider            struct {
				ZDR    bool     `json:"zdr"`
				Ignore []string `json:"ignore"`
				Data   string   `json:"data_collection"`
			}
		}
		json.NewDecoder(r.Body).Decode(&body)
		asked = append(asked, body.Model)
		if !body.Provider.ZDR || body.Provider.Data != "deny" || (body.Model == crewHearSecond) != (len(body.Provider.Ignore) == 1) {
			t.Error("a provider may keep what was said")
		}
		switch {
		case r.URL.Path == "/audio/speech":
			w.Write([]byte(body.Voice + "/" + body.Input))
		case body.Model == crewHearModel:
			w.WriteHeader(http.StatusServiceUnavailable)
		default:
			if sound, _ := base64.StdEncoding.DecodeString(body.Audio.Data); body.Audio.Format != "wav" || len(sound) == 0 {
				t.Errorf("%+v", body.Audio)
			}
			w.Write([]byte(`{"text":" Hallo. ","usage":{"cost":0.0004}}`))
		}
	}))
	defer server.Close()
	router := &OpenRouter{key: "k", base: server.URL, client: server.Client(), keepers: map[string][]string{crewHearSecond: {"merkt"}}}
	text, cost, err := router.Transcribe(context.Background(), LLMVia{ZDROnly: true}, testWav(1, CrewWavRate))
	if err != nil || text != "Hallo." || cost != 0.0004 || len(asked) != 2 {
		t.Errorf("%q %f %v %v", text, cost, err, asked)
	}
	if sound, err := router.Speak(context.Background(), LLMVia{ZDROnly: true}, "Hallo", "klaus"); err != nil || string(sound) != "de-DE-Klaus:MAI-Voice-2.1-Flash/Hallo" {
		t.Errorf("%q %v", sound, err)
	}
	if _, err := router.Speak(context.Background(), LLMVia{ZDROnly: true}, "Hallo", "de-DE-Klaus"); err == nil {
		t.Error("a voice nobody offers")
	}
}

func TestCrewPromptWhenSpoken(t *testing.T) {
	scene := testScene(models.CrewRun{Trigger: models.CrewTriggerMention})
	scene.Spoken = true
	system := crewPrompt(scene)[0].Parts[0].Text
	if !strings.Contains(system, "wird vorgelesen") || strings.Contains(system, "**fett**") {
		t.Error("the answer would be full of marks nobody can hear")
	}
}

func TestCrewEngineSpeaks(t *testing.T) {
	f := engineTest(t)
	voice, speech := NewCrewVoice(), &fakeSpeech{heard: "Wie wird das Wetter?"}
	f.engine.SetVoice(voice, speech)
	published := []repository.CrewSent{}
	var mu sync.Mutex
	f.engine.OnAnswer(func(sent repository.CrewSent) { mu.Lock(); published = append(published, sent); mu.Unlock() })
	anna := f.engine.hub.Join(f.anna)
	voice.Join(anna, f.channel, person("a1", f.anna), nil)
	user := &models.User{ID: f.anna}
	channel := models.CrewChannel{ID: f.channel}
	ask := func() (CrewAsked, error) {
		return f.engine.Ask(context.Background(), user, channel, f.agents["Alfa"], testWav(3, CrewWavRate))
	}
	if _, err := ask(); !errors.Is(err, repository.ErrCrewNotFound) {
		t.Errorf("an agent that is not in the channel answers: %v", err)
	}
	_, err := f.repo.PutChannelAgent(f.anna, models.CrewChannelAgent{ChannelID: f.channel, AgentID: f.agents["Alfa"], Mode: models.CrewModeMention})
	f.must(err)
	agent, err := f.repo.Agent(f.agents["Alfa"])
	f.must(err)
	agent.Voice = "klaus"
	list, err := f.repo.Models()
	f.must(err)
	fast := models.CrewModel{ID: "test/schnell-" + f.anna[:8], Name: "Schnell", PromptPrice: 1e-9, CompletionPrice: 1e-9}
	f.must(f.repo.SaveModels(append(list, fast)))
	agent.VoiceModelID = fast.ID
	_, err = f.repo.SaveAgent(agent)
	f.must(err)
	f.llm.says("Morgen wird es sonnig.", 0.0001)
	asked, err := ask()
	f.must(err)
	f.idle()
	if !asked.Speaks || asked.Text != "Wie wird das Wetter?" || len(published) != 2 {
		t.Fatalf("%+v, %d messages", asked, len(published))
	}
	if question := published[0].Message; !question.Spoken || question.AuthorID != f.anna || published[1].Message.Spoken {
		t.Errorf("%+v", question)
	}
	if !published[0].Quiet || !published[1].Quiet {
		t.Error("every sentence of a conversation becomes a push message")
	}
	if model := f.llm.asked[len(f.llm.asked)-1].Model; model != fast.ID {
		t.Errorf("a conversation wants the fast model, asked %s", model)
	}
	if len(speech.said) != 1 || speech.said[0] != "Morgen wird es sonnig." {
		t.Errorf("%q", speech.said)
	}
	var cost float64
	f.must(f.db.Get(&cost, `SELECT SUM(cost) FROM crew_runs WHERE payer = ?`, f.anna))
	if want := 0.0002 + 0.0001 + crewSpeechCost("Morgen wird es sonnig."); cost < want*0.99 || cost > want*1.01 {
		t.Errorf("hearing, thinking and speaking cost %f, booked are %f", want, cost)
	}
	speech.heard = "  "
	if _, err := ask(); !errors.Is(err, ErrCrewNothingHeard) {
		t.Error(err)
	}
	settings, _ := f.repo.Settings()
	settings.DailyUserUSD = 0
	f.must(f.repo.SaveSettings(settings))
	if _, err := ask(); !errors.Is(err, repository.ErrCrewUserBudget) {
		t.Errorf("hearing costs money as well: %v", err)
	}
}
