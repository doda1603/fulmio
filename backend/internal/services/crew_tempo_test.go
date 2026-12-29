package services

import (
	"context"
	"testing"
	"time"

	"fulmio/backend/internal/models"
)

func TestSentenceWatch(t *testing.T) {
	watch := newSentenceWatch()
	watch.began = time.Now().Add(-2 * time.Second)
	watch.add("Hallo")
	if _, ok := watch.done(); ok {
		t.Error("a word is no sentence")
	}
	watch.add(" Anna! Nimm")
	ms, ok := watch.done()
	watch.began = watch.began.Add(-time.Hour)
	watch.add(" sechzehn. Und dann")
	if again, _ := watch.done(); !ok || ms < 1900 || ms > 3000 || again != ms {
		t.Errorf("%d, then %d", ms, again)
	}
}

func TestCrewEngineMeasures(t *testing.T) {
	f := engineTest(t)
	model := models.CrewModel{ID: "test/tempo-" + f.anna[:8], PromptPrice: 1e-9, CompletionPrice: 1e-9}
	t.Cleanup(func() { f.db.Exec(`DELETE FROM crew_tempo WHERE model_id LIKE 'test/%'`) })
	f.llm.mu.Lock()
	f.llm.answer = func(_ context.Context, req LLMRequest, onText func(string)) (LLMResult, error) {
		if req.Model != model.ID {
			return LLMResult{}, &LLMError{Status: 404}
		}
		time.Sleep(20 * time.Millisecond)
		onText("Nimm sechzehn Stück. ")
		onText("Mehr braucht ihr nicht.")
		return LLMResult{Text: "Nimm sechzehn Stück. Mehr braucht ihr nicht.", Cost: 0.0001, Model: req.Model}, nil
	}
	f.llm.mu.Unlock()
	measured, err := f.engine.Measure(context.Background(), f.anna, "", []models.CrewModel{model, {ID: "test/weg"}})
	if err != nil || len(measured) != 1 || measured[0].ID != model.ID || measured[0].MS < 20 {
		t.Fatalf("%+v %v", measured, err)
	}
	tempo, err := f.repo.Tempo()
	f.must(err)
	if tempo[model.ID] != measured[0].MS || tempo["test/weg"] != 0 {
		t.Errorf("%v", tempo)
	}
	var cost float64
	f.must(f.db.Get(&cost, `SELECT SUM(cost) FROM crew_runs WHERE payer = ?`, f.anna))
	if cost < 0.00019 {
		t.Errorf("measuring costs money, booked %f", cost)
	}
	if _, err := f.engine.Measure(context.Background(), f.anna, "", []models.CrewModel{{ID: "test/weg"}}); err == nil {
		t.Error("a model that does not answer passes")
	}
}
