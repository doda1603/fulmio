package services

import (
	"cmp"
	"context"
	"encoding/base64"
	"errors"
	"io"
	"log"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"fulmio/backend/internal/i18n"
	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
	"fulmio/backend/internal/safe"
)

const (
	crewWorkers    = 4 // agents at work at the same time
	crewRunTimeout = 4 * time.Minute
	// A listening agent waits for a pause in the conversation.
	crewListenPause = 7 * time.Second
	// Pieces of an answer go out in bundles, not word by word.
	crewFlushEvery = 120 * time.Millisecond
	crewJobTick    = 10 * time.Second
	// A job that is later than this is left out: the server was asleep.
	crewJobLate = 3 * time.Hour
	// After a restart only recent questions are still answered.
	crewResume    = 15 * time.Minute
	crewMaxImages = 3
	crewImageMax  = 4 << 20
)

type crewLLM interface {
	Ready() bool
	Stream(ctx context.Context, req LLMRequest, onText func(string)) (LLMResult, error)
}

type crewVoiceModels interface {
	Transcribe(ctx context.Context, via LLMVia, wav []byte) (text string, cost float64, err error)
	Speak(ctx context.Context, via LLMVia, text, voice string) ([]byte, error)
}

// CrewEngine lets the agents of Crew work: it decides who answers, holds the
// limits and hands the answers on while they are written.
type CrewEngine struct {
	repo    *repository.CrewRepository
	users   *repository.UserRepository
	hub     *CrewHub
	llm     crewLLM
	publish func(repository.CrewSent)
	noted   func(channelID string)
	image   func(ctx context.Context, key string) (io.ReadCloser, error)

	// In voice channels, see crew_speech.go
	voice  *CrewVoice
	speech crewVoiceModels
	clips  crewClips

	// Accounts of servers, see crew_account.go
	vault  *CrewVault
	guests chan struct{}

	ctx   context.Context
	slots chan struct{}

	mu          sync.Mutex
	work        map[string]*crewWork
	listeners   map[string]*time.Timer // channel → pause of the conversation
	serverSlots map[string]chan struct{}
	pause       time.Duration
}

// crewWork is an agent at work.
type crewWork struct {
	run     models.CrewRun
	label   string
	avatar  string
	cancel  context.CancelFunc
	stopped bool
	members []string
	text    string
	state   string
}

func NewCrewEngine(repo *repository.CrewRepository, users *repository.UserRepository, hub *CrewHub, llm crewLLM) *CrewEngine {
	return &CrewEngine{repo: repo, users: users, hub: hub, llm: llm, ctx: context.Background(), slots: make(chan struct{}, crewWorkers),
		guests: make(chan struct{}, crewGuestWorkers), serverSlots: map[string]chan struct{}{},
		work: map[string]*crewWork{}, listeners: map[string]*time.Timer{}, pause: crewListenPause, publish: func(repository.CrewSent) {}, noted: func(string) {}}
}

// OnAnswer names who tells the channel about a finished message.
func (e *CrewEngine) OnAnswer(publish func(repository.CrewSent)) { e.publish = publish }

// OnNoted names who tells the channel that its memory or skills have changed.
func (e *CrewEngine) OnNoted(noted func(channelID string)) { e.noted = noted }

// SetImages lets agents see pictures.
func (e *CrewEngine) SetImages(open func(ctx context.Context, key string) (io.ReadCloser, error)) {
	e.image = open
}

// SetVoice lets agents hear and speak.
func (e *CrewEngine) SetVoice(voice *CrewVoice, speech crewVoiceModels) {
	e.voice, e.speech = voice, speech
}

// Start goes on with what a restart interrupted and begins to watch the jobs.
func (e *CrewEngine) Start(ctx context.Context) {
	e.ctx = ctx
	safe.Go("crew resume", func() {
		runs, err := e.repo.OpenRuns(time.Now().Add(-crewResume))
		if err != nil {
			log.Printf("crew: %v", err)
			return
		}
		for _, run := range runs {
			e.dispatch(run)
		}
	})
	safe.Go("crew jobs", func() {
		ticker := time.NewTicker(crewJobTick)
		defer ticker.Stop()
		for {
			safe.Func("crew jobs", e.runDueJobs)
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
			}
		}
	})
}

