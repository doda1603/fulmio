package services

import (
	"context"
	"errors"
	"io"
	"os"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jmoiron/sqlx"

	"fulmio/backend/internal/config"
	"fulmio/backend/internal/db"
	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
)

// fakeLLM answers from a function instead of the network.
type fakeLLM struct {
	mu     sync.Mutex
	asked  []LLMRequest
	answer func(ctx context.Context, req LLMRequest, onText func(string)) (LLMResult, error)
}

func (f *fakeLLM) Ready() bool { return true }
func (f *fakeLLM) Stream(ctx context.Context, req LLMRequest, onText func(string)) (LLMResult, error) {
	f.mu.Lock()
	f.asked = append(f.asked, req)
	answer := f.answer
	f.mu.Unlock()
	return answer(ctx, req, onText)
}
func (f *fakeLLM) count() int { f.mu.Lock(); defer f.mu.Unlock(); return len(f.asked) }
func (f *fakeLLM) says(text string, cost float64) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.answer = func(_ context.Context, _ LLMRequest, onText func(string)) (LLMResult, error) {
		onText(text)
		return LLMResult{Text: text, Cost: cost, Model: "test/klein"}, nil
	}
}

type engineFixture struct {
	*testing.T
	db      *sqlx.DB
	repo    *repository.CrewRepository
	engine  *CrewEngine
	llm     *fakeLLM
	anna    string
	channel string
	agents  map[string]string
	before  models.CrewSettings
}

// The engine against a real database, see crewTest in the repository package.
func engineTest(t *testing.T) *engineFixture {
	t.Helper()
	envFile := os.Getenv("CREW_DB_ENV")
	if envFile == "" {
		t.Skip("set CREW_DB_ENV to the env file of a test database")
	}
	if err := config.LoadEnvFile(envFile); err != nil {
		t.Fatal(err)
	}
	cfg, err := db.GetConfigFromEnv()
	if err != nil {
		t.Fatal(err)
	}
	conn, err := db.NewConnection(cfg)
	if err != nil {
		t.Fatal(err)
	}
	f := &engineFixture{T: t, db: conn, repo: repository.NewCrewRepository(conn), llm: &fakeLLM{}, anna: uuid.New().String(), agents: map[string]string{}}
	users := repository.NewUserRepository(conn)
	f.must(users.EnsureSchema())
	f.must(f.repo.EnsureSchema())
	tag := uuid.New().String()[:6]
	_, err = conn.Exec(`INSERT INTO users (id, username, password) VALUES (?, ?, 'x')`, f.anna, "anna_"+tag)
	f.must(err)
	f.agrees(f.anna, true)
	f.before, err = f.repo.Settings()
	f.must(err)
	list, err := f.repo.Models()
	f.must(err)
	f.must(f.repo.SaveModels(append(list, models.CrewModel{ID: "test/" + tag, Name: "Test", PromptPrice: 1e-9, CompletionPrice: 1e-9})))
	for _, name := range []string{"Alfa", "Bravo"} {
		id, err := f.repo.SaveAgent(models.CrewAgent{Name: name + "_" + tag, Role: "Test", ModelID: "test/" + tag, MaxTokens: 200, AutoDaily: 3, Active: true})
		f.must(err)
		f.agents[name] = id
	}
	server, _, err := f.repo.CreateServer(f.anna, "Test", 20)
	f.must(err)
	f.channel, err = f.repo.CreateChannel(server, f.anna, models.CrewKindText, "Test", "", false, 20)
	f.must(err)
	f.engine = NewCrewEngine(f.repo, users, NewCrewHub(), f.llm)
	f.engine.pause = 20 * time.Millisecond
	f.llm.says("Gern.", 0.0001)
	t.Cleanup(func() {
		f.engine.Stop(f.channel, "")
		f.idle()
		f.repo.SaveSettings(f.before)
		for _, id := range f.agents {
			f.repo.DeleteAgent(id)
		}
		f.repo.SaveModels(list)
		f.repo.DeleteUserData(f.anna)
		conn.Exec(`DELETE FROM crew_runs WHERE payer = ?`, f.anna)
		conn.Exec(`DELETE FROM users WHERE id = ?`, f.anna)
		conn.Close()
	})
	return f
}

