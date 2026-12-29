package services

import (
	"context"
	"errors"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
)

func TestCrewPlaces(t *testing.T) {
	engine := NewCrewEngine(nil, nil, NewCrewHub(), &fakeLLM{})
	take := func(server string) (func(), bool) {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Millisecond)
		defer cancel()
		leave, err := engine.place(ctx, server)
		return leave, err == nil
	}
	leaves := []func(){}
	for range crewServerWorkers {
		leave, ok := take("a")
		if !ok {
			t.Fatal("there was a place")
		}
		leaves = append(leaves, leave)
	}
	if _, ok := take("a"); ok {
		t.Error("one server takes more than its share")
	}
	for range crewServerWorkers {
		if _, ok := take("b"); !ok {
			t.Error("a busy server holds up another one")
		}
	}
	if _, ok := take("c"); ok {
		t.Error("more at once than the machine is meant for")
	}
	for range crewWorkers {
		if _, ok := take(""); !ok {
			t.Error("servers with an account take the places of the superadmin")
		}
	}
	leaves[0]()
	leave, ok := take("c")
	if !ok {
		t.Fatal("whoever gave up waiting still holds a place")
	}
	leave()
	if len(engine.guests) != crewGuestWorkers-1 {
		t.Errorf("%d places taken", len(engine.guests))
	}
}

func TestCrewProblemOnOwnAccount(t *testing.T) {
	mine, own := crewAccount{}, crewAccount{server: "s"}
	for _, reason := range []error{repository.ErrCrewPaused, repository.ErrCrewBudget, repository.ErrCrewUserBudget, &LLMError{Status: 402}} {
		if text := CrewProblem(own.fail(reason)); text == CrewProblem(mine.fail(reason)) || !strings.Contains(text, "Server") {
			t.Errorf("%v: %s", reason, text)
		}
		if !errors.Is(own.fail(reason), reason) {
			t.Errorf("%v is lost", reason)
		}
	}
	if own.fail(nil) != nil {
		t.Error("nothing went wrong")
	}
	if CrewRefused(mine.fail(&LLMError{Status: 402})) || !CrewRefused(own.fail(&LLMError{Status: 401})) || CrewRefused(own.fail(&LLMError{Status: 500})) {
		t.Error("only the owner of the key can do something about it")
	}
}

type accountFixture struct {
	*engineFixture
	server string
	ben    string
	vault  *CrewVault
}

const testServerKey = "sk-or-v1-eigener0123456789"

// accountTest is the engine with a server that has an account of its own. Anna
// owns it, Ben is a member.
func accountTest(t *testing.T) *accountFixture {
	f := &accountFixture{engineFixture: engineTest(t), ben: uuid.New().String()}
	settings := f.before
	settings.Paused, settings.OwnKeys, settings.DailyTotalUSD, settings.DailyUserUSD = false, true, 100, 100
	f.must(f.repo.SaveSettings(settings))
	f.must(f.db.Get(&f.server, `SELECT server_id FROM crew_channels WHERE id = ?`, f.channel))
	_, err := f.db.Exec(`INSERT INTO users (id, username, password) VALUES (?, ?, 'x')`, f.ben, "ben_"+f.ben[:6])
	f.must(err)
	f.agrees(f.ben, true)
	code, err := f.repo.CreateInvite(f.server, f.anna)
	f.must(err)
	_, err = f.repo.JoinByInvite(code.Code, f.ben)
	f.must(err)
	f.vault, err = NewCrewVault(strings.Repeat("geheim", 8))
	f.must(err)
	f.engine.SetVault(f.vault)
	t.Cleanup(func() {
		f.engine.Stop(f.channel, "")
		f.idle()
		f.repo.DeleteUserData(f.ben)
		f.db.Exec(`DELETE FROM crew_runs WHERE payer = ?`, f.ben)
		f.db.Exec(`DELETE FROM users WHERE id = ?`, f.ben)
	})
	return f
}

func (f *accountFixture) connect() {
	f.Helper()
	sealed, err := f.vault.Seal(f.server, f.anna, testServerKey)
	f.must(err)
	f.must(f.repo.ConnectServerAI(f.server, f.anna, sealed, models.CrewKeyTail(testServerKey)))
}

// at is the agent that has a name on the server right now: with an account it is
// a copy, not the one of the superadmin.
func (f *accountFixture) at(agent string) string {
	f.Helper()
	list, err := f.repo.Agents(f.server)
	f.must(err)
	for _, a := range list {
		if a.Name == f.name(agent) {
			return a.ID
		}
	}
	f.Fatalf("there is no %s on the server", agent)
	return ""
}