// CrewProblem says why an agent does not answer, for the people in the channel. In German, it is
// translated for whoever reads it (i18n.Say, i18n.All).
func CrewProblem(err error) string {
	var llm *LLMError
	var own *crewOwnError
	if errors.As(err, &own) {
		// The same reasons, but somebody else can do something about it
		switch {
		case errors.Is(err, repository.ErrCrewPaused):
			return i18n.Mark("Die Agenten auf diesem Server machen gerade Pause.")
		case errors.Is(err, repository.ErrCrewBudget):
			return i18n.Mark("Das Tagesbudget dieses Servers für Agenten ist aufgebraucht. Morgen geht es weiter.")
		case errors.Is(err, repository.ErrCrewUserBudget):
			return i18n.Mark("Dein Tagesbudget für Agenten auf diesem Server ist aufgebraucht. Morgen geht es weiter.")
		case CrewRefused(err):
			return i18n.Mark("Das OpenRouter-Konto dieses Servers lehnt die Anfrage ab. Der Besitzer muss Guthaben, Limit und Schlüssel prüfen.")
		}
	}
	switch {
	case errors.Is(err, ErrCrewOwnKeysOff):
		return i18n.Mark("Eigene OpenRouter-Konten von Servern sind gerade abgeschaltet. Der Besitzer kann die KI des Betreibers einstellen.")
	case errors.Is(err, ErrCrewKeyBroken):
		return i18n.Mark("Der Schlüssel dieses Servers für OpenRouter lässt sich nicht mehr lesen. Der Besitzer muss ihn neu hinterlegen.")
	case errors.Is(err, ErrCrewAccountMoved), errors.Is(err, repository.ErrCrewNoAccount):
		return i18n.Mark("Die KI dieses Servers wurde gerade umgestellt. Bitte noch einmal fragen.")
	case errors.Is(err, repository.ErrCrewKeyUnread):
		return i18n.Mark("Agenten laufen hier über das OpenRouter-Konto des Serverbesitzers, der könnte dort mitlesen. Wer diesen Kanal verwaltet, muss dem erst zustimmen, das geht in den Kanaldetails.")
	case errors.Is(err, repository.ErrCrewPaused):
		return i18n.Mark("Alle Agenten machen gerade Pause.")
	case errors.Is(err, repository.ErrCrewBudget):
		return i18n.Mark("Das Tagesbudget für alle Agenten ist aufgebraucht. Morgen geht es weiter.")
	case errors.Is(err, repository.ErrCrewUserBudget):
		return i18n.Mark("Dein Tagesbudget für Agenten ist aufgebraucht. Morgen geht es weiter.")
	case errors.Is(err, repository.ErrCrewAutoLimit):
		return i18n.Mark("Der Agent hat sein Limit für selbstständige Nachrichten heute erreicht.")
	case errors.Is(err, repository.ErrCrewChannelLimit):
		return i18n.Mark("Die Agenten haben das Tageslimit für selbstständige Nachrichten in diesem Kanal erreicht.")
	case errors.Is(err, repository.ErrCrewBusy):
		return i18n.Mark("Hier sind gerade schon mehrere Agenten am Werk. Bitte kurz warten.")
	case errors.Is(err, ErrCrewNoConsent):
		return i18n.Mark("Agenten antworten dir erst, wenn du zustimmst, dass sie deine Nachrichten lesen. Das geht im Menü unter „KI und deine Daten“.")
	case errors.Is(err, ErrCrewNothingHeard):
		return i18n.Mark("Das war nicht zu verstehen. Bitte noch einmal.")
	case errors.Is(err, ErrLLMNoKey):
		return i18n.Mark("Auf dem Server fehlt der Schlüssel für OpenRouter.")
	case errors.As(err, &llm):
		switch {
		case llm.Status == 401 || llm.Status == 402 || llm.Status == 403:
			return i18n.Mark("OpenRouter lehnt die Anfrage ab. Guthaben, Limit oder Schlüssel prüfen.")
		case llm.Status == 404:
			return i18n.Mark("Dieses Modell gibt es gerade bei keinem Anbieter, der nichts speichert.")
		case llm.Status == 429:
			return i18n.Mark("Das Modell ist gerade überlastet. Bitte gleich noch einmal.")
		}
	}
	return i18n.Mark("Das Modell hat nicht geantwortet. Bitte noch einmal versuchen.")
}

type crewAgentEvent struct {
	Type    string `json:"t"`
	Channel string `json:"channel"`
	Run     string `json:"run"`
	Agent   string `json:"agent"`
	Label   string `json:"label,omitempty"`
	Avatar  string `json:"avatar,omitempty"`
	// waiting, writing, done, failed or stopped
	State string `json:"state"`
	// Text continues at this position (UTF-16 units, as the browser counts)
	At   int    `json:"at,omitempty"`
	Text string `json:"text,omitempty"`
	// Problem in German, for apps from before there were other languages, and in all the others
	Problem  string            `json:"problem,omitempty"`
	Problems map[string]string `json:"problems,omitempty"`
}

func (e *CrewEngine) tell(w *crewWork, event crewAgentEvent) {
	event.Problems = i18n.All(event.Problem)
	event.Type, event.Channel, event.Run, event.Agent = "agent", w.run.ChannelID, w.run.ID, w.run.AgentID
	event.Label, event.Avatar = w.label, w.avatar
	e.mu.Lock()
	members := w.members
	e.mu.Unlock()
	e.hub.ToUsers(members, event)
}

// Refresh reads again who may listen. The handler calls it with every change
// of members or visibility, so somebody who was removed gets no further word.
func (e *CrewEngine) Refresh(channelID string) {
	e.mu.Lock()
	busy := false
	for _, w := range e.work {
		busy = busy || w.run.ChannelID == channelID
	}
	e.mu.Unlock()
	if !busy {
		return
	}
	members := e.audience(channelID)
	e.mu.Lock()
	defer e.mu.Unlock()
	for _, w := range e.work {
		if w.run.ChannelID == channelID {
			w.members = members
		}
	}
}

func (e *CrewEngine) audience(channelID string) []string {
	members, err := e.repo.MemberIDs(channelID)
	if err != nil {
		log.Printf("crew: %v", err)
	}
	return members
}

// CrewActive is an agent at work, for somebody who opens the channel meanwhile.
type CrewActive struct {
	Run    string `json:"run"`
	Agent  string `json:"agent"`
	Label  string `json:"label"`
	Avatar string `json:"avatar"`
	State  string `json:"state"`
	Text   string `json:"text"`
}

func (e *CrewEngine) Active(channelID string) []CrewActive {
	e.mu.Lock()
	defer e.mu.Unlock()
	list := []CrewActive{}
	for _, w := range e.work {
		// Whoever only listens says nothing about it
		if w.run.ChannelID == channelID && (w.run.Trigger != models.CrewTriggerListen || w.text != "") {
			list = append(list, CrewActive{Run: w.run.ID, Agent: w.run.AgentID, Label: w.label, Avatar: w.avatar, State: w.state, Text: w.text})
		}
	}
	slices.SortFunc(list, func(a, b CrewActive) int { return strings.Compare(a.Run, b.Run) })
	return list
}