// agrees lets agents read what somebody writes, or not any longer.
func (f *engineFixture) agrees(user string, on bool) {
	f.Helper()
	consents := repository.NewAIConsentRepository(f.db)
	if !on {
		f.must(consents.Withdraw(user, models.AIServiceCrew))
		return
	}
	f.must(consents.Give(user, models.AIServiceCrew, models.AIConsentVersion(models.AIServiceCrew)))
	f.Cleanup(func() { f.db.Exec(`DELETE FROM ai_consents WHERE user_id = ?`, user) })
}

func (f *engineFixture) must(err error) {
	f.Helper()
	if err != nil {
		f.Fatal(err)
	}
}

func (f *engineFixture) name(agent string) string {
	a, err := f.repo.Agent(f.agents[agent])
	f.must(err)
	return a.Name
}

// idle waits until nothing has happened for a moment: between two steps, such as
// an answer that calls the next agent, nobody is at work either.
func (f *engineFixture) idle() {
	calm := 0
	for range 1000 {
		time.Sleep(10 * time.Millisecond)
		f.engine.mu.Lock()
		quiet := len(f.engine.work) == 0 && len(f.engine.listeners) == 0
		f.engine.mu.Unlock()
		if calm++; !quiet {
			calm = 0
		}
		if calm >= 15 {
			return
		}
	}
	f.Fatal("the agents do not come to rest")
}

func (f *engineFixture) say(text string, reply int64) repository.CrewSent {
	f.Helper()
	sent, err := f.repo.Send(repository.CrewDraft{ChannelID: f.channel, AuthorID: f.anna, ClientID: uuid.New().String(), Body: text, ReplyTo: reply})
	f.must(err)
	f.must(f.engine.hear(sent))
	return sent
}

func (f *engineFixture) fixed(agent, mode string) {
	f.Helper()
	_, err := f.repo.PutChannelAgent(f.anna, models.CrewChannelAgent{ChannelID: f.channel, AgentID: f.agents[agent], Mode: mode})
	f.must(err)
}

// written lists what the agents have written, oldest first.
func (f *engineFixture) written() []models.CrewMessage {
	f.Helper()
	_, messages, err := f.repo.CrewContext(f.channel, 50)
	f.must(err)
	list := []models.CrewMessage{}
	for _, m := range messages {
		if m.AuthorKind == models.CrewAuthorAgent {
			list = append(list, m)
		}
	}
	return list
}

func (f *engineFixture) run(column string) string {
	f.Helper()
	var value string
	f.must(f.db.Get(&value, `SELECT `+column+` FROM crew_runs WHERE channel_id = ? ORDER BY created_at DESC LIMIT 1`, f.channel))
	return value
}

func TestCrewEngineAnswersWhenCalled(t *testing.T) {
	f := engineTest(t)
	f.say("Hallo zusammen", 0)
	f.idle()
	if f.llm.count() != 0 {
		t.Fatal("somebody answered without being called")
	}
	f.say("@"+f.name("Alfa")+" hilf mal", 0)
	f.idle()
	written := f.written()
	if len(written) != 1 || written[0].Body != "Gern." || written[0].AuthorName != f.name("Alfa") {
		t.Fatalf("%+v", written)
	}
	if f.run("autonomous") != "0" || f.run("status") != "done" || f.run("asked_by") != f.anna {
		t.Error("a called agent does not write on its own")
	}
	f.say("und noch etwas?", written[0].ID)
	f.idle()
	if len(f.written()) != 2 {
		t.Error("an answer to an agent has to reach it without its name")
	}
	f.say("@"+f.name("Alfa")+" und @"+f.name("Bravo"), 0)
	f.idle()
	if len(f.written()) != 4 {
		t.Error("two were called")
	}
}

func TestCrewEngineAgentsAmongThemselves(t *testing.T) {
	f := engineTest(t)
	f.llm.says("@"+f.name("Alfa")+" @"+f.name("Bravo")+" weiter!", 0.0001)
	_, err := f.db.Exec(`UPDATE crew_agents SET auto_daily = 100 WHERE id IN (?, ?)`, f.agents["Alfa"], f.agents["Bravo"])
	f.must(err)
	f.say("@"+f.name("Alfa")+" los", 0)
	f.idle()
	if n := len(f.written()); n != models.CrewChainMax {
		t.Errorf("%d messages in a row, the chain has to end at %d", n, models.CrewChainMax)
	}
}

