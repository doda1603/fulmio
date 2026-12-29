package services

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"

	"fulmio/backend/internal/i18n"
	"fulmio/backend/internal/models"
	"fulmio/backend/internal/safe"
)

// Speech for the agents in voice channels: what somebody says to one becomes
// text, what it answers becomes sound. Both models are fixed, they were tried
// with German and are offered by providers that store nothing (December 2026).
const (
	crewHearModel  = "cohere/transcribe-2"
	crewHearSecond = "mistralai/voxtral-mini-transcribe-3-1"
	crewHearPrice  = 0.0025 / 60 // dollars per second, that of the dearer one
	crewSpeakModel = "microsoft/mai-voice-2.1-flash"
	crewSpeakPrice = 0.000015 // dollars per character

	// What the devices send: 16 bit, one channel
	CrewWavRate    = 16000
	CrewWavSeconds = 31

	crewSpeechMax     = 1200 // characters that are read aloud, the rest stands in the channel
	crewSpeechTokens  = 500  // for a spoken answer
	crewSpeechTimeout = 20 * time.Second
	crewClipLife      = 2 * time.Minute
	crewClipsMax      = 16 << 20
	crewClipMax       = 3 << 20
)

var (
	ErrCrewNothingHeard = errors.New("crew: nothing understood")
	ErrCrewBadSound     = errors.New("crew: no usable recording")
)

// CrewWavLength checks a recording and says how many seconds it has.
func CrewWavLength(wav []byte) (float64, error) {
	if len(wav) < 44 || string(wav[:4]) != "RIFF" || string(wav[8:16]) != "WAVEfmt " || string(wav[36:40]) != "data" {
		return 0, ErrCrewBadSound
	}
	le := binary.LittleEndian
	format, channels, rate, bits := le.Uint16(wav[20:]), le.Uint16(wav[22:]), le.Uint32(wav[24:]), le.Uint16(wav[34:])
	seconds := float64(len(wav)-44) / (2 * CrewWavRate)
	if format != 1 || channels != 1 || rate != CrewWavRate || bits != 16 || seconds < 0.2 || seconds > CrewWavSeconds {
		return 0, ErrCrewBadSound
	}
	return seconds, nil
}

func (o *OpenRouter) post(ctx context.Context, path string, body map[string]any, via LLMVia) (*http.Response, error) {
	key, err := o.keyFor(via)
	if err != nil {
		return nil, err
	}
	provider := map[string]any{"data_collection": "deny"}
	if via.ZDROnly {
		model, _ := body["model"].(string)
		provider = llmPrivate(o.avoid(ctx, model))
	}
	body["provider"] = provider
	data, err := json.Marshal(body)
	if err != nil {
		return nil, err
	}
	post, err := http.NewRequestWithContext(ctx, http.MethodPost, o.base+path, bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	post.Header.Set("Authorization", "Bearer "+key)
	post.Header.Set("Content-Type", "application/json")
	response, err := o.client.Do(post)
	if err != nil {
		return nil, err
	}
	if response.StatusCode != http.StatusOK {
		defer response.Body.Close()
		return nil, llmFailure(response)
	}
	return response, nil
}

// Transcribe writes down a recording. If the first model fails, a second one tries.
func (o *OpenRouter) Transcribe(ctx context.Context, via LLMVia, wav []byte) (text string, cost float64, err error) {
	sound := map[string]string{"data": base64.StdEncoding.EncodeToString(wav), "format": "wav"}
	for _, model := range []string{crewHearModel, crewHearSecond} {
		text, cost, err = o.transcribe(ctx, via, model, sound)
		if err == nil || ctx.Err() != nil || errors.Is(err, ErrLLMNoKey) {
			return text, cost, err
		}
		log.Printf("crew hearing with %s: %v", model, err)
	}
	return text, cost, err
}

func (o *OpenRouter) transcribe(ctx context.Context, via LLMVia, model string, sound map[string]string) (string, float64, error) {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	response, err := o.post(ctx, "/audio/transcriptions", map[string]any{"model": model, "input_audio": sound, "language": "de"}, via)
	if err != nil {
		return "", 0, err
	}
	defer response.Body.Close()
	var answer struct {
		Text  string `json:"text"`
		Usage struct {
			Cost float64 `json:"cost"`
		} `json:"usage"`
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, 1<<20)).Decode(&answer); err != nil {
		return "", 0, err
	}
	return strings.TrimSpace(answer.Text), answer.Usage.Cost, nil
}

// Speak reads a sentence aloud and returns it as MP3.
func (o *OpenRouter) Speak(ctx context.Context, via LLMVia, text, voice string) ([]byte, error) {
	known, ok := models.CrewVoiceNamed(voice)
	if !ok {
		return nil, ErrCrewBadSound
	}
	ctx, cancel := context.WithTimeout(ctx, crewSpeechTimeout)
	defer cancel()
	response, err := o.post(ctx, "/audio/speech", map[string]any{"model": crewSpeakModel, "input": text, "voice": known.Provider, "response_format": "mp3"}, via)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	sound, err := io.ReadAll(io.LimitReader(response.Body, crewClipMax+1))
	if err == nil && (len(sound) == 0 || len(sound) > crewClipMax) {
		err = ErrCrewBadSound
	}
	return sound, err
}