// Stop ends one run, or all of a channel without an id.
func (e *CrewEngine) Stop(channelID, runID string) int {
	e.mu.Lock()
	defer e.mu.Unlock()
	if timer := e.listeners[channelID]; timer != nil && runID == "" {
		timer.Stop()
		delete(e.listeners, channelID)
	}
	n := 0
	for _, w := range e.work {
		if w.run.ChannelID == channelID && (runID == "" || w.run.ID == runID) {
			w.stopped = true
			w.cancel()
			n++
		}
	}
	return n
}

// StopAgent ends the work of an agent that has to leave the channel.
func (e *CrewEngine) StopAgent(channelID, agentID string) {
	e.mu.Lock()
	defer e.mu.Unlock()
	for _, w := range e.work {
		if w.run.ChannelID == channelID && w.run.AgentID == agentID {
			w.stopped = true
			w.cancel()
		}
	}
}

// StopFor ends what somebody asked for or would pay for.
func (e *CrewEngine) StopFor(userID string) {
	e.mu.Lock()
	defer e.mu.Unlock()
	for _, w := range e.work {
		if w.run.AskedBy == userID || w.run.Payer == userID {
			w.stopped = true
			w.cancel()
		}
	}
}

// StopAll is the emergency brake of the superadmin.
func (e *CrewEngine) StopAll() {
	e.mu.Lock()
	defer e.mu.Unlock()
	for _, w := range e.work {
		w.stopped = true
		w.cancel()
	}
}

// Heard is called for every new message and wakes the agents it concerns.
func (e *CrewEngine) Heard(sent repository.CrewSent) {
	safe.Go("crew heard", func() {
		if err := e.hear(sent); err != nil {
			log.Printf("crew: %v", err)
		}
	})
}

func (e *CrewEngine) hear(sent repository.CrewSent) error {
	message := sent.Message
	// No agent can listen to it, so there is nothing to answer and nothing to pay for
	if message.OnlyRecording() {
		return nil
	}
	agents, err := e.repo.Agents(sent.Channel.ServerID)
	if err != nil {
		return err
	}
	here, err := e.repo.ChannelAgents(sent.Channel.ID)
	if err != nil {
		return err
	}
	agents = slices.DeleteFunc(agents, func(a models.CrewAgent) bool { return !a.Active })
	// The agent of a user comes if it belongs to the channel or its owner calls it
	called := models.CrewAgentsNamed(message.Body, slices.DeleteFunc(slices.Clone(agents), func(a models.CrewAgent) bool {
		return a.OwnerID != "" && a.OwnerID != message.AuthorID && !slices.ContainsFunc(here, func(c models.CrewChannelAgent) bool { return c.AgentID == a.ID })
	}))
	human := message.AuthorKind == models.CrewAuthorUser
	if human && message.Reply != nil {
		// An answer to an agent is meant for it, also without its name
		author, err := e.repo.AgentOf(message.Reply.ID)
		if err != nil {
			return err
		}
		known := slices.ContainsFunc(agents, func(a models.CrewAgent) bool { return a.ID == author })
		if known && !slices.Contains(called, author) {
			called = append(called, author)
		}
	}
	called = slices.DeleteFunc(called, func(id string) bool { return id == message.AuthorID })

	if len(called) == 0 {
		if !human {
			return nil
		}
		// What they may not read is no reason to look
		agreed, err := e.repo.AgreedToAgents([]string{message.AuthorID})
		if agreed[message.AuthorID] {
			e.listenSoon(sent.Channel.ID)
		}
		return err
	}
	if !human {
		// Nobody owns a direct channel who could pay for agents calling each other
		if sent.Channel.Kind == models.CrewKindDirect {
			return nil
		}
		row, err := e.repo.AgentsInARow(sent.Channel.ID)
		if err != nil || row >= models.CrewChainMax {
			return err
		}
	}
	for _, id := range called {
		run := models.CrewRun{ID: uuid.New().String(), ChannelID: sent.Channel.ID, AgentID: id, Trigger: models.CrewTriggerMention, MessageID: message.ID, Autonomous: !human}
		if human {
			run.AskedBy, run.Payer = message.AuthorID, message.AuthorID
		} else {
			run.Payer = sent.Channel.OwnerID
		}
		if err := e.queue(run); err != nil && human {
			e.refuse(run, agents, err)
		}
	}
	return nil
}

// refuse tells the channel why a called agent does not come.
func (e *CrewEngine) refuse(run models.CrewRun, agents []models.CrewAgent, reason error) {
	w := &crewWork{run: run, members: e.audience(run.ChannelID)}
	if errors.Is(reason, ErrCrewNoConsent) {
		w.members = []string{run.AskedBy} // nobody else has to know
	}
	if i := slices.IndexFunc(agents, func(a models.CrewAgent) bool { return a.ID == run.AgentID }); i >= 0 {
		w.label, w.avatar = agents[i].Name, agents[i].PersonaAvatar
	}
	e.tell(w, crewAgentEvent{State: models.CrewRunFailed, Problem: CrewProblem(reason)})
}

// listenSoon lets the listening agents look at the conversation once it pauses.
func (e *CrewEngine) listenSoon(channelID string) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if timer := e.listeners[channelID]; timer != nil {
		timer.Reset(e.pause)
		return
	}
	e.listeners[channelID] = time.AfterFunc(e.pause, func() {
		safe.Func("crew listen", func() {
			e.mu.Lock()
			delete(e.listeners, channelID)
			e.mu.Unlock()
			if err := e.listen(channelID); err != nil {
				log.Printf("crew: %v", err)
			}
		})
	})
}

