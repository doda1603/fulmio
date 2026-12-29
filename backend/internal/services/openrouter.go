package services

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"maps"
	"math"
	"net/http"
	"net/url"
	"os"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"fulmio/backend/internal/models"
)

const (
	openRouterURL = "https://openrouter.ai/api/v1"
	// Between two pieces of an answer. OpenRouter sends comments while a model thinks.
	llmIdleTimeout = 90 * time.Second
	llmMaxAnswer   = 64 << 10
	// Room for thinking in front of the answer, some models use it up otherwise
	llmThinkTokens  = 1000
	llmSearchPrice  = 0.005 // Parallel, per search
	llmMaxSearches  = 3
	llmMaxToolCalls = 8
	llmModelsMaxAge = time.Hour
)

// OpenRouter talks to language models of many providers with one key. Without
// OPENROUTER_API_KEY the agents of Crew stay silent and say why.
type OpenRouter struct {
	key    string
	base   string
	client *http.Client

	mu       sync.Mutex
	catalog  []models.CrewModel
	loadedAt time.Time
	// keepers: per model the providers that may keep what they are asked
	keepers map[string][]string
}

// llmKeepers are the providers that keep requests of at least some models. They
// are avoided as long as it is not known which ones.
var llmKeepers = []string{"openai", "google-vertex", "azure"}

func NewOpenRouter() *OpenRouter {
	return &OpenRouter{key: strings.TrimSpace(os.Getenv("OPENROUTER_API_KEY")), base: openRouterURL, client: &http.Client{}}
}

func (o *OpenRouter) Ready() bool { return o.key != "" }

func (o *OpenRouter) keyFor(via LLMVia) (string, error) {
	if via.Key != "" {
		return via.Key, nil
	}
	if o.key == "" {
		return "", ErrLLMNoKey
	}
	return o.key, nil
}

// LLMPart is text or an image (data URL) of a message.
type LLMPart struct {
	Text  string
	Image string
}

type LLMMessage struct {
	Role  string
	Parts []LLMPart
	// An answer that reached for tools, with what the model thought meanwhile.
	// Without the thoughts it forgets its web search and pays for it again.
	ToolCalls []LLMToolCall
	Reasoning []json.RawMessage
	// ToolCallID says which call a message of the role "tool" answers
	ToolCallID string
}

// LLMTool is something the model can ask this server to do.
type LLMTool struct {
	Name, About string
	Schema      json.RawMessage
}

type LLMToolCall struct {
	ID, Name, Arguments string
}

func (t LLMTool) MarshalJSON() ([]byte, error) {
	return json.Marshal(map[string]any{"type": "function", "function": map[string]any{"name": t.Name, "description": t.About, "parameters": t.Schema}})
}

func (c LLMToolCall) MarshalJSON() ([]byte, error) {
	arguments := c.Arguments
	if !json.Valid([]byte(arguments)) {
		arguments = "{}"
	}
	return json.Marshal(map[string]any{"id": c.ID, "type": "function", "function": map[string]string{"name": c.Name, "arguments": arguments}})
}

func (m LLMMessage) MarshalJSON() ([]byte, error) {
	type part struct {
		Type  string            `json:"type"`
		Text  string            `json:"text,omitempty"`
		Image map[string]string `json:"image_url,omitempty"`
	}
	if len(m.ToolCalls) > 0 {
		message := map[string]any{"role": m.Role, "tool_calls": m.ToolCalls, "content": nil}
		if len(m.Parts) > 0 && m.Parts[0].Text != "" {
			message["content"] = m.Parts[0].Text
		}
		if len(m.Reasoning) > 0 {
			message["reasoning_details"] = m.Reasoning
		}
		return json.Marshal(message)
	}
	if m.ToolCallID != "" {
		return json.Marshal(map[string]string{"role": m.Role, "tool_call_id": m.ToolCallID, "content": m.Parts[0].Text})
	}
	if len(m.Parts) == 1 && m.Parts[0].Image == "" {
		return json.Marshal(map[string]string{"role": m.Role, "content": m.Parts[0].Text})
	}
	parts := make([]part, 0, len(m.Parts))
	for _, p := range m.Parts {
		if p.Image != "" {
			parts = append(parts, part{Type: "image_url", Image: map[string]string{"url": p.Image}})
		} else {
			parts = append(parts, part{Type: "text", Text: p.Text})
		}
	}
	return json.Marshal(map[string]any{"role": m.Role, "content": parts})
}

