package services

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"fulmio/backend/internal/models"
)

const testModels = `{"data":[
	{"id":"a/stark","name":"A: Stark","context_length":1000,"architecture":{"input_modalities":["text","image"],"output_modalities":["text"]},"pricing":{"prompt":"0.000001","completion":"0.000004"},"supported_parameters":["tools"],"expiration_date":"2027-02-09T00:00:00Z","benchmarks":{"artificial_analysis":{"intelligence_index":58.6}}},
	{"id":"b/klein","name":"B: Klein","architecture":{"input_modalities":["text"],"output_modalities":["text"]},"pricing":{"prompt":"0.0000001","completion":"0.0000002"},"supported_parameters":["tools"],"expiration_date":null},
	{"id":"c/offen","name":"C: Offen","architecture":{"input_modalities":["text"],"output_modalities":["text"]},"pricing":{"prompt":"0.000001","completion":"0.000001"},"supported_parameters":["tools"],"benchmarks":{"artificial_analysis":{"intelligence_index":90}}},
	{"id":"a/stark:free","name":"x","architecture":{"output_modalities":["text"]},"pricing":{"prompt":"0","completion":"0"},"supported_parameters":["tools"]},
	{"id":"d/bild","name":"x","architecture":{"output_modalities":["image"]},"pricing":{"prompt":"0","completion":"0"},"supported_parameters":["tools"]},
	{"id":"e/stumm","name":"x","architecture":{"output_modalities":["text"]},"pricing":{"prompt":"0","completion":"0"},"supported_parameters":[]}]}`

const testPrivate = `{"data":[
	{"model_id":"a/stark","pricing":{"prompt":"0.000002","completion":"0.000002"},"supported_parameters":["tools"],"service_tier":null,"perf_last_30m_by_workload":{"text_generation":{"request_count":70},"tools":{"request_count":9}}},
	{"model_id":"a/stark","pricing":{"prompt":"0.000004","completion":"0.000004"},"supported_parameters":["tools"],"service_tier":null,"perf_last_30m_by_workload":{"text_generation":{"request_count":19}}},
	{"model_id":"a/stark","pricing":{"prompt":"0.0000001","completion":"0.0000001"},"supported_parameters":["tools"],"service_tier":"flex"},
	{"model_id":"a/stark","pricing":{"prompt":"0.0000001","completion":"0.0000001"},"supported_parameters":[]},
	{"model_id":"a/stark","tag":"merkt","safety_retention":true,"pricing":{"prompt":"0.0000001","completion":"0.0000001"},"supported_parameters":["tools"],"perf_last_30m_by_workload":{"text_generation":{"request_count":9999}}},
	{"model_id":"a/stark","tag":"merkt/schnell","safety_retention":true,"service_tier":"priority","pricing":{"prompt":"0.0000001","completion":"0.0000001"},"supported_parameters":["tools"]},
	{"model_id":"c/offen","tag":"merkt","safety_retention":true,"pricing":{"prompt":"0.000001","completion":"0.000001"},"supported_parameters":["tools"]},
	{"model_id":"b/klein","pricing":{"prompt":"0.0000001","completion":"0.0000002"},"supported_parameters":["tools"]}]}`

func TestCrewCatalog(t *testing.T) {
	fail := false
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/models":
			w.Write([]byte(testModels))
		case fail:
			w.WriteHeader(http.StatusServiceUnavailable)
		default:
			w.Write([]byte(testPrivate))
		}
	}))
	defer server.Close()
	catalog, err := (&OpenRouter{base: server.URL, client: server.Client()}).Catalog(context.Background())
	if err != nil || len(catalog) != 3 {
		t.Fatalf("%v %+v", err, catalog)
	}
	// Four of five requests went to the first provider
	stark := catalog[0]
	if price := stark.PromptPrice; price < 0.0000023999 || price > 0.0000024001 || stark.CompletionPrice != price {
		t.Errorf("neither the cheapest nor the mean, and no queue nobody asks for: %g", price)
	}
	stark.PromptPrice, stark.CompletionPrice = 0, 0
	if want := (models.CrewModel{ID: "a/stark", Name: "A: Stark", ContextLength: 1000, Images: true, Private: true, Score: 59, TopScore: 59, Expires: "2027-02-09"}); stark != want {
		t.Errorf("%+v\n%+v", stark, want)
	}
	if small := catalog[1]; small.Score != 0 || small.TopScore != 59 || !small.Private || small.Expires != "" {
		t.Errorf("%+v", small)
	}
	if open := catalog[2]; open.Private || open.TopScore != 90 {
		t.Errorf("%+v", open)
	}
	fail = true
	if catalog, err = (&OpenRouter{base: server.URL, client: server.Client()}).Catalog(context.Background()); err != nil || len(catalog) != 3 || catalog[0].Private {
		t.Errorf("without the second list there are still models: %v %+v", err, catalog)
	}
}