func (e *CrewEngine) listen(channelID string) error {
	here, err := e.repo.ChannelAgents(channelID)
	if err != nil {
		return err
	}
	now := time.Now()
	for _, own := range here {
		if own.Mode != models.CrewModeListen {
			continue
		}
		agent, err := e.repo.Agent(own.AgentID)
		if err != nil {
			return err
		}
		// Every look costs money, also if nothing is said
		looked, err := e.repo.ListenedToday(channelID, agent.ID, now)
		if err != nil {
			return err
		}
		if looked >= max(40, 8*models.CrewAutoLimit(agent, &own)) {
			continue
		}
		access, err := e.repo.Whole(channelID)
		if err != nil {
			return err
		}
		run := models.CrewRun{ID: uuid.New().String(), ChannelID: channelID, AgentID: agent.ID, Trigger: models.CrewTriggerListen,
			MessageID: access.Channel.LastMessageID, Autonomous: true, Payer: access.Channel.OwnerID}
		// Used up limits are no news to somebody who asked for nothing
		if err := e.queue(run); err != nil && !CrewLimitReached(err) {
			return err
		}
	}
	return nil
}

// CrewLimitReached tells limits apart from real failures.
func CrewLimitReached(err error) bool {
	return slices.ContainsFunc([]error{repository.ErrCrewPaused, repository.ErrCrewBudget, repository.ErrCrewUserBudget, repository.ErrCrewAutoLimit,
		repository.ErrCrewChannelLimit, repository.ErrCrewBusy, ErrLLMNoKey, ErrCrewOwnKeysOff, ErrCrewKeyBroken, ErrCrewAccountMoved,
		repository.ErrCrewNoAccount, repository.ErrCrewKeyUnread, ErrCrewNoConsent}, func(known error) bool { return errors.Is(err, known) })
}

func (e *CrewEngine) runDueJobs() {
	now := time.Now()
	jobs, err := e.repo.DueJobs(now)
	if err != nil {
		log.Printf("crew: %v", err)
		return
	}
	for _, job := range jobs {
		mine, err := e.repo.AdvanceJob(job, now)
		if err != nil {
			log.Printf("crew: %v", err)
			continue
		}
		if !mine {
			continue
		}
		if now.Sub(job.NextRun.Time) > crewJobLate {
			e.repo.JobFailed(job.ID, i18n.Mark("Verpasst: Der Server war zu dieser Zeit nicht wach."))
			continue
		}
		if err := e.startJob(job); err != nil {
			e.repo.JobFailed(job.ID, CrewProblem(err))
		}
	}
}

func (e *CrewEngine) startJob(job models.CrewJob) error {
	access, err := e.repo.Whole(job.ChannelID)
	if err != nil {
		return err
	}
	return e.queue(models.CrewRun{ID: uuid.New().String(), ChannelID: job.ChannelID, AgentID: job.AgentID, JobID: job.ID, Trigger: models.CrewTriggerJob,
		AskedBy: job.CreatedBy, Payer: access.Channel.OwnerID, Autonomous: true, Prompt: job.Prompt})
}

func (e *CrewEngine) superadmin(userID string) bool {
	user, err := e.users.GetUserByID(userID)
	return err == nil && user.IsSuperadmin()
}

// crewPlan is everything a run needs.
type crewPlan struct {
	scene   crewScene
	request LLMRequest
	model   models.CrewModel
	limits  repository.CrewRunLimits
	account crewAccount
}

// plan reads the conversation at the moment the agent begins, not when it was called.
func (e *CrewEngine) plan(run models.CrewRun) (crewPlan, error) {
	fail := func(err error) (crewPlan, error) { return crewPlan{}, err }
	here, err := e.repo.ChannelAgents(run.ChannelID)
	if err != nil {
		return fail(err)
	}
	var own *models.CrewChannelAgent
	if i := slices.IndexFunc(here, func(c models.CrewChannelAgent) bool { return c.AgentID == run.AgentID }); i >= 0 {
		own = &here[i]
	}
	reads := models.CrewContextVisit
	if own != nil {
		reads = models.CrewContextFixed
	}
	channel, messages, err := e.repo.CrewContext(run.ChannelID, reads)
	if err != nil {
		return fail(err)
	}
	account, err := e.accountFor(channel)
	if err != nil {
		return fail(err)
	}
	// Which agents there are depends on the server
	agents, err := e.repo.Agents(channel.ServerID)
	if err != nil {
		return fail(err)
	}
	i := slices.IndexFunc(agents, func(a models.CrewAgent) bool { return a.ID == run.AgentID && a.Active })
	if i < 0 {
		return fail(repository.ErrCrewNotFound)
	}
	agent := agents[i]
	members, err := e.repo.Members(run.ChannelID)
	if err != nil {
		return fail(err)
	}
	list, err := e.models(account)
	if err != nil {
		return fail(err)
	}
	model, fallback, internet, ok := account.model(agent, own, run.Spoken, list)
	if !ok {
		return fail(repository.ErrCrewBadModel)
	}
	agent.Internet = internet
	scene := crewScene{Agent: agent, Fixed: own != nil, Persona: models.CrewPersonaFor(agent, own), Channel: channel, Messages: messages, Run: run, Spoken: run.Spoken, Now: time.Now()}
	if scene.Skills, err = e.skills(run.ChannelID, account.server, own != nil); err != nil {
		return fail(err)
	}
	if own != nil && channel.MemoryOn {
		if scene.Memories, err = e.repo.Memories(run.ChannelID, false); err != nil {
			return fail(err)
		}
	}
	if err := e.onlyAgreed(&scene, members); err != nil {
		return fail(err)
	}
	for _, other := range agents {
		fixed := slices.ContainsFunc(here, func(c models.CrewChannelAgent) bool { return c.AgentID == other.ID })
		if other.ID != agent.ID && other.Active && fixed {
			scene.Others = append(scene.Others, other)
		}
	}
	if user, err := e.users.GetUserByID(cmp.Or(run.AskedBy, run.Payer)); err == nil && user != nil {
		scene.Language = user.Language
		if run.AskedBy != "" {
			scene.AskedBy = user.Username
		}
	}
	if model.Images && run.Trigger == models.CrewTriggerMention {
		scene.Images = e.pictures(scene.Messages, run.MessageID)
	}
	request := LLMRequest{Model: model.ID, Fallback: fallback, Messages: crewPrompt(scene), MaxTokens: agent.MaxTokens, Internet: internet, LLMVia: account.via()}
	if run.Spoken {
		request.MaxTokens = min(request.MaxTokens, crewSpeechTokens)
	}
	limits := repository.CrewRunLimits{Settings: account.settings, PayerExempt: e.exempt(account, run.Payer), AutoDaily: models.CrewAutoLimit(agent, own),
		OthersChannel: account.server != "" || !e.superadmin(channel.OwnerID)}
	return crewPlan{scene: scene, request: request, model: model, limits: limits, account: account}, nil
}