// LLMVia says on whose account something is asked, and which providers may see it.
type LLMVia struct {
	// Key of a server, empty for the one from the environment
	Key string
	// ZDROnly uses only providers that store nothing after answering
	ZDROnly bool
}

type LLMRequest struct {
	LLMVia
	Model     string
	Fallback  string
	Messages  []LLMMessage
	MaxTokens int
	Internet  bool
	Tools     []LLMTool
	// LastWord: no tool any more, the model has to answer
	LastWord bool
	avoid    []string
}

type LLMResult struct {
	Text             string
	Model            string
	Cost             float64 // dollars, as billed. 0 if the answer was cut off
	PromptTokens     int
	CompletionTokens int
	Searches         int
	Sources          models.CrewSources
	CutOff           bool // reached the longest answer
	ToolCalls        []LLMToolCall
	Reasoning        []json.RawMessage
}

// LLMError is an answer of OpenRouter that is none. Its text stays in the log.
type LLMError struct {
	Status  int
	Message string
}

func (e *LLMError) Error() string { return fmt.Sprintf("openrouter %d: %s", e.Status, e.Message) }

var ErrLLMNoKey = errors.New("openrouter: no key")

func (o *OpenRouter) body(req LLMRequest) ([]byte, error) {
	body := map[string]any{
		"model":      req.Model,
		"messages":   req.Messages,
		"max_tokens": req.MaxTokens + llmThinkTokens,
		"stream":     true,
		"reasoning":  map[string]string{"effort": "low"},
		"provider":   map[string]any{"data_collection": "deny"},
	}
	if req.Fallback != "" && req.Fallback != req.Model {
		body["models"] = []string{req.Model, req.Fallback}
	}
	if req.ZDROnly {
		body["provider"] = llmPrivate(req.avoid)
	}
	tools := []any{}
	for _, tool := range req.Tools {
		tools = append(tools, tool)
	}
	if req.Internet {
		// One engine for all models: the ones of the providers cost up to ten times as much
		tools = append(tools, map[string]any{"type": "openrouter:web_search", "parameters": map[string]any{
			"engine": "parallel", "max_results": 5, "max_uses": llmMaxSearches, "max_total_results": 12,
		}})
		body["max_tool_calls"] = llmMaxSearches + 1 + len(req.Tools)
	}
	if len(tools) > 0 {
		body["tools"] = tools
		if req.LastWord {
			body["tool_choice"] = "none"
		}
	}
	return json.Marshal(body)
}

type llmChunk struct {
	Model string `json:"model"`
	Error *struct {
		Code    json.RawMessage `json:"code"`
		Message string          `json:"message"`
	} `json:"error"`
	Choices []struct {
		FinishReason string `json:"finish_reason"`
		Delta        struct {
			Content   string            `json:"content"`
			Reasoning []json.RawMessage `json:"reasoning_details"`
			ToolCalls []struct {
				Index    int    `json:"index"`
				ID       string `json:"id"`
				Function struct {
					Name      string `json:"name"`
					Arguments string `json:"arguments"`
				} `json:"function"`
			} `json:"tool_calls"`
			Annotations []struct {
				Citation struct {
					URL   string `json:"url"`
					Title string `json:"title"`
				} `json:"url_citation"`
			} `json:"annotations"`
		} `json:"delta"`
	} `json:"choices"`
	Usage *struct {
		PromptTokens     int     `json:"prompt_tokens"`
		CompletionTokens int     `json:"completion_tokens"`
		Cost             float64 `json:"cost"`
		ServerTools      struct {
			Searches int `json:"web_search_requests"`
		} `json:"server_tool_use_details"`
	} `json:"usage"`
}

// llmPrivate asks for providers that store nothing. With zdr alone the settings
// of the account decide whether "safety retention" is fine, and that lets a
// provider keep every request. So those are left out by name.
func llmPrivate(avoid []string) map[string]any {
	provider := map[string]any{"data_collection": "deny", "zdr": true}
	if len(avoid) > 0 {
		provider["ignore"] = avoid
	}
	return provider
}