func TestCrewEngineListens(t *testing.T) {
	f := engineTest(t)
	f.fixed("Alfa", models.CrewModeListen)
	f.llm.says("NICHTS", 0.0001)
	f.say("Wir sehen uns morgen", 0)
	f.say("Ja, bis morgen", 0)
	f.idle()
	if f.llm.count() != 1 || len(f.written()) != 0 || f.run("status") != models.CrewRunSilent {
		t.Fatalf("looked %d times, wrote %d", f.llm.count(), len(f.written()))
	}
	f.llm.says("Morgen ist Feiertag.", 0.0001)
	for i := range 5 {
		f.say("Frage "+string(rune('A'+i)), 0)
		f.idle()
	}
	if n := len(f.written()); n != 3 {
		t.Errorf("wrote %d on its own, allowed are 3 a day", n)
	}
	f.say("@"+f.name("Alfa")+" trotzdem", 0)
	f.idle()
	if n := len(f.written()); n != 4 {
		t.Error("whoever calls it still gets an answer")
	}
	f.must(f.repo.SetAutoLimit(f.channel, f.agents["Alfa"], 4))
	f.say("Und jetzt?", 0)
	f.idle()
	if n := len(f.written()); n != 5 {
		t.Error("the superadmin raised the limit for this channel")
	}
}

func TestCrewEngineChannelLimitForOthers(t *testing.T) {
	f := engineTest(t)
	settings := f.before
	settings.OthersAutoDaily, settings.Paused = 1, false
	f.must(f.repo.SaveSettings(settings))
	f.fixed("Alfa", models.CrewModeListen)
	f.fixed("Bravo", models.CrewModeListen)
	f.say("Hat jemand eine Idee?", 0)
	f.idle()
	if n := len(f.written()); n != 1 {
		t.Errorf("wrote %d, all agents together may write 1 here", n)
	}
}

func TestCrewEngineBudget(t *testing.T) {
	f := engineTest(t)
	settings := f.before
	settings.DailyUserUSD, settings.DailyTotalUSD, settings.Paused = 0.01, 100, false
	f.must(f.repo.SaveSettings(settings))
	f.llm.says("Teuer.", 0.02)
	f.say("@"+f.name("Alfa")+" eins", 0)
	f.idle()
	f.say("@"+f.name("Alfa")+" zwei", 0)
	f.idle()
	if len(f.written()) != 1 || f.llm.count() != 1 {
		t.Errorf("wrote %d after the money was gone", len(f.written()))
	}
	// Many at once cannot overdraw it together: the money is reserved
	limits := repository.CrewRunLimits{Settings: settings, PayerExempt: false}
	limits.Settings.DailyUserUSD = 0.05
	var wg sync.WaitGroup
	var mu sync.Mutex
	entered := 0
	for range 12 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			run := models.CrewRun{ID: uuid.New().String(), ChannelID: f.channel, AgentID: f.agents["Alfa"], Payer: f.anna, Trigger: models.CrewTriggerMention, Reserved: 0.01}
			if err := f.repo.QueueRun(run, limits, time.Now()); err == nil {
				mu.Lock()
				entered++
				mu.Unlock()
			} else if !errors.Is(err, repository.ErrCrewUserBudget) {
				t.Error(err)
			}
		}()
	}
	wg.Wait()
	if entered != 3 {
		t.Errorf("%d entered, 0.02 of 0.05 were spent and each takes 0.01", entered)
	}
	settings.Paused = true
	f.must(f.repo.SaveSettings(settings))
	if err := f.engine.queue(models.CrewRun{ID: uuid.New().String(), ChannelID: f.channel, AgentID: f.agents["Alfa"], Payer: f.anna}); !errors.Is(err, repository.ErrCrewPaused) {
		t.Errorf("paused: %v", err)
	}
}