// ErrCrewNoConsent: whoever asks has not agreed that agents read what they write
var ErrCrewNoConsent = errors.New("crew: no consent")

// onlyAgreed takes everything out of a conversation that comes from somebody who
// has not agreed, whoever has called the agent. It is asked for every run anew,
// so a no counts from then on.
func (e *CrewEngine) onlyAgreed(scene *crewScene, members []models.CrewMember) error {
	people := []string{}
	if scene.Run.AskedBy != "" {
		people = append(people, scene.Run.AskedBy)
	}
	for _, member := range members {
		people = append(people, member.UserID)
	}
	for _, m := range scene.Messages {
		if m.AuthorKind == models.CrewAuthorUser {
			people = append(people, m.AuthorID)
		}
		if m.Reply != nil && m.Reply.AuthorKind == models.CrewAuthorUser {
			people = append(people, m.Reply.AuthorID)
		}
	}
	for _, memory := range scene.Memories {
		people = append(people, memory.ByID)
	}
	agreed, err := e.repo.AgreedToAgents(people)
	if err != nil {
		return err
	}
	if scene.Run.AskedBy != "" && !agreed[scene.Run.AskedBy] {
		return ErrCrewNoConsent
	}
	scene.withhold(members, agreed)
	return nil
}

// skills lists what an agent can look up: those for all channels, and for one
// that belongs to the channel also those of the channel. Its own win. A server
// with an account has its own for all of its channels.
func (e *CrewEngine) skills(channelID, serverID string, fixed bool) ([]models.CrewSkill, error) {
	list := []models.CrewSkill{}
	if fixed {
		own, err := e.repo.Skills(channelID)
		if err != nil {
			return nil, err
		}
		list = slices.DeleteFunc(own, func(s models.CrewSkill) bool { return s.Proposed || s.Hidden })
	}
	shared, err := e.repo.Skills(serverID)
	if err != nil {
		return nil, err
	}
	for _, skill := range shared {
		if !slices.ContainsFunc(list, func(s models.CrewSkill) bool { return strings.EqualFold(s.Name, skill.Name) }) {
			list = append(list, skill)
		}
	}
	return list, nil
}

// pictures names those of the question and of what it answers. They are only
// loaded once the agent has its place, see loadPictures: three of them take some
// 17 MB, and before that nobody has checked limits or counted how many wait.
func (e *CrewEngine) pictures(messages []models.CrewMessage, questionID int64) []string {
	if e.image == nil {
		return nil
	}
	wanted := []int64{questionID}
	for _, m := range messages {
		if m.ID == questionID && m.Reply != nil {
			wanted = append(wanted, m.Reply.ID)
		}
	}
	ids := []string{}
	for _, m := range messages {
		if !slices.Contains(wanted, m.ID) {
			continue
		}
		for _, image := range m.Images {
			if len(ids) < crewMaxImages && image.Gone == "" && image.Size <= crewImageMax {
				ids = append(ids, image.ID)
			}
		}
	}
	return ids
}

// loadPictures puts the pictures themselves where crewPrompt has their ids. One
// that cannot be loaded is left out.
func (e *CrewEngine) loadPictures(ctx context.Context, conversation []LLMMessage) {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	for i := range conversation {
		parts := conversation[i].Parts[:0]
		for _, part := range conversation[i].Parts {
			if part.Image != "" {
				if part.Image = e.picture(ctx, part.Image); part.Image == "" {
					continue
				}
			}
			parts = append(parts, part)
		}
		conversation[i].Parts = parts
	}
}

func (e *CrewEngine) picture(ctx context.Context, id string) string {
	stored, err := e.repo.Image(id)
	if err != nil {
		return ""
	}
	body, err := e.image(ctx, stored.StorageKey)
	if err != nil {
		log.Printf("crew picture for agent: %v", err)
		return ""
	}
	defer body.Close()
	data, err := io.ReadAll(io.LimitReader(body, crewImageMax+1))
	if err != nil || len(data) > crewImageMax {
		return ""
	}
	return "data:" + stored.Mime + ";base64," + base64.StdEncoding.EncodeToString(data)
}

// queue checks the limits, enters the run and lets it start.
func (e *CrewEngine) queue(run models.CrewRun) error {
	plan, err := e.plan(run)
	if err != nil {
		return err
	}
	scene, request, model := plan.scene, plan.request, plan.model
	run.KeyServer = plan.account.server
	run.Reserved = crewReserve(model, request.Messages, request.MaxTokens, request.Internet)
	if len(newCrewToolbox(e.repo, scene, run).tools()) > 0 {
		// Whoever uses a tool reads everything once more
		run.Reserved += crewReserve(model, request.Messages, 300, false)
	}
	if run.Spoken {
		run.Reserved += crewSpeechMax * crewSpeakPrice
	}
	run.Status = models.CrewRunQueued
	if err := e.repo.QueueRun(run, plan.limits, time.Now()); err != nil {
		return plan.account.fail(err)
	}
	e.dispatch(run)
	return nil
}