func TestCrewModelForConversations(t *testing.T) {
	list := []models.CrewModel{{ID: "stark"}, {ID: "schnell", UserChoice: true}, {ID: "kanal", UserChoice: true}}
	agent := models.CrewAgent{ModelID: "stark", VoiceModelID: "schnell"}
	pick := func(agent models.CrewAgent, own *models.CrewChannelAgent, spoken bool) string {
		model, _, _, _ := models.CrewModelFor(agent, own, spoken, list, models.CrewSettings{AgentModel: "kanal"})
		return model.ID
	}
	weg := agent
	weg.VoiceModelID = "weg"
	mine := models.CrewAgent{OwnerID: "ben", ModelID: "schnell", VoiceModelID: "stark"}
	got := []string{pick(agent, nil, false), pick(agent, nil, true), pick(agent, &models.CrewChannelAgent{ModelID: "kanal"}, true), pick(weg, nil, true), pick(mine, nil, true)}
	if strings.Join(got, " ") != "stark schnell kanal stark schnell" {
		t.Errorf("written, spoken, chosen for the channel, one that is gone, one a user may not have: %v", got)
	}
}

func TestOpenRouterAvoidsWhoeverKeepsRequests(t *testing.T) {
	var sent map[string]any
	broken := false
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/chat/completions":
			sent = nil
			json.NewDecoder(r.Body).Decode(&sent)
			w.Write([]byte("data: {\"choices\":[{\"finish_reason\":\"stop\",\"delta\":{\"content\":\"Ja\"}}]}\ndata: [DONE]\n"))
		case broken:
			w.WriteHeader(http.StatusServiceUnavailable)
		case r.URL.Path == "/models":
			w.Write([]byte(testModels))
		default:
			w.Write([]byte(testPrivate))
		}
	}))
	defer server.Close()
	ask := func(router *OpenRouter, req LLMRequest) string {
		if _, err := router.Stream(context.Background(), req, func(string) {}); err != nil {
			t.Fatal(err)
		}
		return fmt.Sprint(sent["provider"].(map[string]any)["ignore"])
	}
	router := &OpenRouter{key: "k", base: server.URL, client: server.Client()}
	for _, c := range []struct {
		req  LLMRequest
		want string
	}{
		{LLMRequest{Model: "a/stark", LLMVia: LLMVia{ZDROnly: true}}, "[merkt merkt/schnell]"},
		{LLMRequest{Model: "b/klein", Fallback: "a/stark", LLMVia: LLMVia{ZDROnly: true}}, "[merkt merkt/schnell]"},
		{LLMRequest{Model: "b/klein", LLMVia: LLMVia{ZDROnly: true}}, "<nil>"},
		{LLMRequest{Model: "a/stark"}, "<nil>"},
	} {
		if got := ask(router, c.req); got != c.want {
			t.Errorf("%s with %q avoids %s, want %s", c.req.Model, c.req.Fallback, got, c.want)
		}
	}
	// Not knowing is no excuse
	broken = true
	if got := ask(&OpenRouter{key: "k", base: server.URL, client: server.Client()}, LLMRequest{Model: "a/stark", LLMVia: LLMVia{ZDROnly: true}}); got != "[openai google-vertex azure]" {
		t.Errorf("without the list it avoids %s", got)
	}
}