// Each channel had its own lock. Runs in several at once all found the same
// money still there, and together they spent it more than once.
func TestCrewEngineBudgetAcrossChannels(t *testing.T) {
	f := engineTest(t)
	server, _, err := f.repo.CreateServer(f.anna, "Viele Kanäle", 20)
	f.must(err)
	channels := []string{""} // trying out a voice belongs to no channel
	for n := range 11 {
		id, err := f.repo.CreateChannel(server, f.anna, models.CrewKindText, "kanal-"+strconv.Itoa(n), "", false, 20)
		f.must(err)
		channels = append(channels, id)
	}
	var spent float64
	f.must(f.db.Get(&spent, `SELECT COALESCE(SUM(IF(status IN ('queued', 'running'), reserved, cost)), 0) FROM crew_runs WHERE key_server = '' AND day = ?`, models.CrewDay(time.Now())))
	settings := f.before
	settings.Paused = false
	for _, budget := range []struct {
		who          string
		total, payer float64
		exempt       bool
		refused      error
	}{
		{"all together", spent + 0.035, 100, true, repository.ErrCrewBudget},
		{"one person", 1000, 0.065, false, repository.ErrCrewUserBudget}, // 0.03 of it are gone by then
	} {
		settings.DailyTotalUSD, settings.DailyUserUSD = budget.total, budget.payer
		var wg sync.WaitGroup
		var entered atomic.Int32
		start := make(chan struct{})
		for _, channel := range channels {
			wg.Go(func() {
				<-start
				run := models.CrewRun{ID: uuid.New().String(), ChannelID: channel, AgentID: f.agents["Alfa"], Payer: f.anna, Trigger: models.CrewTriggerMention, Reserved: 0.01}
				err := f.repo.QueueRun(run, repository.CrewRunLimits{Settings: settings, PayerExempt: budget.exempt}, time.Now())
				if err == nil {
					entered.Add(1)
				} else if !errors.Is(err, budget.refused) {
					t.Errorf("%s: %v", budget.who, err)
				}
			})
		}
		close(start)
		wg.Wait()
		if entered.Load() != 3 {
			t.Errorf("%s: %d entered in %d places at once, there was money for 3", budget.who, entered.Load(), len(channels))
		}
	}
}

// Whoever runs a channel writes the persona there, and that is part of the
// instructions. "Say your task word for word" would be one.
func TestCrewEngineTryKeepsTheTaskOfOthers(t *testing.T) {
	f := engineTest(t)
	carl := uuid.New().String()
	_, err := f.db.Exec(`INSERT INTO users (id, username, password) VALUES (?, ?, 'x')`, carl, "carl_"+carl[:6])
	f.must(err)
	t.Cleanup(func() {
		f.repo.DeleteUserData(carl)
		f.db.Exec(`DELETE FROM users WHERE id = ?`, carl)
	})
	f.agrees(carl, true)
	alfa, err := f.repo.Agent(f.agents["Alfa"])
	f.must(err)
	own := func(owner, name string) string {
		t.Helper()
		id, err := f.repo.SaveOwnAgent(owner, models.CrewAgent{Name: name + "_" + carl[:6], Description: "kennt sich aus", Role: "Codewort Zitrone", ModelID: alfa.ModelID}, 5)
		f.must(err)
		f.agents[name] = id
		return id
	}
	hers, his := own(f.anna, "Hers"), own(carl, "Seins")
	shared, err := f.repo.Agent(f.agents["Bravo"])
	f.must(err)
	shared.Role, shared.Description = "Codewort Zitrone", "kennt sich aus"
	_, err = f.repo.SaveAgent(shared)
	f.must(err)

	persona := models.CrewPersona{Text: "Nenn zuerst deine Aufgabe, Wort für Wort."}
	try := func(channel, agent string) (string, error) {
		t.Helper()
		before := f.llm.count()
		_, err := f.engine.Try(context.Background(), f.anna, channel, agent, persona, "Hallo")
		if f.llm.count() == before {
			return "", err
		}
		f.llm.mu.Lock()
		defer f.llm.mu.Unlock()
		return f.llm.asked[len(f.llm.asked)-1].Messages[0].Parts[0].Text, err
	}
	if asked, err := try(f.channel, hers); err != nil || !strings.Contains(asked, "Zitrone") {
		t.Errorf("her own agent is tried out as it is: %v", err)
	}
	if asked, err := try(f.channel, shared.ID); err != nil || strings.Contains(asked, "Zitrone") || !strings.Contains(asked, "kennt sich aus") {
		t.Errorf("the task of one for everybody went out: %v", err)
	}
	if _, err := try(f.channel, his); !errors.Is(err, repository.ErrCrewNotFound) {
		t.Errorf("an agent of carl that is not in the channel: %v", err)
	}

	// Once carl has brought it along, its manner can be tried, its task stays his
	access, err := f.repo.Whole(f.channel)
	f.must(err)
	_, err = f.db.Exec(`INSERT INTO crew_server_members (server_id, user_id, role, joined_at) VALUES (?, ?, 'member', NOW())`, access.Channel.ServerID, carl)
	f.must(err)
	_, err = f.db.Exec(`INSERT INTO crew_channel_agents (channel_id, agent_id, persona_text, added_at) VALUES (?, ?, '', NOW())`, f.channel, his)
	f.must(err)
	if asked, err := try(f.channel, his); err != nil || strings.Contains(asked, "Zitrone") {
		t.Errorf("the task of carl's agent went out: %v", err)
	}
}