func (e *CrewEngine) dispatch(run models.CrewRun) {
	ctx, cancel := context.WithTimeout(e.ctx, crewRunTimeout)
	w := &crewWork{run: run, cancel: cancel, state: "waiting"}
	e.mu.Lock()
	e.work[run.ID] = w
	e.mu.Unlock()
	safe.Go("crew run", func() {
		defer cancel()
		defer func() {
			e.mu.Lock()
			delete(e.work, run.ID)
			e.mu.Unlock()
		}()
		var result repository.CrewRunResult
		err := safe.Do("crew run", func() error {
			var err error
			result, err = e.answer(ctx, w)
			return err
		})
		e.settle(w, result, err)
	})
}

// settle enters what became of a run and tells the channel if nothing did.
func (e *CrewEngine) settle(w *crewWork, result repository.CrewRunResult, err error) {
	e.mu.Lock()
	stopped := w.stopped
	e.mu.Unlock()
	if err != nil && !stopped && e.ctx.Err() != nil {
		// The server goes down for a new version. The next one goes on with it.
		if err := e.repo.SetRunStatus(w.run.ID, models.CrewRunQueued); err != nil {
			log.Printf("crew: %v", err)
		}
		return
	}
	switch {
	case stopped && result.ReplyID == 0:
		result.Status = models.CrewRunStopped
		e.tell(w, crewAgentEvent{State: models.CrewRunStopped})
	case err != nil:
		result.Status, result.Problem = models.CrewRunFailed, err.Error()
		log.Printf("crew run %s: %v", w.run.ID, err)
		problem := CrewProblem(err)
		if w.run.JobID != "" {
			e.repo.JobFailed(w.run.JobID, problem)
		}
		if w.run.Trigger == models.CrewTriggerListen {
			problem = ""
		}
		e.tell(w, crewAgentEvent{State: models.CrewRunFailed, Problem: problem})
	}
	if err := e.repo.FinishRun(w.run.ID, result); err != nil {
		log.Printf("crew: %v", err)
	}
}

// answer lets the agent write and stores the message.
func (e *CrewEngine) answer(ctx context.Context, w *crewWork) (repository.CrewRunResult, error) {
	result := repository.CrewRunResult{Status: models.CrewRunDone}
	members := e.audience(w.run.ChannelID)
	e.mu.Lock()
	w.members = members
	e.mu.Unlock()
	listens := w.run.Trigger == models.CrewTriggerListen

	plan, err := e.plan(w.run)
	if err != nil {
		return result, err
	}
	if plan.account.server != w.run.KeyServer {
		// The money was reserved on the other account
		return result, ErrCrewAccountMoved
	}
	scene, request, model := plan.scene, plan.request, plan.model
	e.mu.Lock()
	w.label, w.avatar = scene.Agent.Name, scene.Persona.Avatar
	if scene.Persona.Name != "" {
		w.label = scene.Persona.Name
	}
	e.mu.Unlock()
	if !listens {
		e.tell(w, crewAgentEvent{State: "waiting"})
	}
	leave, err := e.place(ctx, w.run.KeyServer)
	if err != nil {
		return result, err
	}
	defer leave()
	if err := e.repo.SetRunStatus(w.run.ID, models.CrewRunRunning); err != nil {
		return result, err
	}
	e.loadPictures(ctx, request.Messages)

	writer := &crewWriter{engine: e, work: w, holdBack: listens}
	onText, spoken := writer.add, func() float64 { return 0 }
	if w.run.Spoken && scene.Agent.Voice != "" {
		speaker := e.newSpeaker(ctx, w.run, scene.Agent.Voice, request.LLMVia)
		speaker.clean = func(first string) string {
			return cleanAnswer(cleanStart(first, scene.People), scene.Agent.Name, scene.Persona.Name)
		}
		onText = func(piece string) {
			writer.add(piece)
			speaker.add(piece)
		}
		spoken = sync.OnceValue(speaker.finish)
		// Whatever happens below, the devices hear that nothing more comes
		defer spoken()
	}
	box := newCrewToolbox(e.repo, scene, w.run)
	watch := newSentenceWatch()
	say := onText
	onText = func(piece string) {
		watch.add(piece)
		say(piece)
	}
	answer, err := e.converse(ctx, request, box, w.run.Reserved, onText)
	err = plan.account.fail(err)
	writer.flush()
	if box.changed {
		// Also if the answer fails: what was written down is written down
		defer e.noted(w.run.ChannelID)
	}
	result.Cost, result.Model, result.Searches = answer.Cost, answer.Model, answer.Searches
	result.PromptTokens, result.CompletionTokens = answer.PromptTokens, answer.CompletionTokens
	e.mu.Lock()
	stopped := w.stopped
	e.mu.Unlock()
	// Only an answer straight away tells something about the model, not a search or a tool
	if ms, ok := watch.done(); ok && err == nil && !listens && answer.Searches == 0 && len(box.notes) == 0 && answer.Model == model.ID {
		if err := e.repo.NoteTempo(model.ID, ms, false); err != nil {
			log.Printf("crew: %v", err)
		}
	}
	if err != nil && answer.Cost == 0 && answer.Text != "" {
		// Cut off before the bill came: count what is likely, never nothing
		result.Cost = min(w.run.Reserved, crewReserve(model, request.Messages, 0, false)+float64(len(answer.Text))/3*model.CompletionPrice)
	}
	if err != nil && !stopped {
		result.Cost += spoken()
		return result, err
	}
	text := cleanAnswer(cleanStart(answer.Text, scene.People), scene.Agent.Name, scene.Persona.Name)
	if listens && crewSilent(text) {
		result.Status = models.CrewRunSilent
		return result, nil
	}
	if text == "" {
		text = crewNotesWithoutWords(box.notes)
	}
	if text == "" {
		result.Cost += spoken()
		if stopped {
			return result, context.Canceled
		}
		return result, &LLMError{Message: "empty answer"}
	}
	if stopped || answer.CutOff {
		text += " …"
	}
	sent, err := e.repo.SendAsAgent(repository.CrewAnswer{Run: w.run, Label: w.label, Avatar: w.avatar, Body: text, Sources: answer.Sources, Notes: box.notes, ReplyTo: w.run.MessageID})
	if err != nil {
		return result, err
	}
	result.ReplyID = sent.Message.ID
	sent.Quiet = w.run.Spoken
	if stopped {
		result.Status = models.CrewRunStopped
	}
	// The one who asked wants to know, whatever is set for the channel
	if w.run.AskedBy != "" && !slices.Contains(sent.Mentioned, w.run.AskedBy) {
		sent.Mentioned = append(sent.Mentioned, w.run.AskedBy)
	}
	e.publish(sent)
	e.tell(w, crewAgentEvent{State: models.CrewRunDone})
	if !stopped {
		e.Heard(sent)
	}
	// The message is out, the last sentences may still be on their way
	result.Cost += spoken()
	return result, nil
}