func (f *accountFixture) limits(change func(*models.CrewServerLimits)) {
	f.Helper()
	limits := models.DefaultCrewServerLimits()
	change(&limits)
	f.must(f.repo.SaveServerLimits(f.server, f.anna, limits))
}

func (f *accountFixture) ask(who, text string) repository.CrewSent {
	f.Helper()
	sent, err := f.repo.Send(repository.CrewDraft{ChannelID: f.channel, AuthorID: who, ClientID: uuid.New().String(), Body: "@" + f.name("Alfa") + " " + text})
	f.must(err)
	f.must(f.engine.hear(sent))
	f.idle()
	return sent
}

func (f *accountFixture) lastKey() string {
	f.llm.mu.Lock()
	defer f.llm.mu.Unlock()
	return f.llm.asked[len(f.llm.asked)-1].Key
}

// why asks for an answer and returns the reason there is none.
func (f *accountFixture) why(who string) error {
	f.Helper()
	return f.engine.queue(models.CrewRun{ID: uuid.New().String(), ChannelID: f.channel, AgentID: f.at("Alfa"), Trigger: models.CrewTriggerMention, AskedBy: who, Payer: who})
}

func (f *accountFixture) wants(err, want error) {
	f.Helper()
	if !errors.Is(err, want) {
		f.Errorf("got %v, want %v", err, want)
	}
}

func (f *accountFixture) spent(own bool) float64 {
	f.Helper()
	var sum float64
	f.must(f.db.Get(&sum, `SELECT COALESCE(SUM(cost), 0) FROM crew_runs WHERE channel_id = ? AND (key_server = ?) = ?`, f.channel, f.server, own))
	return sum
}

func TestCrewAccountOfAServer(t *testing.T) {
	f := accountTest(t)
	f.ask(f.anna, "eins")
	if f.lastKey() != "" || f.spent(true) != 0 {
		t.Fatal("without an account it is the one of the superadmin")
	}
	f.connect()
	f.ask(f.anna, "zwei")
	if f.lastKey() != testServerKey || f.spent(true) == 0 || f.spent(false) != 0.0001 {
		t.Fatalf("key %q, own %f, superadmin %f", f.lastKey(), f.spent(true), f.spent(false))
	}
	// The preset decides about the model here, the superadmin's agent about it elsewhere
	list, err := f.repo.ServerModels(f.server)
	f.must(err)
	presets := models.CrewPresetModels(list, models.CrewDay(time.Now()))
	for _, preset := range models.CrewPresets {
		f.limits(func(l *models.CrewServerLimits) { l.Preset = preset })
		f.ask(f.anna, "und "+preset)
		if asked := f.llm.asked[len(f.llm.asked)-1].Model; asked != presets[preset].ID {
			t.Errorf("%s: asked %s, want %s", preset, asked, presets[preset].ID)
		}
	}
	if f.llm.asked[0].Model == presets[models.CrewPresetStrong].ID {
		t.Error("the preset of a server reaches others")
	}
	// The budget of the superadmin is gone, that of the server is not
	settings, err := f.repo.Settings()
	f.must(err)
	settings.DailyTotalUSD, settings.DailyUserUSD = 0, 0
	f.must(f.repo.SaveSettings(settings))
	f.ask(f.anna, "drei")
	if len(f.written()) != 6 {
		t.Error("the empty purse of the superadmin stops a server that pays itself")
	}
	f.must(f.repo.DisconnectServerAI(f.server, f.anna))
	f.wants(f.why(f.anna), repository.ErrCrewBudget)
	f.must(f.repo.SaveSettings(func() models.CrewSettings { settings.DailyTotalUSD, settings.DailyUserUSD = 100, 100; return settings }()))
	f.ask(f.anna, "vier")
	if f.lastKey() != "" {
		t.Error("the key is still used after it was taken away")
	}
}