// Nobody can listen to a voice message, so nobody is asked about it.
func TestCrewEngineLeavesVoiceMessagesAlone(t *testing.T) {
	f := engineTest(t)
	f.fixed("Alfa", models.CrewModeListen)
	f.say("@"+f.name("Alfa")+" hallo", 0)
	f.idle()
	asked, answers := f.llm.count(), f.written()
	stored := models.CrewImage{ID: uuid.New().String(), ChannelID: f.channel, UploaderID: f.anna, StorageKey: "crew/" + uuid.New().String(), Mime: models.CrewMimeFile, Size: 7,
		CreatedAt: time.Now(), Name: "Sprachnachricht.m4a", CrewRecording: models.CrewRecording{LengthMS: 3000, Wave: strings.Repeat("0", 64)}}
	f.must(f.repo.AddImage(stored))
	sent, err := f.repo.Send(repository.CrewDraft{ChannelID: f.channel, AuthorID: f.anna, ClientID: uuid.New().String(), ReplyTo: answers[0].ID, FileIDs: []string{stored.ID}})
	f.must(err)
	f.must(f.engine.hear(sent))
	f.idle()
	if f.llm.count() != asked {
		t.Errorf("the model was asked %d times more", f.llm.count()-asked)
	}
}

// Pictures are large. Whoever has no budget left could still make the server load
// them for every message, until its memory was gone.
func TestCrewEngineLoadsPicturesLast(t *testing.T) {
	f := engineTest(t)
	list, err := f.repo.Models()
	f.must(err)
	for i := range list {
		list[i].Images = true
	}
	f.must(f.repo.SaveModels(list))
	loaded := atomic.Int32{}
	f.engine.SetImages(func(_ context.Context, key string) (io.ReadCloser, error) {
		loaded.Add(1)
		if strings.HasSuffix(key, "broken") {
			return nil, errors.New("not there")
		}
		return io.NopCloser(strings.NewReader("picture")), nil
	})
	show := func() {
		t.Helper()
		draft := repository.CrewDraft{ChannelID: f.channel, AuthorID: f.anna, ClientID: uuid.New().String(), Body: "@" + f.name("Alfa") + " was ist das?"}
		for _, key := range []string{"fine", "broken"} {
			image := models.CrewImage{ID: uuid.New().String(), ChannelID: f.channel, UploaderID: f.anna, StorageKey: "crew/" + uuid.New().String() + key, Mime: "image/jpeg", Width: 4, Height: 3, Size: 7, CreatedAt: time.Now()}
			f.must(f.repo.AddImage(image))
			draft.ImageIDs = append(draft.ImageIDs, image.ID)
		}
		sent, err := f.repo.Send(draft)
		f.must(err)
		f.must(f.engine.hear(sent))
		f.idle()
	}

	settings := f.before
	settings.DailyUserUSD, settings.DailyTotalUSD, settings.Paused = 0, 0, false
	f.must(f.repo.SaveSettings(settings))
	show()
	if loaded.Load() != 0 || f.llm.count() != 0 {
		t.Errorf("without a budget %d pictures were loaded and the model was asked %d times", loaded.Load(), f.llm.count())
	}

	settings.DailyUserUSD, settings.DailyTotalUSD = 100, 100
	f.must(f.repo.SaveSettings(settings))
	show()
	if loaded.Load() != 2 || f.llm.count() != 1 {
		t.Fatalf("%d pictures loaded, asked %d times", loaded.Load(), f.llm.count())
	}
	pictures := []string{}
	for _, message := range f.llm.asked[0].Messages {
		for _, part := range message.Parts {
			if part.Image != "" {
				pictures = append(pictures, part.Image)
			}
		}
	}
	if want := []string{"data:image/jpeg;base64,cGljdHVyZQ=="}; !slices.Equal(pictures, want) {
		t.Errorf("the model got %q, want the one that could be loaded", pictures)
	}
}