// avoid names the providers that would keep a request to one of the models. With
// a second model as a substitute both lists count: rather no answer than a
// stored question.
func (o *OpenRouter) avoid(ctx context.Context, ids ...string) []string {
	known := func() map[string][]string {
		o.mu.Lock()
		defer o.mu.Unlock()
		return o.keepers
	}
	keepers := known()
	if keepers == nil {
		if _, err := o.Catalog(ctx); err != nil {
			log.Printf("crew models: %v", err)
		}
		keepers = known()
	}
	if keepers == nil {
		return llmKeepers
	}
	list := []string{}
	for _, id := range ids {
		for _, provider := range keepers[id] {
			if !slices.Contains(list, provider) {
				list = append(list, provider)
			}
		}
	}
	return list
}

// Stream asks a model and hands on the answer piece by piece. If ctx ends, the
// result holds what had arrived until then.
func (o *OpenRouter) Stream(ctx context.Context, req LLMRequest, onText func(piece string)) (LLMResult, error) {
	key, err := o.keyFor(req.LLMVia)
	if err != nil {
		return LLMResult{}, err
	}
	if req.ZDROnly {
		req.avoid = o.avoid(ctx, req.Model, req.Fallback)
	}
	data, err := o.body(req)
	if err != nil {
		return LLMResult{}, err
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	idle := time.AfterFunc(llmIdleTimeout, cancel)
	defer idle.Stop()

	post, err := http.NewRequestWithContext(ctx, http.MethodPost, o.base+"/chat/completions", bytes.NewReader(data))
	if err != nil {
		return LLMResult{}, err
	}
	post.Header.Set("Authorization", "Bearer "+key)
	post.Header.Set("Content-Type", "application/json")
	response, err := o.client.Do(post)
	if err != nil {
		return LLMResult{}, err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return LLMResult{}, llmFailure(response)
	}
	return readLLMStream(response.Body, func() { idle.Reset(llmIdleTimeout) }, onText)
}

func llmFailure(response *http.Response) error {
	raw, _ := io.ReadAll(io.LimitReader(response.Body, 4<<10))
	var answer struct {
		Error struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if json.Unmarshal(raw, &answer) != nil || answer.Error.Message == "" {
		answer.Error.Message = string(raw)
	}
	return &LLMError{Status: response.StatusCode, Message: models.CrewPreview(answer.Error.Message, 300)}
}

func readLLMStream(body io.Reader, alive func(), onText func(string)) (LLMResult, error) {
	var result LLMResult
	var text strings.Builder
	calls := map[int]*LLMToolCall{}
	finish := func(err error) (LLMResult, error) {
		result.Text = text.String()
		for _, i := range slices.Sorted(maps.Keys(calls)) {
			result.ToolCalls = append(result.ToolCalls, *calls[i])
		}
		return result, err
	}
	reader := bufio.NewReaderSize(body, 32<<10)
	ended := false
	for {
		line, err := reader.ReadString('\n')
		alive()
		data, isData := strings.CutPrefix(strings.TrimSpace(line), "data:")
		data = strings.TrimSpace(data)
		if isData && data == "[DONE]" {
			return finish(nil)
		}
		// Lines that start with a colon are signs of life, not data
		if isData && data != "" {
			var chunk llmChunk
			if json.Unmarshal([]byte(data), &chunk) == nil {
				if chunk.Error != nil {
					status, _ := strconv.Atoi(strings.Trim(string(chunk.Error.Code), `"`))
					return finish(&LLMError{Status: status, Message: models.CrewPreview(chunk.Error.Message, 300)})
				}
				if chunk.Model != "" {
					result.Model = chunk.Model
				}
				for _, choice := range chunk.Choices {
					if choice.FinishReason != "" {
						ended, result.CutOff = true, choice.FinishReason == "length"
					}
					for _, piece := range choice.Delta.ToolCalls {
						call := calls[piece.Index]
						if call == nil {
							if len(calls) >= llmMaxToolCalls {
								continue
							}
							call = &LLMToolCall{}
							calls[piece.Index] = call
						}
						if piece.ID != "" {
							call.ID = piece.ID
						}
						if piece.Function.Name != "" {
							call.Name = piece.Function.Name
						}
						if len(call.Arguments) < llmMaxAnswer {
							call.Arguments += piece.Function.Arguments
						}
					}
					for _, thought := range choice.Delta.Reasoning {
						result.Reasoning = joinThoughts(result.Reasoning, thought)
					}
					for _, a := range choice.Delta.Annotations {
						result.Sources = addSource(result.Sources, a.Citation.URL, a.Citation.Title)
					}
					if piece := choice.Delta.Content; piece != "" && text.Len() < llmMaxAnswer {
						text.WriteString(piece)
						onText(piece)
					}
				}
				if chunk.Usage != nil {
					result.Cost = chunk.Usage.Cost
					result.PromptTokens, result.CompletionTokens = chunk.Usage.PromptTokens, chunk.Usage.CompletionTokens
					result.Searches = chunk.Usage.ServerTools.Searches
				}
			}
		}
		if errors.Is(err, io.EOF) {
			if ended {
				return finish(nil)
			}
			return finish(io.ErrUnexpectedEOF)
		}
		if err != nil {
			return finish(err)
		}
	}
}

// joinThoughts puts the pieces of a thought together again: the provider only
// accepts it back as a whole, with its signature.
func joinThoughts(thoughts []json.RawMessage, piece json.RawMessage) []json.RawMessage {
	var next map[string]any
	if json.Unmarshal(piece, &next) != nil {
		return thoughts
	}
	if n := len(thoughts); n > 0 {
		var last map[string]any
		if json.Unmarshal(thoughts[n-1], &last) == nil && last["type"] == next["type"] && last["index"] == next["index"] && last["type"] != "reasoning.encrypted" {
			for field, value := range next {
				before, isText := last[field].(string)
				if more, ok := value.(string); ok && isText && (field == "text" || field == "summary" || field == "signature") {
					value = before + more
				}
				if value != nil {
					last[field] = value
				}
			}
			if whole, err := json.Marshal(last); err == nil {
				thoughts[n-1] = whole
			}
			return thoughts
		}
	}
	return append(thoughts, piece)
}

const maxCrewSources = 6

// addSource keeps web pages once each. Anything that is no web address is dropped.
func addSource(sources models.CrewSources, address, title string) models.CrewSources {
	parsed, err := url.Parse(address)
	if err != nil || (parsed.Scheme != "https" && parsed.Scheme != "http") || parsed.Host == "" || len(address) > 1000 {
		return sources
	}
	if len(sources) >= maxCrewSources || slices.ContainsFunc(sources, func(s models.CrewSource) bool { return s.URL == address }) {
		return sources
	}
	return append(sources, models.CrewSource{URL: address, Title: models.CrewPreview(title, 120)})
}

// Catalog lists the text models of OpenRouter that can use tools, an hour old at most.
func (o *OpenRouter) Catalog(ctx context.Context) ([]models.CrewModel, error) {
	o.mu.Lock()
	defer o.mu.Unlock()
	if len(o.catalog) > 0 && time.Since(o.loadedAt) < llmModelsMaxAge {
		return o.catalog, nil
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	var list llmCatalog
	if err := o.get(ctx, "/models", &list); err != nil {
		return nil, err
	}
	// Who stores nothing and what they take. Without this list
	// there are still models to choose from, only with fewer facts.
	var private llmEndpoints
	if err := o.get(ctx, "/endpoints/zdr", &private); err != nil {
		log.Printf("crew models: %v", err)
	} else if len(private.Data) > 0 {
		o.keepers = private.keepers()
	}
	o.catalog, o.loadedAt = crewCatalog(list, private), time.Now()
	return o.catalog, nil
}

func (o *OpenRouter) get(ctx context.Context, path string, into any) error {
	return o.getWith(ctx, o.key, path, into)
}

func (o *OpenRouter) getWith(ctx context.Context, key, path string, into any) error {
	get, err := http.NewRequestWithContext(ctx, http.MethodGet, o.base+path, nil)
	if err != nil {
		return err
	}
	if key != "" {
		get.Header.Set("Authorization", "Bearer "+key)
	}
	response, err := o.client.Do(get)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return llmFailure(response)
	}
	return json.NewDecoder(io.LimitReader(response.Body, 12<<20)).Decode(into)
}

type llmPricing struct {
	Prompt     string `json:"prompt"`
	Completion string `json:"completion"`
}

func (p llmPricing) read() (prompt, completion float64, ok bool) {
	prompt, promptErr := strconv.ParseFloat(p.Prompt, 64)
	completion, completionErr := strconv.ParseFloat(p.Completion, 64)
	return prompt, completion, promptErr == nil && completionErr == nil && prompt >= 0 && completion >= 0
}

type llmCatalog struct {
	Data []struct {
		ID            string `json:"id"`
		Name          string `json:"name"`
		ContextLength int    `json:"context_length"`
		Architecture  struct {
			Input  []string `json:"input_modalities"`
			Output []string `json:"output_modalities"`
		} `json:"architecture"`
		Pricing    llmPricing `json:"pricing"`
		Parameters []string   `json:"supported_parameters"`
		Expires    string     `json:"expiration_date"`
		Benchmarks struct {
			Analysis struct {
				Intelligence float64 `json:"intelligence_index"`
			} `json:"artificial_analysis"`
		} `json:"benchmarks"`
	} `json:"data"`
}

type llmEndpoints struct {
	Data []struct {
		Model      string     `json:"model_id"`
		Pricing    llmPricing `json:"pricing"`
		Parameters []string   `json:"supported_parameters"`
		// Tier: faster or cheaper queues that a request has to ask for. Crew does not.
		Tier string `json:"service_tier"`
		Tag  string `json:"tag"`
		// Keeps: "safety retention", the provider may store any request to look for abuse
		Keeps bool `json:"safety_retention"`
		Work  map[string]struct {
			Requests float64 `json:"request_count"`
		} `json:"perf_last_30m_by_workload"`
	} `json:"data"`
}

// keepers lists the providers to avoid, for every model.
func (l llmEndpoints) keepers() map[string][]string {
	keepers := map[string][]string{}
	for _, e := range l.Data {
		if e.Keeps && e.Tag != "" && !slices.Contains(keepers[e.Model], e.Tag) {
			keepers[e.Model] = append(keepers[e.Model], e.Tag)
		}
	}
	return keepers
}

// crewCatalog puts together what is known about the models agents can work with.
func crewCatalog(list llmCatalog, private llmEndpoints) []models.CrewModel {
	quiet := map[string][]llmOffer{}
	for _, e := range private.Data {
		prompt, completion, ok := e.Pricing.read()
		if !ok || e.Keeps || e.Tier != "" || !slices.Contains(e.Parameters, "tools") {
			continue
		}
		offer := llmOffer{prompt: prompt, completion: completion, requests: 1}
		for _, work := range e.Work {
			offer.requests += work.Requests
		}
		quiet[e.Model] = append(quiet[e.Model], offer)
	}
	catalog := make([]models.CrewModel, 0, len(list.Data))
	top := 0
	for _, m := range list.Data {
		prompt, completion, ok := m.Pricing.read()
		// Variants (:batch, :free) behave differently, ~names move to other models by themselves
		if !ok || strings.ContainsAny(m.ID, ":~") || !slices.Contains(m.Architecture.Output, "text") || !slices.Contains(m.Parameters, "tools") {
			continue
		}
		model := models.CrewModel{ID: m.ID, Name: models.CrewPreview(m.Name, 160), PromptPrice: prompt, CompletionPrice: completion,
			ContextLength: m.ContextLength, Images: slices.Contains(m.Architecture.Input, "image"), Score: int(math.Round(m.Benchmarks.Analysis.Intelligence))}
		if len(m.Expires) >= len(time.DateOnly) {
			model.Expires = m.Expires[:len(time.DateOnly)]
		}
		if offers := quiet[m.ID]; len(offers) > 0 {
			model.Private = true
			model.PromptPrice, model.CompletionPrice = usualPrice(offers)
			top = max(top, model.Score)
		}
		catalog = append(catalog, model)
	}
	for i := range catalog {
		catalog[i].TopScore = max(top, catalog[i].Score)
	}
	slices.SortFunc(catalog, func(a, b models.CrewModel) int { return strings.Compare(a.Name, b.Name) })
	return catalog
}

// llmOffer is what one provider takes for a model and how many requests went
// there lately.
type llmOffer struct{ prompt, completion, requests float64 }

// usualPrice is what somebody pays who leaves the provider to OpenRouter, as
// Crew does. Prices of open models differ by a factor of ten, so neither the
// cheapest nor the middle one tells what an answer costs: every provider counts
// by the requests that really went there.
func usualPrice(offers []llmOffer) (prompt, completion float64) {
	requests := 0.0
	for _, o := range offers {
		requests += o.requests
		prompt += o.requests * o.prompt
		completion += o.requests * o.completion
	}
	return prompt / requests, completion / requests
}
