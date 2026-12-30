package api

import (
	"context"
	"errors"
	"io"
	"log"
	"maps"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"fulmio/backend/internal/i18n"
	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
	"fulmio/backend/internal/safe"
	"fulmio/backend/internal/services"
)

// SetVoice connects the conversations in voice channels.
func (h *CrewHandler) SetVoice(voice *services.CrewVoice, ice *services.CrewICE) {
	h.voice, h.ice = voice, ice
	voice.OnChange(h.voiceChanged)
	voice.OnCall(h.callChanged)
	h.engine.SetVoice(voice, h.router)
}

type crewVoicePeople struct {
	Type    string                 `json:"t"`
	Action  string                 `json:"a"`
	Channel string                 `json:"channel"`
	People  []services.VoicePerson `json:"people"`
	// Age of the conversation in milliseconds, missing as long as a call only rings
	Age *int64 `json:"age_ms,omitempty"`
}

// voiceChanged shows everybody who sees the channel who is talking there.
func (h *CrewHandler) voiceChanged(channelID string, people []services.VoicePerson, age *int64) {
	event := crewVoicePeople{Type: "voice", Action: "people", Channel: channelID, People: people, Age: age}
	ids, err := h.repo.MemberIDs(channelID)
	if err != nil {
		log.Printf("crew voice: %v", err)
		return
	}
	h.hub.ToUsers(ids, event)
}

// callChanged writes a conversation down. Once it is over everybody gets to see
// the line it leaves, and whoever has missed a call hears of it.
func (h *CrewHandler) callChanged(call models.CrewCall) {
	if call.Ended.IsZero() {
		if err := h.repo.KeepCall(call); err != nil {
			log.Printf("crew calls: %v", err)
		}
		return
	}
	sent, err := h.repo.EndCall(call)
	if err != nil {
		// It is still open, so the watch finds it later
		log.Printf("crew calls: %v", err)
		return
	}
	if !sent.Fresh {
		return
	}
	h.announce(sent)
	if sent.Message.Body == models.CrewSystemMissed {
		h.pusher.Announce(sent)
	}
}

const crewCallsTick = time.Minute

// StartCallWatch keeps the calls in the database up to date, so that they
// survive a restart of the server.
func (h *CrewHandler) StartCallWatch(ctx context.Context) {
	safe.Go("crew calls", func() {
		ticker := time.NewTicker(crewCallsTick)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				safe.Func("crew calls", func() { h.voice.WatchCalls(h.repo, time.Now()) })
			}
		}
	})
}

// agesFor says how long the conversations of voicesFor have been going on.
func (h *CrewHandler) agesFor(voices map[string][]services.VoicePerson) map[string]int64 {
	ages := h.voice.Ages()
	maps.DeleteFunc(ages, func(id string, _ int64) bool { return len(voices[id]) == 0 })
	return ages
}

// voicesFor lists the conversations in the channels an account can see.
func (h *CrewHandler) voicesFor(channels []models.CrewChannelView) map[string][]services.VoicePerson {
	all, mine := h.voice.All(), map[string][]services.VoicePerson{}
	for _, channel := range channels {
		if people := all[channel.ID]; len(people) > 0 {
			mine[channel.ID] = people
		}
	}
	return mine
}

type crewVoiceRefusal struct {
	Type    string `json:"t"`
	Action  string `json:"a"`
	Channel string `json:"channel"`
	Problem string `json:"problem"`
	// What did not fit, for blocked: camera or screen
	What string `json:"what,omitempty"`
}

// voiceFrame handles what a device says about a conversation. Only members
// talk, also the superadmin: nobody listens without being seen.
func (h *CrewHandler) voiceFrame(client *services.CrewClient, user *models.User, frame crewFrame) {
	say := i18n.In(user.Language)
	switch frame.Action {
	case "join":
		refuse := func(problem string) {
			h.hub.ToClient(client, crewVoiceRefusal{Type: "voice", Action: "refused", Channel: frame.Channel, Problem: problem})
		}
		if _, err := uuid.Parse(frame.ID); err != nil {
			refuse(say("Die Anfrage ist unvollständig"))
			return
		}
		access, err := h.repo.Access(frame.Channel, user.ID)
		if err != nil || !access.Member || !models.CrewTalks(access.Channel.Kind) {
			refuse(say("Hier kannst du gerade nicht mitreden"))
			return
		}
		if access.Channel.Kind == models.CrewKindDirect {
			if blocked, err := h.repo.PairBlocked(access.Channel.ID); err != nil || blocked {
				refuse(say("Zwischen euch gehen gerade keine Anrufe"))
				return
			}
		}
		var left *models.CrewCall
		if !h.voice.Going(frame.Channel) {
			if left, err = h.repo.OpenCall(frame.Channel, time.Now()); err != nil {
				log.Printf("crew calls: %v", err) // then it only begins to count anew
			}
		}
		first, err := h.voice.Join(client, frame.Channel, services.VoicePerson{ID: frame.ID, UserID: user.ID, Username: user.Username, Muted: frame.Muted, Camera: frame.Camera, Screen: frame.Screen,
			Pair: access.Channel.Kind == models.CrewKindDirect}, left)
		if errors.Is(err, services.ErrVoiceFull) {
			refuse(say("Hier reden schon acht Leute, mehr gehen nicht"))
			return
		}
		if first {
			h.ring(access.Channel, user)
		}
	case "leave":
		h.voice.Leave(client, frame.Channel, frame.ID)
	case "mute":
		h.voice.Mute(client, frame.Channel, frame.ID, frame.Muted)
	case "show":
		camera, screen, err := h.voice.Show(client, frame.Channel, frame.ID, frame.Camera, frame.Screen)
		if err != nil {
			return
		}
		block := func(what, problem string) {
			h.hub.ToClient(client, crewVoiceRefusal{Type: "voice", Action: "blocked", Channel: frame.Channel, What: what, Problem: problem})
		}
		if frame.Camera && !camera {
			block("camera", say("Es sind schon vier Kameras an, mehr gehen nicht"))
		}
		if frame.Screen && !screen {
			block("screen", say("Es teilt schon jemand den Bildschirm"))
		}
	case "signal":
		// A device that has just left still gets signals, that is no error
		_ = h.voice.Signal(client, frame.Channel, frame.ID, frame.To, frame.Data)
	}
}