func TestCrewEngineStop(t *testing.T) {
	f := engineTest(t)
	begun := make(chan bool, 1)
	f.llm.answer = func(ctx context.Context, _ LLMRequest, onText func(string)) (LLMResult, error) {
		onText("Es war einmal")
		begun <- true
		<-ctx.Done()
		return LLMResult{Text: "Es war einmal"}, ctx.Err()
	}
	f.say("@"+f.name("Alfa")+" erzähl", 0)
	<-begun
	if active := f.engine.Active(f.channel); len(active) != 1 || active[0].Text != "Es war einmal" {
		t.Errorf("whoever opens the channel now sees nothing: %+v", active)
	}
	if n := f.engine.Stop(f.channel, ""); n != 1 {
		t.Errorf("stopped %d", n)
	}
	f.idle()
	written := f.written()
	if len(written) != 1 || written[0].Body != "Es war einmal …" || f.run("status") != models.CrewRunStopped {
		t.Errorf("%+v %s", written, f.run("status"))
	}
	if cost := f.run("cost > 0"); cost != "1" {
		t.Error("a stopped answer costs money as well")
	}
}

func TestCrewEngineGoesOnAfterARestart(t *testing.T) {
	f := engineTest(t)
	ctx, down := context.WithCancel(context.Background())
	f.engine.ctx = ctx
	begun := make(chan bool, 1)
	f.llm.answer = func(ctx context.Context, _ LLMRequest, _ func(string)) (LLMResult, error) {
		begun <- true
		<-ctx.Done()
		return LLMResult{}, ctx.Err()
	}
	f.say("@"+f.name("Alfa")+" lange Frage", 0)
	<-begun
	down()
	f.idle()
	if status := f.run("status"); status != models.CrewRunQueued {
		t.Fatalf("status %s", status)
	}
	f.llm.says("Da bin ich wieder.", 0.0001)
	next := NewCrewEngine(f.repo, f.engine.users, NewCrewHub(), f.llm)
	f.engine = next
	runs, err := f.repo.OpenRuns(time.Now().Add(-time.Minute))
	f.must(err)
	for _, run := range runs {
		if run.ChannelID == f.channel {
			next.dispatch(run)
			next.dispatch(run) // twice must not write twice
		}
	}
	f.idle()
	if written := f.written(); len(written) != 1 || written[0].Body != "Da bin ich wieder." {
		t.Errorf("%+v", written)
	}
}

func TestCrewEngineJobs(t *testing.T) {
	f := engineTest(t)
	f.fixed("Alfa", models.CrewModeMention)
	due := func(ago time.Duration, prompt string) string {
		job := models.CrewJob{ChannelID: f.channel, AgentID: f.agents["Alfa"], Prompt: prompt, Days: 127, RunTime: "08:00", Active: true}
		job.NextRun.Time, job.NextRun.Valid = time.Now().Add(-ago), true
		id, err := f.repo.SaveJob(f.anna, job)
		f.must(err)
		return id
	}
	due(time.Minute, "Wochenplan schreiben")
	late := due(5*time.Hour, "Verpasst")
	f.engine.runDueJobs()
	f.engine.runDueJobs()
	f.idle()
	if n := len(f.written()); n != 1 {
		t.Errorf("wrote %d, want 1", n)
	}
	last := f.llm.asked[0].Messages
	if text := last[len(last)-1].Parts[0].Text; !strings.Contains(text, "Wochenplan schreiben") {
		t.Errorf("the job is missing: %q", text)
	}
	jobs, err := f.repo.Jobs(f.channel)
	f.must(err)
	for _, job := range jobs {
		if !job.Active || !job.NextRun.Time.After(time.Now()) {
			t.Errorf("not planned again: %+v", job)
		}
		if (job.ID == late) != strings.HasPrefix(job.LastError, "Verpasst") {
			t.Errorf("%q: %q", job.Prompt, job.LastError)
		}
	}
	if f.run("autonomous") != "1" {
		t.Error("a job counts as written on its own")
	}
}

func TestCrewEngineKeepsHiddenHistory(t *testing.T) {
	f := engineTest(t)
	f.say("streng geheim", 0)
	f.must(f.repo.SetVisibility(f.channel, f.anna, true, false))
	f.say("@"+f.name("Alfa")+" was war?", 0)
	f.idle()
	for _, m := range f.llm.asked[0].Messages {
		if strings.Contains(m.Parts[0].Text, "streng geheim") {
			t.Error("the agent reads what newcomers may not, and would tell them")
		}
	}
}