func crewSpeechCost(text string) float64 {
	return float64(utf8.RuneCountInString(text)) * crewSpeakPrice
}

// crewClips keeps what agents have just said until the devices have fetched it.
type crewClips struct {
	mu   sync.Mutex
	list []crewClip // oldest first
	size int
}

type crewClip struct {
	id, channelID string
	sound         []byte
	at            time.Time
}

func (c *crewClips) put(channelID string, sound []byte, now time.Time) string {
	c.mu.Lock()
	defer c.mu.Unlock()
	clip := crewClip{id: uuid.New().String(), channelID: channelID, sound: sound, at: now}
	c.list, c.size = append(c.list, clip), c.size+len(sound)
	for len(c.list) > 1 && (c.size > crewClipsMax || now.Sub(c.list[0].at) > crewClipLife) {
		c.size -= len(c.list[0].sound)
		c.list[0].sound = nil
		c.list = c.list[1:]
	}
	return clip.id
}

func (c *crewClips) get(id string) (crewClip, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, clip := range c.list {
		if clip.id == id {
			return clip, true
		}
	}
	return crewClip{}, false
}

var (
	speechCode   = regexp.MustCompile("(?s)```.*?(```|$)")
	speechLink   = regexp.MustCompile(`\[([^\]\n]+)\]\([^)\s]*\)`)
	speechURL    = regexp.MustCompile(`https?://\S+`)
	speechMarks  = regexp.MustCompile("[*_`~]+")
	speechStarts = regexp.MustCompile(`(?m)^\s*(#{1,6}|[-•>]|\d+[.)])\s+`)
	// The voice refuses a sentence with some of these, and nobody can hear them
	speechSigns  = regexp.MustCompile(`[\[\]{}<>|\\#^@]+`)
	speechSpaces = regexp.MustCompile(`\s+`)
)

// speakable takes out of a piece of text what cannot be said.
func speakable(text string) string {
	text = speechCode.ReplaceAllString(text, " ")
	text = speechLink.ReplaceAllString(text, "$1")
	text = speechURL.ReplaceAllString(text, " ")
	text = speechStarts.ReplaceAllString(text, "")
	text = speechMarks.ReplaceAllString(text, "")
	text = speechSigns.ReplaceAllString(text, " ")
	text = strings.Map(func(r rune) rune {
		if unicode.Is(unicode.So, r) || unicode.Is(unicode.Sk, r) || r == '\u200d' || r == '\ufe0f' {
			return -1
		}
		return r
	}, text)
	text = strings.TrimSpace(speechSpaces.ReplaceAllString(text, " "))
	if !strings.ContainsFunc(text, func(r rune) bool { return unicode.IsLetter(r) || unicode.IsDigit(r) }) {
		return ""
	}
	return text
}

var speechShort = map[string]bool{"ca": true, "bzw": true, "usw": true, "evtl": true, "ggf": true, "inkl": true, "max": true, "min": true, "nr": true, "str": true,
	"dr": true, "prof": true, "hr": true, "fr": true, "st": true, "vgl": true, "abs": true, "tel": true, "sog": true, "etc": true, "mio": true, "mrd": true}

// nextSentence cuts the first whole sentence off a text that is still growing.
// Short ones stay together with the next, except at the very beginning.
func nextSentence(text string, first bool) (sentence, rest string, ok bool) {
	least := 60
	if first {
		least = 8 // "Hallo Ben!" is out while the rest is still being thought up
	}
	runes := []rune(text)
	for i, r := range runes {
		if i+1 >= len(runes) || i+1 < least {
			continue
		}
		next := runes[i+1]
		switch {
		case r == '\n':
		case (r == '!' || r == '?' || r == '…' || r == ':') && unicode.IsSpace(next):
		case r == '.' && unicode.IsSpace(next):
			start := i
			for start > 0 && (unicode.IsLetter(runes[start-1]) || unicode.IsDigit(runes[start-1])) {
				start--
			}
			word := strings.ToLower(string(runes[start:i]))
			// "3. Januar", "z. B." and "ca. 5" go on
			if word == "" || unicode.IsDigit([]rune(word)[0]) || utf8.RuneCountInString(word) == 1 || speechShort[word] {
				continue
			}
		default:
			continue
		}
		return string(runes[:i+1]), string(runes[i+1:]), true
	}
	return "", text, false
}

// crewSpeechEvent brings a piece of what an agent says to the devices in the
// conversation. The last one has no clip.
type crewSpeechEvent struct {
	Type    string `json:"t"`
	Action  string `json:"a"` // speech, hush
	Channel string `json:"channel"`
	Run     string `json:"run"`
	Agent   string `json:"agent,omitempty"`
	Clip    string `json:"clip,omitempty"`
	Last    bool   `json:"last,omitempty"`
	// As in crewAgentEvent
	Problem  string            `json:"problem,omitempty"`
	Problems map[string]string `json:"problems,omitempty"`
}

