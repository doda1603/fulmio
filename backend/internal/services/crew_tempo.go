package services

import (
	"context"
	"fmt"
	"log"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
	"fulmio/backend/internal/safe"
)

const (
	crewTempoTimeout = 25 * time.Second
	crewTempoAtOnce  = 4
	// CrewTempoMost is how many models can be measured in one go
	CrewTempoMost = 24
)

// sentenceWatch stops the time until the first sentence is whole: this long
// somebody waits before a voice can begin.
type sentenceWatch struct {
	began time.Time
	text  strings.Builder
	ms    int
}

func newSentenceWatch() *sentenceWatch { return &sentenceWatch{began: time.Now()} }

func (w *sentenceWatch) add(piece string) {
	if w.ms > 0 {
		return
	}
	w.text.WriteString(piece)
	if _, _, ok := nextSentence(w.text.String(), true); ok {
		w.ms = max(1, int(time.Since(w.began).Milliseconds()))
	}
}

func (w *sentenceWatch) done() (ms int, ok bool) { return w.ms, w.ms > 0 }

var crewTempoQuestions = []string{"Wir sind acht Leute beim Grillen, wie viele Bratwürste brauche ich ungefähr?", "Was koche ich heute Abend mit Kartoffeln, Eiern und Spinat?"}

// tempoScene is a spoken question in a channel like any other, with as much to
// read as an agent usually gets.
func tempoScene(question string) crewScene {
	scene := crewScene{Fixed: true, Spoken: true, Agent: models.CrewAgent{ID: "a", Name: "Assistent", Role: crewTempoRole}, People: []string{"anna", "ben"}, AskedBy: "anna",
		Channel: models.CrewChannel{ID: "c", Kind: models.CrewKindVoice, Name: "runde"}, Run: models.CrewRun{Trigger: models.CrewTriggerMention}, Now: time.Now()}
	for i := range 24 {
		name := scene.People[i%2]
		scene.Messages = append(scene.Messages, models.CrewMessage{ID: int64(i + 1), AuthorID: name, AuthorName: name, AuthorKind: models.CrewAuthorUser,
			Body: fmt.Sprintf("Punkt %d: Wir wollten noch klären, wer am Samstag einkauft, wann wir losfahren und ob jemand den Schlüssel für die Hütte hat.", i+1)})
	}
	scene.Messages = append(scene.Messages, models.CrewMessage{ID: 100, AuthorID: "anna", AuthorName: "anna", AuthorKind: models.CrewAuthorUser, Body: question})
	return scene
}

const crewTempoRole = "Du hilfst den Menschen in diesem Kanal bei allem, was im Gespräch aufkommt: zusammenfassen, planen, Texte schreiben, Ideen sammeln."

// CrewTempo is what a measurement of one model came to.
type CrewTempo struct {
	ID string `json:"id"`
	MS int    `json:"ms"`
}

// Measure asks models the way an agent in a conversation would and notes how
// long the first sentence takes. It also shows whether a model answers at all:
// the list of OpenRouter is not always right about that. The money counts
// against the budget like every other answer: that of the server the models are
// for, without one that of the superadmin.
func (e *CrewEngine) Measure(ctx context.Context, userID, serverID string, list []models.CrewModel) ([]CrewTempo, error) {
	account, err := e.account(serverID)
	if err != nil {
		return nil, err
	}
	type job struct {
		model int
		ms    int
		err   error
	}
	jobs := make(chan job, len(list)*len(crewTempoQuestions))
	slots := make(chan struct{}, crewTempoAtOnce)
	for i, model := range list {
		for _, question := range crewTempoQuestions {
			safe.Go("crew tempo", func() {
				result := job{model: i}
				result.err = safe.Do("crew tempo", func() (err error) {
					slots <- struct{}{}
					defer func() { <-slots }()
					result.ms, err = e.measure(ctx, userID, model, question, account)
					return err
				})
				jobs <- result
			})
		}
	}
	times := make([][]int, len(list))
	var failed error
	for range cap(jobs) {
		result := <-jobs
		if result.err != nil {
			failed = result.err
			log.Printf("crew tempo %s: %v", list[result.model].ID, result.err)
			continue
		}
		times[result.model] = append(times[result.model], result.ms)
	}
	measured := []CrewTempo{}
	for i, ms := range times {
		if len(ms) == 0 {
			continue
		}
		// The quicker one: a single hiccup of the network says nothing about the model
		tempo := CrewTempo{ID: list[i].ID, MS: slices.Min(ms)}
		if err := e.repo.NoteTempo(tempo.ID, tempo.MS, true); err != nil {
			return measured, err
		}
		measured = append(measured, tempo)
	}
	if len(measured) == 0 {
		return measured, failed
	}
	return measured, nil
}

func (e *CrewEngine) measure(ctx context.Context, userID string, model models.CrewModel, question string, account crewAccount) (int, error) {
	ctx, cancel := context.WithTimeout(ctx, crewTempoTimeout)
	defer cancel()
	request := LLMRequest{Model: model.ID, Messages: crewPrompt(tempoScene(question)), MaxTokens: crewSpeechTokens, LLMVia: account.via()}
	run := models.CrewRun{ID: uuid.New().String(), Trigger: models.CrewTriggerTry, AskedBy: userID, Payer: userID, Reserved: crewReserve(model, request.Messages, request.MaxTokens, false), KeyServer: account.server}
	if err := e.repo.QueueRun(run, repository.CrewRunLimits{Settings: account.settings, PayerExempt: true}, time.Now()); err != nil {
		return 0, account.fail(err)
	}
	watch := newSentenceWatch()
	answer, err := e.llm.Stream(ctx, request, watch.add)
	err = account.fail(err)
	result := repository.CrewRunResult{Status: models.CrewRunDone, Cost: answer.Cost, Model: answer.Model, PromptTokens: answer.PromptTokens, CompletionTokens: answer.CompletionTokens}
	if err == nil && strings.TrimSpace(answer.Text) == "" {
		err = &LLMError{Message: "empty answer"}
	}
	if err != nil {
		result.Status, result.Problem = models.CrewRunFailed, err.Error()
	}
	if finishErr := e.repo.FinishRun(run.ID, result); finishErr != nil {
		log.Printf("crew: %v", finishErr)
	}
	if ms, ok := watch.done(); ok {
		return ms, err
	}
	// One sentence without another behind it
	return max(1, int(time.Since(watch.began).Milliseconds())), err
}