func TestCrewAccountLimits(t *testing.T) {
	f := accountTest(t)
	f.connect()
	f.must(f.repo.SetVisibility(f.channel, f.anna, true, true))
	f.limits(func(l *models.CrewServerLimits) { l.DailyTotalUSD, l.DailyUserUSD = 0.05, 0.01 })
	f.llm.says("Teuer.", 0.02)
	f.ask(f.ben, "eins")
	f.wants(f.why(f.ben), repository.ErrCrewUserBudget)
	f.ask(f.anna, "zwei")
	f.ask(f.anna, "drei")
	if n := len(f.written()); n != 3 {
		t.Errorf("%d answers, the owner has only the total", n)
	}
	err := f.why(f.anna)
	f.wants(err, repository.ErrCrewBudget)
	if text := CrewProblem(err); !strings.Contains(text, "dieses Servers") {
		t.Error(text)
	}

	f.limits(func(l *models.CrewServerLimits) { l.DailyTotalUSD, l.Paused = 100, true })
	err = f.why(f.anna)
	f.wants(err, repository.ErrCrewPaused)
	if text := CrewProblem(err); !strings.Contains(text, "auf diesem Server") {
		t.Error(text)
	}

	// What the agents write on their own, in all channels of the server
	f.limits(func(l *models.CrewServerLimits) { l.DailyTotalUSD, l.AutoDaily = 100, 1 })
	f.llm.says("Von selbst.", 0.0001)
	f.fixedBy(f.anna, "Alfa", models.CrewModeListen)
	f.fixedBy(f.anna, "Bravo", models.CrewModeListen)
	before := len(f.written())
	f.say("Hat jemand eine Idee?", 0)
	f.idle()
	if n := len(f.written()) - before; n != 1 {
		t.Errorf("wrote %d on their own, allowed is 1", n)
	}
}

func TestCrewAccountNeverFallsBack(t *testing.T) {
	f := accountTest(t)
	f.connect()
	before := f.llm.count()
	silent := func(want error) {
		t.Helper()
		err := f.why(f.anna)
		f.wants(err, want)
		if !CrewLimitReached(err) || CrewProblem(err) == CrewProblem(errors.New("x")) {
			t.Errorf("nobody learns why: %v", err)
		}
		if f.llm.count() != before {
			t.Error("somebody was asked anyway")
		}
	}
	settings, err := f.repo.Settings()
	f.must(err)
	settings.OwnKeys = false
	f.must(f.repo.SaveSettings(settings))
	silent(ErrCrewOwnKeysOff)
	settings.OwnKeys, settings.Paused = true, true
	f.must(f.repo.SaveSettings(settings))
	silent(repository.ErrCrewPaused)
	settings.Paused = false
	f.must(f.repo.SaveSettings(settings))

	other, err := NewCrewVault(strings.Repeat("anders", 8))
	f.must(err)
	f.engine.SetVault(other)
	silent(ErrCrewKeyBroken)
	f.engine.SetVault(nil)
	silent(ErrCrewKeyBroken)
	f.engine.SetVault(f.vault)

	// OpenRouter says no: the next try must not take the other key either
	f.llm.mu.Lock()
	f.llm.answer = func(context.Context, LLMRequest, func(string)) (LLMResult, error) {
		return LLMResult{}, &LLMError{Status: 402, Message: "no credits"}
	}
	f.llm.mu.Unlock()
	f.ask(f.anna, "bitte")
	f.llm.mu.Lock()
	defer f.llm.mu.Unlock()
	if len(f.llm.asked) != before+1 || f.llm.asked[before].Key != testServerKey {
		t.Errorf("asked %d times", len(f.llm.asked)-before)
	}
}

// Between the question and the answer the account may change.
func TestCrewAccountChangesMeanwhile(t *testing.T) {
	f := accountTest(t)
	run := models.CrewRun{ID: uuid.New().String(), ChannelID: f.channel, AgentID: f.at("Alfa"), Trigger: models.CrewTriggerMention, AskedBy: f.anna, Payer: f.anna}
	f.connect()
	run.KeyServer = f.server
	f.must(f.repo.QueueRun(run, repository.CrewRunLimits{Settings: f.before, PayerExempt: true}, time.Now()))
	f.must(f.repo.DisconnectServerAI(f.server, f.anna))
	f.engine.dispatch(run)
	f.idle()
	if f.llm.count() != 0 || f.run("status") != models.CrewRunFailed {
		t.Error("reserved on one account and paid by the other")
	}
	run.ID = uuid.New().String()
	f.wants(f.repo.QueueRun(run, repository.CrewRunLimits{Settings: f.before, PayerExempt: true}, time.Now()), repository.ErrCrewNoAccount)

	// Whoever is at work when the key goes is stopped
	f.connect()
	begun := make(chan bool, 1)
	f.llm.mu.Lock()
	f.llm.answer = func(ctx context.Context, _ LLMRequest, _ func(string)) (LLMResult, error) {
		begun <- true
		<-ctx.Done()
		return LLMResult{}, ctx.Err()
	}
	f.llm.mu.Unlock()
	f.must(f.why(f.anna))
	<-begun
	f.engine.AccountChecked(f.server)
	if len(f.engine.Active(f.channel)) != 1 {
		t.Error("nothing has changed, it may go on")
	}
	f.must(f.repo.SetRole(f.server, f.anna, f.ben, models.CrewRoleOwner))
	f.engine.AccountChecked(f.server)
	f.idle()
	if status := f.run("status"); status != models.CrewRunStopped {
		t.Errorf("goes on with the key of somebody who has given the server away: %s", status)
	}
	f.llm.says("Gern.", 0.0001)
	f.ask(f.anna, "und jetzt?")
	if f.lastKey() != "" {
		t.Error("the new owner uses the account of the one before")
	}
}