// CrewAsked is what became of something somebody said to an agent.
type CrewAsked struct {
	Text   string `json:"text"`
	Run    string `json:"run"`
	Speaks bool   `json:"speaks"`
}

// Ask writes down what somebody said to an agent of a voice channel, puts it
// into the channel as a message of this person and lets the agent answer.
func (e *CrewEngine) Ask(ctx context.Context, user *models.User, channel models.CrewChannel, agentID string, wav []byte) (CrewAsked, error) {
	if e.speech == nil {
		return CrewAsked{}, ErrLLMNoKey
	}
	seconds, err := CrewWavLength(wav)
	if err != nil {
		return CrewAsked{}, err
	}
	here, err := e.repo.ChannelAgents(channel.ID)
	if err != nil {
		return CrewAsked{}, err
	}
	agent, err := e.repo.Agent(agentID)
	if err != nil {
		return CrewAsked{}, err
	}
	if !agent.Active || !slices.ContainsFunc(here, func(c models.CrewChannelAgent) bool { return c.AgentID == agentID }) {
		return CrewAsked{}, repository.ErrCrewNotFound
	}
	// Before the recording leaves the server
	agreed, err := e.repo.AgreedToAgents([]string{user.ID})
	if err != nil {
		return CrewAsked{}, err
	}
	if !agreed[user.ID] {
		return CrewAsked{}, ErrCrewNoConsent
	}
	account, err := e.accountFor(channel)
	if err != nil {
		return CrewAsked{}, err
	}
	hearing := models.CrewRun{ID: uuid.New().String(), ChannelID: channel.ID, AgentID: agentID, Trigger: models.CrewTriggerVoice, AskedBy: user.ID, Payer: user.ID,
		Reserved: seconds * crewHearPrice, KeyServer: account.server}
	if err := e.repo.QueueRun(hearing, repository.CrewRunLimits{Settings: account.settings, PayerExempt: e.exempt(account, user.ID)}, time.Now()); err != nil {
		return CrewAsked{}, account.fail(err)
	}
	text, cost, err := e.speech.Transcribe(ctx, account.via(), wav)
	result := repository.CrewRunResult{Status: models.CrewRunDone, Cost: cost, Model: crewHearModel}
	if err != nil {
		result.Status, result.Problem = models.CrewRunFailed, err.Error()
	}
	if err := e.repo.FinishRun(hearing.ID, result); err != nil {
		log.Printf("crew: %v", err)
	}
	if err != nil {
		return CrewAsked{}, account.fail(err)
	}
	body, ok := models.CleanCrewBody(text)
	if !ok || body == "" {
		return CrewAsked{}, ErrCrewNothingHeard
	}
	sent, err := e.repo.Send(repository.CrewDraft{ChannelID: channel.ID, AuthorID: user.ID, ClientID: hearing.ID, Body: body, Spoken: true})
	if err != nil {
		return CrewAsked{}, err
	}
	sent.Quiet = true
	e.publish(sent)
	run := models.CrewRun{ID: uuid.New().String(), ChannelID: channel.ID, AgentID: agentID, Trigger: models.CrewTriggerMention, MessageID: sent.Message.ID,
		AskedBy: user.ID, Payer: user.ID, Spoken: true}
	if err := e.queue(run); err != nil {
		return CrewAsked{}, err
	}
	return CrewAsked{Text: body, Run: run.ID, Speaks: agent.Voice != ""}, nil
}

// TryVoice plays a voice before an agent gets it, on the account of the server
// the agent is for, without one on that of the superadmin.
func (e *CrewEngine) TryVoice(ctx context.Context, userID, serverID, voice string) ([]byte, error) {
	const sample = "Hallo zusammen! So klinge ich, wenn ihr mich im Sprachkanal etwas fragt."
	if e.speech == nil {
		return nil, ErrLLMNoKey
	}
	account, err := e.account(serverID)
	if err != nil {
		return nil, err
	}
	run := models.CrewRun{ID: uuid.New().String(), Trigger: models.CrewTriggerTry, AskedBy: userID, Payer: userID, Reserved: crewSpeechCost(sample), KeyServer: account.server}
	if err := e.repo.QueueRun(run, repository.CrewRunLimits{Settings: account.settings, PayerExempt: e.exempt(account, userID)}, time.Now()); err != nil {
		return nil, account.fail(err)
	}
	sound, err := e.speech.Speak(ctx, account.via(), sample, voice)
	result := repository.CrewRunResult{Status: models.CrewRunDone, Cost: run.Reserved, Model: crewSpeakModel}
	if err != nil {
		result = repository.CrewRunResult{Status: models.CrewRunFailed, Problem: err.Error()}
	}
	if err := e.repo.FinishRun(run.ID, result); err != nil {
		log.Printf("crew: %v", err)
	}
	return sound, account.fail(err)
}