// crewSpeaker turns an answer into sound while it is being written: every
// sentence goes out as soon as it is whole, two are made at the same time.
type crewSpeaker struct {
	ctx    context.Context
	engine *CrewEngine
	run    models.CrewRun
	voice  string
	via    LLMVia
	// clean takes off what a model puts in front of its answer
	clean func(first string) string

	pending string
	said    int
	cost    float64 // of what was really spoken, known after deliver
	parts   chan chan crewSpoken
	slots   chan struct{}
	done    chan struct{}
}

type crewSpoken struct {
	sound []byte
	cost  float64
	err   error
}

func (e *CrewEngine) newSpeaker(ctx context.Context, run models.CrewRun, voice string, via LLMVia) *crewSpeaker {
	s := &crewSpeaker{ctx: ctx, engine: e, run: run, voice: voice, via: via, clean: strings.TrimSpace, parts: make(chan chan crewSpoken, 200), slots: make(chan struct{}, 2), done: make(chan struct{})}
	safe.Go("crew speaker", func() {
		defer close(s.done)
		safe.Func("crew speaker", s.deliver)
	})
	return s
}

func (s *crewSpeaker) add(piece string) {
	s.pending += piece
	// Code is not read aloud. While its end has not come, everything waits.
	if n := strings.Count(s.pending, "```"); n > 0 && n%2 == 0 {
		s.pending = speechCode.ReplaceAllString(s.pending, "\n")
	}
	for strings.Count(s.pending, "```")%2 == 0 {
		sentence, rest, ok := nextSentence(s.pending, s.said == 0)
		if !ok {
			return
		}
		s.pending = rest
		s.say(sentence)
	}
}

func (s *crewSpeaker) say(text string) {
	if s.said == 0 {
		text = s.clean(text)
	}
	text = speakable(text)
	length := utf8.RuneCountInString(text)
	if length == 0 || s.said >= crewSpeechMax {
		return
	}
	s.said += length
	if s.said > crewSpeechMax {
		text = "Der Rest steht im Kanal."
	}
	part := make(chan crewSpoken, 1)
	select {
	case s.parts <- part:
	default:
		return // far more sentences than an answer has
	}
	safe.Go("crew sentence", func() {
		var spoken crewSpoken
		spoken.err = safe.Do("crew sentence", func() (err error) {
			select {
			case s.slots <- struct{}{}:
				defer func() { <-s.slots }()
			case <-s.ctx.Done():
				return s.ctx.Err()
			}
			spoken.sound, err = s.engine.speech.Speak(s.ctx, s.via, text, s.voice)
			var refused *LLMError
			if errors.As(err, &refused) && s.ctx.Err() == nil {
				spoken.sound, err = s.engine.speech.Speak(s.ctx, s.via, text, s.voice)
			}
			if err == nil {
				spoken.cost = crewSpeechCost(text)
			}
			return err
		})
		part <- spoken
	})
}

// deliver hands the sentences on in their order, whichever was made first. One
// that fails is left out, the others are still worth hearing.
func (s *crewSpeaker) deliver() {
	last := crewSpeechEvent{Last: true}
	out := 0
	for part := range s.parts {
		spoken := <-part
		s.cost += spoken.cost
		if s.ctx.Err() != nil {
			continue
		}
		if spoken.err != nil {
			log.Printf("crew speech: %v", spoken.err)
			last.Problem = i18n.Mark("Ein Teil ließ sich nicht vorlesen, die ganze Antwort steht im Kanal.")
			continue
		}
		out++
		s.tell(crewSpeechEvent{Clip: s.engine.clips.put(s.run.ChannelID, spoken.sound, time.Now())})
	}
	if last.Problem != "" && out == 0 {
		last.Problem = i18n.Mark("Die Stimme ist gerade nicht zu erreichen, die Antwort steht im Kanal.")
	}
	last.Problems = i18n.All(last.Problem)
	s.tell(last)
}

func (s *crewSpeaker) tell(event crewSpeechEvent) {
	event.Type, event.Action, event.Channel, event.Run, event.Agent = "voice", "speech", s.run.ChannelID, s.run.ID, s.run.AgentID
	s.engine.voice.ToRoom(s.run.ChannelID, event)
}

// finish says what is left and waits until the last sentence is out.
func (s *crewSpeaker) finish() float64 {
	if s.ctx.Err() == nil {
		s.say(s.pending)
	}
	close(s.parts)
	<-s.done
	return s.cost
}

// Clip returns something an agent has just said, and where.
func (e *CrewEngine) Clip(id string) (sound []byte, channelID string, ok bool) {
	clip, ok := e.clips.get(id)
	return clip.sound, clip.channelID, ok
}

// Hush ends what an agent is saying on all devices of the conversation.
func (e *CrewEngine) Hush(channelID, runID string) {
	if e.voice != nil {
		e.voice.ToRoom(channelID, crewSpeechEvent{Type: "voice", Action: "hush", Channel: channelID, Run: runID})
	}
}