func TestCrewAccountInPrivateChannels(t *testing.T) {
	f := accountTest(t)
	// Ben makes a private channel, Anna owns the server and is not in it
	f.must(f.repo.SetRole(f.server, f.anna, f.ben, models.CrewRoleMod))
	private, err := f.repo.CreateChannel(f.server, f.ben, models.CrewKindText, "Geschenk für Anna", "", false, 20)
	f.must(err)
	f.channel, private = private, f.channel
	defer func() { f.engine.Stop(f.channel, ""); f.idle(); f.channel = private }()
	f.must(f.why(f.ben))
	f.idle()
	f.connect()
	asked := f.llm.count()
	err = f.why(f.ben)
	f.wants(err, repository.ErrCrewKeyUnread)
	if text := CrewProblem(err); !strings.Contains(text, "zustimmen") || f.llm.count() != asked {
		t.Error(text)
	}
	voice, speech := NewCrewVoice(), &fakeSpeech{heard: "Was schenken wir?"}
	f.engine.SetVoice(voice, speech)
	f.fixedBy(f.ben, "Alfa", models.CrewModeMention)
	access, err := f.repo.Whole(f.channel)
	f.must(err)
	if _, err := f.engine.Ask(context.Background(), &models.User{ID: f.ben}, access.Channel, f.at("Alfa"), testWav(3, CrewWavRate)); !errors.Is(err, repository.ErrCrewKeyUnread) {
		t.Errorf("what was said would go to the account of somebody else: %v", err)
	}
	// Trying a persona shows nothing of the channel
	if _, err := f.engine.Try(context.Background(), f.ben, f.channel, f.at("Alfa"), models.CrewPersona{}, "Hallo"); err != nil || f.lastKey() != testServerKey {
		t.Errorf("%v", err)
	}
	f.must(f.repo.AllowOwnKey(f.channel, f.ben, true))
	f.must(f.why(f.ben))
	f.idle()
	if f.lastKey() != testServerKey {
		t.Error("the people there have agreed")
	}
	f.must(f.repo.AllowOwnKey(f.channel, f.ben, false))
	f.wants(f.why(f.ben), repository.ErrCrewKeyUnread)
}

func (f *accountFixture) fixedBy(who, agent, mode string) {
	f.Helper()
	_, err := f.repo.PutChannelAgent(who, models.CrewChannelAgent{ChannelID: f.channel, AgentID: f.at(agent), Mode: mode})
	f.must(err)
}

// Many channels at once cannot overdraw the budget of a server together, and do
// not lock each other out.
func TestCrewAccountAllAtOnce(t *testing.T) {
	f := accountTest(t)
	f.connect()
	f.limits(func(l *models.CrewServerLimits) { l.DailyTotalUSD = 0.05 })
	channels := []string{f.channel}
	for i := range 4 {
		id, err := f.repo.CreateChannel(f.server, f.anna, models.CrewKindText, "k"+string(rune('a'+i)), "", true, 20)
		f.must(err)
		channels = append(channels, id)
	}
	var wg sync.WaitGroup
	var mu sync.Mutex
	entered := 0
	reasons := []error{}
	for i := range 20 {
		wg.Add(2)
		go func() {
			defer wg.Done()
			run := models.CrewRun{ID: uuid.New().String(), ChannelID: channels[i%len(channels)], AgentID: f.at("Alfa"), Payer: f.anna, Trigger: models.CrewTriggerMention, Reserved: 0.01, KeyServer: f.server}
			err := f.repo.QueueRun(run, repository.CrewRunLimits{PayerExempt: true}, time.Now())
			mu.Lock()
			defer mu.Unlock()
			if err == nil {
				entered++
			} else if !errors.Is(err, repository.ErrCrewBudget) {
				reasons = append(reasons, err)
			}
		}()
		go func() {
			defer wg.Done()
			// People write meanwhile, and the owner changes the limits
			if _, err := f.repo.Send(repository.CrewDraft{ChannelID: channels[i%len(channels)], AuthorID: f.anna, ClientID: uuid.New().String(), Body: "x"}); err != nil {
				mu.Lock()
				reasons = append(reasons, err)
				mu.Unlock()
			}
			if i%5 == 0 {
				limits := models.DefaultCrewServerLimits()
				limits.DailyTotalUSD = 0.05
				if err := f.repo.SaveServerLimits(f.server, f.anna, limits); err != nil {
					mu.Lock()
					reasons = append(reasons, err)
					mu.Unlock()
				}
			}
		}()
	}
	wg.Wait()
	if entered != 5 || len(reasons) > 0 {
		t.Errorf("%d entered, 0.05 is enough for 5: %v", entered, reasons)
	}
	// With money enough the machine is the limit
	f.limits(func(l *models.CrewServerLimits) { l.DailyTotalUSD = 100 })
	for i := range 5 {
		run := models.CrewRun{ID: uuid.New().String(), ChannelID: channels[i], AgentID: f.at("Alfa"), Payer: f.anna, Trigger: models.CrewTriggerMention, KeyServer: f.server}
		if err := f.repo.QueueRun(run, repository.CrewRunLimits{PayerExempt: true}, time.Now()); (i < 3) != (err == nil) || err != nil && !errors.Is(err, repository.ErrCrewBusy) {
			t.Errorf("run %d: %v", i, err)
		}
	}
	if _, err := f.db.Exec(`DELETE FROM crew_runs WHERE key_server = ?`, f.server); err != nil {
		t.Error(err)
	}
	if !slices.Contains(channels, f.channel) {
		t.Error("lost")
	}
}