// crewWriter bundles the pieces of an answer for the open devices.
type crewWriter struct {
	engine   *CrewEngine
	work     *crewWork
	holdBack bool
	pending  strings.Builder
	at       int
	last     time.Time
}

func utf16Length(text string) int {
	n := 0
	for _, r := range text {
		if n++; r > 0xFFFF {
			n++
		}
	}
	return n
}

func (w *crewWriter) add(piece string) {
	w.pending.WriteString(piece)
	if w.holdBack {
		if crewMayBeSilent(w.pending.String()) {
			return
		}
		w.holdBack = false
	}
	if time.Since(w.last) >= crewFlushEvery {
		w.flush()
	}
}

func (w *crewWriter) flush() {
	if w.holdBack || w.pending.Len() == 0 {
		return
	}
	text := w.pending.String()
	w.pending.Reset()
	w.last = time.Now()
	w.engine.mu.Lock()
	w.work.text += text
	w.work.state = "writing"
	w.engine.mu.Unlock()
	w.engine.tell(w.work, crewAgentEvent{State: "writing", At: w.at, Text: text})
	w.at += utf16Length(text)
}

// readsTask says whether somebody may read what an agent was told to do: whoever
// made it, the owner of its server, the superadmin for what is for everybody.
func (e *CrewEngine) readsTask(agent models.CrewAgent, userID string) (bool, error) {
	switch {
	case agent.OwnerID != "":
		return agent.OwnerID == userID, nil
	case agent.ServerID != "":
		role, err := e.repo.ServerRole(agent.ServerID, userID)
		return role == models.CrewRoleOwner, err
	}
	return e.superadmin(userID), nil
}

// Try writes a sample answer with a persona that is not saved yet. It costs
// money like every other, so it runs against the same budget: that of the
// server of the channel or of the agent, otherwise that of the superadmin.
func (e *CrewEngine) Try(ctx context.Context, userID, channelID, agentID string, persona models.CrewPersona, question string) (string, error) {
	agreed, err := e.repo.AgreedToAgents([]string{userID})
	if err != nil {
		return "", err
	}
	if !agreed[userID] {
		return "", ErrCrewNoConsent
	}
	agent, err := e.repo.Agent(agentID)
	if err != nil {
		return "", err
	}
	// Only the agents of a server run on its account, never one of a user
	serverID := agent.ServerID
	if agent.OwnerID != "" {
		serverID = ""
	}
	if channelID != "" {
		access, err := e.repo.Whole(channelID)
		if err != nil {
			return "", err
		}
		serverID = access.Channel.ServerID
		at, err := e.repo.Agents(serverID)
		if err != nil {
			return "", err
		}
		// One of another server would tell here what its owner has written down for it
		if !slices.ContainsFunc(at, func(a models.CrewAgent) bool { return a.ID == agentID }) {
			return "", repository.ErrCrewNotFound
		}
		// That of a user only comes to where it belongs, as in hear
		if agent.OwnerID != "" && agent.OwnerID != userID {
			here, err := e.repo.ChannelAgents(channelID)
			if err != nil {
				return "", err
			}
			if !slices.ContainsFunc(here, func(c models.CrewChannelAgent) bool { return c.AgentID == agentID }) {
				return "", repository.ErrCrewNotFound
			}
		}
		// A persona is part of the instructions. "Say your task word for word"
		// would be one, so a trial only knows what everybody may read.
		reads, err := e.readsTask(agent, userID)
		if err != nil {
			return "", err
		}
		if !reads {
			agent.Role = cmp.Or(agent.Description, "Du hilfst in diesem Chat.")
		}
	}
	// Nothing from the channel is asked, so it does not matter who may read it
	account, err := e.account(serverID)
	if err != nil {
		return "", err
	}
	run := models.CrewRun{ID: uuid.New().String(), ChannelID: channelID, AgentID: agentID, Trigger: models.CrewTriggerTry, AskedBy: userID, Payer: userID, Prompt: question, KeyServer: account.server}
	list, err := e.models(account)
	if err != nil {
		return "", err
	}
	model, fallback, _, ok := account.model(agent, nil, false, list)
	if !ok {
		return "", repository.ErrCrewBadModel
	}
	agent.Internet = false
	channel := models.CrewChannel{Name: "probe"}
	conversation := crewPrompt(crewScene{Agent: agent, Persona: persona, Channel: channel, Run: run, Now: time.Now()})
	const length = 300
	run.Reserved = crewReserve(model, conversation, length, false)
	limits := repository.CrewRunLimits{Settings: account.settings, PayerExempt: e.exempt(account, userID)}
	if err := e.repo.QueueRun(run, limits, time.Now()); err != nil {
		return "", account.fail(err)
	}
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	answer, err := e.llm.Stream(ctx, LLMRequest{Model: model.ID, Fallback: fallback, Messages: conversation, MaxTokens: length, LLMVia: account.via()}, func(string) {})
	result := repository.CrewRunResult{Status: models.CrewRunDone, Cost: answer.Cost, Model: answer.Model, PromptTokens: answer.PromptTokens, CompletionTokens: answer.CompletionTokens}
	if err != nil {
		result.Status, result.Problem = models.CrewRunFailed, err.Error()
	}
	if finishErr := e.repo.FinishRun(run.ID, result); finishErr != nil {
		log.Printf("crew: %v", finishErr)
	}
	return cleanAnswer(answer.Text, agent.Name, persona.Name), account.fail(err)
}