// ring tells the others that a conversation has begun.
func (h *CrewHandler) ring(channel models.CrewChannel, caller *models.User) {
	safe.Go("crew voice ring", func() {
		members, err := h.repo.Readers(channel.ID)
		if err != nil {
			log.Printf("crew voice: %v", err)
			return
		}
		// Whoever has blocked the caller does not want to hear of it, also in a group
		deaf, err := h.repo.BlockersOf(caller.ID)
		if err != nil {
			log.Printf("crew voice: %v", err)
			return
		}
		members = slices.DeleteFunc(members, func(member repository.CrewReader) bool { return deaf[member.UserID] })
		h.pusher.AnnounceVoice(channel, caller.Username, caller.ID, members, func() map[string]bool {
			present := map[string]bool{}
			for _, person := range h.voice.People(channel.ID) {
				present[person.UserID] = true
			}
			return present
		})
	})
}

// VoiceICE says over which relay the devices talk to each other. Without one the
// list is empty, and the app does not even begin.
// GET /api/crew/voice/ice
func (h *CrewHandler) VoiceICE(c *gin.Context) {
	if _, ok := crewUser(c); !ok {
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 10*time.Second)
	defer cancel()
	servers, err := h.ice.Servers(ctx)
	if err != nil {
		log.Printf("crew voice: %v", err)
	}
	c.JSON(http.StatusOK, gin.H{"servers": servers})
}

// VoiceAsk takes what somebody said to an agent, as WAV.
// POST /api/crew/channels/:id/voice/ask/:agent
func (h *CrewHandler) VoiceAsk(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	access, ok := h.access(c)
	if !ok {
		return
	}
	// Whoever is in the conversation is a member and is seen by the others
	if access.Channel.Kind != models.CrewKindVoice || !h.voice.Has(access.Channel.ID, user.ID) {
		fail(c, http.StatusConflict, "Dafür musst du im Gespräch sein")
		return
	}
	wav, err := io.ReadAll(c.Request.Body)
	if err != nil {
		fail(c, http.StatusBadRequest, "Die Aufnahme ist nicht angekommen")
		return
	}
	// What was said is worth an answer even if the device goes away meanwhile
	ctx, cancel := context.WithTimeout(context.WithoutCancel(c.Request.Context()), 45*time.Second)
	defer cancel()
	asked, err := h.engine.Ask(ctx, user, access.Channel, c.Param("agent"), wav)
	if err != nil {
		h.crewVoiceFail(c, err)
		return
	}
	c.JSON(http.StatusOK, asked)
}

func (h *CrewHandler) crewVoiceFail(c *gin.Context, err error) {
	var llm *services.LLMError
	switch {
	case errors.Is(err, services.ErrCrewBadSound):
		fail(c, http.StatusBadRequest, "Diese Aufnahme lässt sich nicht verwenden")
	case errors.Is(err, services.ErrCrewNothingHeard):
		fail(c, http.StatusUnprocessableEntity, services.CrewProblem(err))
	case services.CrewLimitReached(err), services.CrewRefused(err):
		fail(c, http.StatusConflict, services.CrewProblem(err))
	case errors.As(err, &llm), errors.Is(err, context.DeadlineExceeded):
		upstreamError(c, err, "Die Spracherkennung antwortet gerade nicht. Bitte noch einmal.")
	default:
		crewFail(c, err)
	}
}

// VoiceClip hands out something an agent has just said, only to those it was said to.
// GET /api/crew/voice/clips/:file
func (h *CrewHandler) VoiceClip(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	sound, channelID, ok := h.engine.Clip(strings.TrimSuffix(c.Param("file"), ".mp3"))
	if !ok || !h.voice.Has(channelID, user.ID) {
		fail(c, http.StatusNotFound, "Das gibt es nicht oder nicht mehr")
		return
	}
	c.Header("Content-Type", "audio/mpeg")
	c.Data(http.StatusOK, "audio/mpeg", sound)
}