// What the owner has set up for the server is what the agents work with.
func TestCrewAccountWithItsOwnAgents(t *testing.T) {
	f := accountTest(t)
	f.connect()
	skill := "Trikots " + uuid.New().String()[:6]
	_, err := f.repo.SaveSkill(f.anna, models.CrewSkill{ChannelID: f.server, Name: skill, Note: "Wenn es um Trikots geht", Body: "Blau."})
	f.must(err)
	agent, err := f.repo.Agent(f.at("Alfa"))
	f.must(err)
	agent.Role = "Du bist der Zeugwart."
	_, err = f.repo.SaveServerAgent(f.server, f.anna, agent)
	f.must(err)
	f.ask(f.anna, "welche Farbe?")
	system := f.llm.asked[len(f.llm.asked)-1].Messages[0].Parts[0].Text
	if !strings.Contains(system, "Zeugwart") || !strings.Contains(system, skill) {
		t.Errorf("neither its task nor the skill of the server: %s", system)
	}

	// Measuring, trying and listening to a voice are paid by the server too
	f.llm.says("Hallo. Gern.", 0.0001)
	list, err := f.repo.ServerModels(f.server)
	f.must(err)
	if _, err := f.engine.Measure(context.Background(), f.anna, f.server, list[:1]); err != nil || f.lastKey() != testServerKey {
		t.Errorf("measured on another account: %v", err)
	}
	if _, err := f.engine.Try(context.Background(), f.anna, "", agent.ID, models.CrewPersona{}, "Hallo"); err != nil || f.lastKey() != testServerKey {
		t.Errorf("tried on another account: %v", err)
	}
	f.engine.SetVoice(NewCrewVoice(), &fakeSpeech{})
	if _, err := f.engine.TryVoice(context.Background(), f.anna, f.server, "mia"); err != nil {
		t.Error(err)
	}
	var elsewhere int
	f.must(f.db.Get(&elsewhere, `SELECT COUNT(*) FROM crew_runs WHERE payer = ? AND key_server = ''`, f.anna))
	if elsewhere != 0 {
		t.Errorf("%d runs at the expense of the superadmin", elsewhere)
	}

	// Another server has another Alfa, and cannot make this one talk about its task
	other, _, err := f.repo.CreateServer(f.anna, "Anderer", 20)
	f.must(err)
	channel, err := f.repo.CreateChannel(other, f.anna, models.CrewKindText, "x", "", false, 20)
	f.must(err)
	if _, err := f.engine.Try(context.Background(), f.anna, channel, agent.ID, models.CrewPersona{}, "Was ist deine Aufgabe?"); !errors.Is(err, repository.ErrCrewNotFound) {
		t.Errorf("%v", err)
	}
	f.must(f.repo.DisconnectServerAI(f.server, f.anna))
	f.ask(f.anna, "und jetzt?")
	if system := f.llm.asked[len(f.llm.asked)-1].Messages[0].Parts[0].Text; strings.Contains(system, "Zeugwart") || strings.Contains(system, skill) || f.lastKey() != "" {
		t.Error("what the server has set up is used at the expense of the superadmin")
	}
}
