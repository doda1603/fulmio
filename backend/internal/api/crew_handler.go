package api

import (
	"errors"
	"log"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
	"fulmio/backend/internal/services"
)

// CrewHandler serves Crew: channels, messages and the live connection.
type CrewHandler struct {
	repo    *repository.CrewRepository
	users   *repository.UserRepository
	hub     *services.CrewHub
	pusher  *services.CrewPusher
	files   crewFiles
	keeper  *services.CrewKeeper
	auth    *AuthHandler
	origins []string
	engine  *services.CrewEngine
	voice   *services.CrewVoice
	ice     *services.CrewICE
	router  *services.OpenRouter
	vault   *services.CrewVault
}

func NewCrewHandler(repo *repository.CrewRepository, users *repository.UserRepository, hub *services.CrewHub,
	pusher *services.CrewPusher, auth *AuthHandler, origins []string) *CrewHandler {
	return &CrewHandler{repo: repo, users: users, hub: hub, pusher: pusher, auth: auth, origins: origins}
}

func crewUser(c *gin.Context) (*models.User, bool) {
	value, _ := c.Get("user")
	user, ok := value.(*models.User)
	if !ok || user == nil {
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return nil, false
	}
	if !user.EffectiveModules().Crew {
		fail(c, http.StatusForbidden, "Crew ist für dieses Konto nicht freigeschaltet")
		return nil, false
	}
	return user, true
}

// crewSuperadmin guards the settings of the whole app and what was reported.
func crewSuperadmin(c *gin.Context) (*models.User, bool) {
	user, ok := crewUser(c)
	if !ok {
		return nil, false
	}
	if !user.IsSuperadmin() {
		fail(c, http.StatusForbidden, "Das darf nur der Superadmin")
		return nil, false
	}
	return user, true
}

func crewFail(c *gin.Context, err error) {
	var filtered *repository.CrewFilteredError
	switch {
	case errors.As(err, &filtered):
		fail(c, http.StatusUnprocessableEntity, "Der Filter dieses Servers lässt „%s“ nicht zu", models.CrewPreview(filtered.Word, 40))
	case errors.Is(err, repository.ErrCrewNotFound):
		fail(c, http.StatusNotFound, "Das gibt es nicht oder nicht mehr")
	case errors.Is(err, repository.ErrCrewForbidden):
		fail(c, http.StatusForbidden, "Das darfst du in diesem Kanal nicht")
	case errors.Is(err, repository.ErrCrewNotMember):
		fail(c, http.StatusForbidden, "Das geht nur als Mitglied")
	case errors.Is(err, repository.ErrCrewFull):
		fail(c, http.StatusConflict, "Hier ist kein Platz mehr (höchstens %d Mitglieder und %d offene Einladungen)", models.CrewMaxMembers, models.CrewMaxInvitations)
	case errors.Is(err, repository.ErrCrewTooMany):
		fail(c, http.StatusConflict, "Mehr Kanäle sind gerade nicht erlaubt")
	case errors.Is(err, repository.ErrCrewTooManyServers):
		fail(c, http.StatusConflict, "Mehr eigene Server gehen nicht (höchstens %d)", models.CrewMaxServers)
	case errors.Is(err, repository.ErrCrewKeysMoved):
		fail(c, http.StatusConflict, "Deine Schlüssel haben sich auf einem anderen Gerät geändert. Bitte noch einmal öffnen.")
	case errors.Is(err, repository.ErrCrewPlain):
		fail(c, http.StatusConflict, "Eure Unterhaltung ist verschlüsselt. Bitte lade die App neu, dann geht es weiter.")
	case errors.Is(err, repository.ErrCrewStaleKeys):
		// The app looks for the new keys and tries again, nobody gets to read this
		fail(c, http.StatusPreconditionFailed, "Einer von euch hat neue Schlüssel. Bitte noch einmal senden.")
	case errors.Is(err, repository.ErrCrewNoProof):
		fail(c, http.StatusUnprocessableEntity, "Die Nachricht hat sich inzwischen geändert oder ließ sich nicht prüfen. Bitte noch einmal ansehen und melden.")
	case errors.Is(err, repository.ErrCrewOpenChannel):
		fail(c, http.StatusConflict, "In einem offenen Kanal sind alle vom Server. Du kannst ihn stummschalten.")
	case errors.Is(err, repository.ErrCrewNotInServer):
		fail(c, http.StatusConflict, "Diese Person ist nicht auf dem Server")
	case errors.Is(err, repository.ErrCrewBlocked):
		fail(c, http.StatusForbidden, "Zwischen euch gehen gerade keine Nachrichten")
	case errors.Is(err, repository.ErrCrewAsked):
		fail(c, http.StatusConflict, "An diesen Namen wartet schon eine Anfrage von dir")
	case errors.Is(err, repository.ErrCrewTooManyRequests):
		fail(c, http.StatusConflict, "Es warten schon %d Anfragen von dir. Nimm erst eine zurück.", models.CrewMaxRequests)
	case errors.Is(err, repository.ErrCrewTooManyBlocks):
		fail(c, http.StatusConflict, "Mehr als %d Leute lassen sich nicht blockieren", models.CrewMaxBlocks)
	case errors.Is(err, repository.ErrCrewReported):
		fail(c, http.StatusConflict, "Das hast du schon gemeldet. Den Stand siehst du unter „Deine Meldungen“.")
	case errors.Is(err, repository.ErrCrewSelf):
		fail(c, http.StatusBadRequest, "Das bist du selbst")
	case errors.Is(err, repository.ErrCrewNameTaken):
		fail(c, http.StatusConflict, "Diesen Namen trägt schon ein Agent oder ein Mensch")
	case errors.Is(err, repository.ErrCrewModelUsed):
		fail(c, http.StatusConflict, "Ein Agent arbeitet noch mit einem Modell, das fehlen würde")
	case errors.Is(err, repository.ErrCrewBadModel):
		fail(c, http.StatusBadRequest, "Dieses Modell steht nicht zur Wahl")
	case errors.Is(err, repository.ErrCrewTooManyHere):
		fail(c, http.StatusConflict, "Mehr gehen in diesem Kanal nicht (höchstens %d Agenten und %d Aufträge)", models.CrewMaxAgents, models.CrewMaxJobs)
	case errors.Is(err, repository.ErrCrewOwnConsent):
		fail(c, http.StatusForbidden, "Zustimmen muss jemand anderes aus diesem Kanal, denn es ist dein Konto")
	case errors.Is(err, repository.ErrCrewNoAccount):
		fail(c, http.StatusConflict, "Dieser Server nutzt gerade kein eigenes OpenRouter-Konto")
	case errors.Is(err, repository.ErrCrewBadImage):
		fail(c, http.StatusBadRequest, "Ein Anhang ist nicht mehr da. Bitte noch einmal anhängen.")
	default:
		internalError(c, err, "")
	}
}

type crewEvent struct {
	Type    string              `json:"t"`
	Channel string              `json:"channel,omitempty"`
	Server  string              `json:"server,omitempty"`
	Rev     int64               `json:"rev,omitempty"`
	Message *models.CrewMessage `json:"message,omitempty"`
	ReadID  int64               `json:"read_id,omitempty"`
	// User whose keys are others now
	User string `json:"user,omitempty"`
}

// crewAudience sorts who may see what of a message: all of it, all but the
// quote of an older message, or only that something changed.
func crewAudience(message models.CrewMessage, members []repository.CrewReader) (full, noQuote, bare []string) {
	for _, member := range members {
		switch {
		case message.ID < member.VisibleFrom:
			bare = append(bare, member.UserID)
		case message.Reply != nil && message.Reply.ID < member.VisibleFrom:
			noQuote = append(noQuote, member.UserID)
		default:
			full = append(full, member.UserID)
		}
	}
	return full, noQuote, bare
}

func withoutQuote(message models.CrewMessage) *models.CrewMessage {
	message.Reply, message.ReplyGone = nil, true
	return &message
}

// announce tells everybody who has the channel open about a changed message.
func (h *CrewHandler) announce(sent repository.CrewSent) {
	event := crewEvent{Type: "message", Channel: sent.Channel.ID, Rev: sent.Channel.Rev}
	whole, short := event, event
	whole.Message, short.Message = &sent.Message, withoutQuote(sent.Message)
	full, noQuote, bare := crewAudience(sent.Message, sent.Members)
	h.hub.ToUsers(full, whole)
	h.hub.ToUsers(noQuote, short)
	h.hub.ToUsers(bare, event)
}

// sync makes the devices of a channel load its details and changes again.
func (h *CrewHandler) sync(channelID string) {
	ids, err := h.repo.MemberIDs(channelID)
	if err != nil {
		log.Printf("crew sync: %v", err)
		return
	}
	h.engine.Refresh(channelID)
	h.hub.ToUsers(ids, crewEvent{Type: "sync", Channel: channelID})
}

// State is what the page needs to start: the account, its servers and channels.
// GET /api/crew/state
func (h *CrewHandler) State(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	channels, err := h.repo.ChannelsFor(user.ID)
	if err != nil {
		crewFail(c, err)
		return
	}
	servers, err := h.repo.ServersFor(user.ID)
	if err != nil {
		crewFail(c, err)
		return
	}
	invitations, err := h.repo.Invitations(user.ID)
	if err != nil {
		crewFail(c, err)
		return
	}
	requests, sentRequests, blocked, err := h.safetyFor(user.ID)
	if err != nil {
		crewFail(c, err)
		return
	}
	agents, offered, err := h.agentsForState(user)
	if err != nil {
		crewFail(c, err)
		return
	}
	serverAI, err := h.serverAIViews(servers)
	if err != nil {
		crewFail(c, err)
		return
	}
	settings, err := h.repo.Settings()
	if err != nil {
		crewFail(c, err)
		return
	}
	filter, err := h.repo.FilterOf(user.ID)
	if err != nil {
		crewFail(c, err)
		return
	}
	typing, err := h.repo.ShowsTyping(user.ID)
	if err != nil {
		crewFail(c, err)
		return
	}
	reads, err := h.repo.ShowsReads(user.ID)
	if err != nil {
		crewFail(c, err)
		return
	}
	agreed, err := h.repo.AgreedToAgents([]string{user.ID})
	if err != nil {
		crewFail(c, err)
		return
	}
	encryption, err := h.encrypts(user)
	if err != nil {
		crewFail(c, err)
		return
	}
	reports, reportNews, err := h.repo.ReportNews(user.ID)
	openReports := 0
	if err == nil && user.IsSuperadmin() {
		openReports, err = h.repo.OpenReports()
	}
	if err != nil {
		crewFail(c, err)
		return
	}
	// What somebody can spend in a day, for the choice of a model
	daily := min(settings.DailyUserUSD, settings.DailyTotalUSD)
	if user.IsSuperadmin() {
		daily = settings.DailyTotalUSD
	}
	voices := h.voicesFor(channels)
	c.JSON(http.StatusOK, gin.H{
		"me":              gin.H{"id": user.ID, "username": user.Username, "superadmin": user.IsSuperadmin()},
		"servers":         servers,
		"server_ai":       serverAI,
		"invitations":     invitations,
		"requests":        requests,
		"sent_requests":   sentRequests,
		"blocked":         blocked,
		"filter":          filter,
		"typing":          typing,
		"receipts":        reads,
		"encryption":      encryption,
		"ai_agreed":       agreed[user.ID],
		"reports":         reports,
		"report_news":     reportNews,
		"open_reports":    openReports,
		"channels":        channels,
		"images":          h.files != nil,
		"agents":          agents,
		"models":          offered,
		"voice":           voices,
		"voice_ages":      h.agesFor(voices),
		"daily_usd":       daily,
		"agents_per_user": settings.AgentsPerUser,
	})
}

// crewDigestChats is how many chats the card on the dashboard has room for.
const crewDigestChats = 3

// Digest says what is new, for the card on the dashboard. It has its own address
// and is no part of /api/dashboard, whose answers the device keeps.
// GET /api/crew/digest
func (h *CrewHandler) Digest(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	channels, err := h.repo.ChannelsFor(user.ID)
	if err != nil {
		crewFail(c, err)
		return
	}
	digest := models.CrewDigestOf(channels, crewDigestChats)
	filter, err := h.repo.FilterOf(user.ID)
	if err != nil {
		crewFail(c, err)
		return
	}
	digest.Filter = filter.Texts
	if err := h.repo.LastLines(user.ID, digest.Chats); err != nil {
		crewFail(c, err)
		return
	}
	if digest.Invitations, err = h.repo.Invitations(user.ID); err != nil {
		crewFail(c, err)
		return
	}
	if digest.Requests, err = h.repo.Requests(user.ID); err != nil {
		crewFail(c, err)
		return
	}
	voices := h.voicesFor(channels)
	for _, channel := range channels {
		if len(voices[channel.ID]) == 0 {
			continue
		}
		talk := models.CrewDigestTalk{ID: channel.ID, Kind: channel.Kind, Name: channel.Name}
		for _, person := range voices[channel.ID] {
			talk.People = append(talk.People, models.CrewPerson{UserID: person.UserID, Username: person.Username})
		}
		digest.Talks = append(digest.Talks, talk)
	}
	c.JSON(http.StatusOK, digest)
}

// Lines is what was said last between two people, for the list of conversations.
// Not in the state: that one is asked for much more often than this changes.
// GET /api/crew/lines
func (h *CrewHandler) Lines(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	lines, err := h.repo.Lines(user.ID)
	if err != nil {
		crewFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"lines": lines})
}

// Waiting is asked whenever somebody returns to the app, on any page of it: for
// the number at its icon, and to close push messages that were read elsewhere.
// GET /api/crew/waiting
func (h *CrewHandler) Waiting(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	waiting, err := h.repo.Waiting(user.ID)
	if err != nil {
		crewFail(c, err)
		return
	}
	calls := []string{}
	for channelID, people := range h.voice.All() {
		// Whoever is in there already needs no message about it
		if !slices.ContainsFunc(people, func(p services.VoicePerson) bool { return p.UserID == user.ID }) {
			calls = append(calls, channelID)
		}
	}
	// Nobody learns of conversations in channels of others
	calls, err = h.repo.OwnAmong(user.ID, calls)
	if err != nil {
		crewFail(c, err)
		return
	}
	for _, channelID := range calls {
		waiting.Tags = append(waiting.Tags, models.CrewTagVoice+channelID)
	}
	c.JSON(http.StatusOK, waiting)
}

type crewChannelInput struct {
	ServerID string `json:"server_id"`
	Kind     string `json:"kind"`
	Name     string `json:"name"`
	Topic    string `json:"topic"`
	IsPublic bool   `json:"is_public"`
}

func (input *crewChannelInput) clean(c *gin.Context) bool {
	var nameOK, topicOK bool
	input.Name, nameOK = models.CleanCrewLine(input.Name, models.CrewMaxName)
	input.Topic, topicOK = models.CleanCrewLine(input.Topic, models.CrewMaxTopic)
	switch {
	case input.Name == "":
		fail(c, http.StatusBadRequest, "Der Kanal braucht einen Namen")
	case !nameOK:
		fail(c, http.StatusBadRequest, "Der Name ist zu lang (höchstens %d Zeichen)", models.CrewMaxName)
	case !topicOK:
		fail(c, http.StatusBadRequest, "Die Beschreibung ist zu lang (höchstens %d Zeichen)", models.CrewMaxTopic)
	default:
		return crewNameFits(c, input.Name, input.Topic)
	}
	return false
}

func crewBind(c *gin.Context, into any) bool {
	if err := c.ShouldBindJSON(into); err != nil {
		fail(c, http.StatusBadRequest, "Die Anfrage ist unvollständig")
		return false
	}
	return true
}

// POST /api/crew/channels
func (h *CrewHandler) CreateChannel(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	var input crewChannelInput
	if !crewBind(c, &input) || !input.clean(c) {
		return
	}
	if input.ServerID == "" {
		// An app from before there were servers, it does not know where to put a channel
		fail(c, http.StatusBadRequest, "Bitte die App neu laden, Kanäle gehören jetzt zu einem Server")
		return
	}
	if input.Kind != models.CrewKindVoice {
		input.Kind = models.CrewKindText
	}
	settings, err := h.repo.Settings()
	if err != nil {
		crewFail(c, err)
		return
	}
	if user.IsSuperadmin() {
		settings.ChannelsPerUser = 1000
	}
	id, err := h.repo.CreateChannel(input.ServerID, user.ID, input.Kind, input.Name, input.Topic, input.IsPublic, settings.ChannelsPerUser)
	if err != nil {
		crewFail(c, err)
		return
	}
	if input.IsPublic {
		h.syncServer(input.ServerID)
	} else {
		h.hub.ToUsers([]string{user.ID}, crewEvent{Type: "sync", Channel: id})
	}
	c.JSON(http.StatusCreated, gin.H{"id": id})
}

// CloseDirect puts it away until the next message.
// POST /api/crew/channels/:id/close
func (h *CrewHandler) CloseDirect(c *gin.Context) {
	access, ok := h.access(c)
	if !ok {
		return
	}
	userID := c.GetString("user_id")
	if err := h.repo.CloseDirect(access.Channel.ID, userID); err != nil {
		crewFail(c, err)
		return
	}
	h.hub.ToUsers([]string{userID}, crewEvent{Type: "sync"})
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// Acquaintances are the people to choose from for a direct message.
// GET /api/crew/people
func (h *CrewHandler) Acquaintances(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	people, err := h.repo.Acquaintances(user.ID)
	if err != nil {
		crewFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"people": people})
}

// PUT /api/crew/channels/:id
func (h *CrewHandler) UpdateChannel(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	var input crewChannelInput
	if !crewBind(c, &input) || !input.clean(c) {
		return
	}
	if err := h.repo.RenameChannel(c.Param("id"), user.ID, input.Name, input.Topic); err != nil {
		crewFail(c, err)
		return
	}
	h.sync(c.Param("id"))
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// PUT /api/crew/channels/:id/visibility
func (h *CrewHandler) SetVisibility(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	var input struct {
		IsPublic       *bool `json:"is_public"`
		ReleaseHistory bool  `json:"release_history"`
	}
	if !crewBind(c, &input) {
		return
	}
	if input.IsPublic == nil {
		fail(c, http.StatusBadRequest, "Die Anfrage ist unvollständig")
		return
	}
	id := c.Param("id")
	if err := h.repo.SetVisibility(id, user.ID, *input.IsPublic, input.ReleaseHistory); err != nil {
		crewFail(c, err)
		return
	}
	h.sync(id)
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// DELETE /api/crew/channels/:id
func (h *CrewHandler) DeleteChannel(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	id := c.Param("id")
	members, err := h.repo.MemberIDs(id)
	if err != nil {
		crewFail(c, err)
		return
	}
	if err := h.repo.DeleteChannel(id, user.ID); err != nil {
		crewFail(c, err)
		return
	}
	h.channelGone(id, members)
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (h *CrewHandler) channelGone(id string, members []string) {
	h.dropped([]string{id})
	h.keeper.Wake()
	h.hub.ToUsers(members, crewEvent{Type: "gone", Channel: id})
	h.hub.ToUsers(members, crewEvent{Type: "sync"})
}

// POST /api/crew/channels/:id/leave
func (h *CrewHandler) Leave(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	id := c.Param("id")
	removed, err := h.repo.Leave(id, user.ID)
	if err != nil {
		crewFail(c, err)
		return
	}
	if removed {
		h.dropped([]string{id})
	}
	h.keeper.Wake()
	h.voice.Kick(id, user.ID)
	h.hub.ToUsers([]string{user.ID}, crewEvent{Type: "gone", Channel: id})
	h.sync(id)
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// GET /api/crew/channels/:id/members
func (h *CrewHandler) Members(c *gin.Context) {
	if access, ok := h.access(c); ok {
		h.writeMembers(c, access.Manages)
	}
}

// writeMembers names the people, the agents and those of them at work right now.
func (h *CrewHandler) writeMembers(c *gin.Context, mayEdit bool) {
	members, err := h.repo.Members(c.Param("id"))
	if err != nil {
		crewFail(c, err)
		return
	}
	agents, err := h.channelAgents(c.Param("id"), mayEdit)
	if err != nil {
		crewFail(c, err)
		return
	}
	notes, err := h.repo.NoteCounts(c.Param("id"))
	if err != nil {
		crewFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"members": members, "agents": agents, "active": h.engine.Active(c.Param("id")), "notes": notes})
}

// AddMember brings somebody from the server into a private channel.
// POST /api/crew/channels/:id/members
func (h *CrewHandler) AddMember(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	var input struct {
		UserID string `json:"user_id"`
	}
	if !crewBind(c, &input) {
		return
	}
	joined, err := h.repo.AddMember(c.Param("id"), user.ID, input.UserID)
	if err != nil {
		crewFail(c, err)
		return
	}
	h.sync(c.Param("id"))
	c.JSON(http.StatusOK, gin.H{"joined": joined})
}

// DELETE /api/crew/channels/:id/members/:user
func (h *CrewHandler) RemoveMember(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	id := c.Param("id")
	if err := h.repo.RemoveMember(id, user.ID, c.Param("user")); err != nil {
		crewFail(c, err)
		return
	}
	h.voice.Kick(id, c.Param("user"))
	h.hub.ToUsers([]string{c.Param("user")}, crewEvent{Type: "gone", Channel: id})
	h.sync(id)
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func crewNotifyInput(c *gin.Context) (string, bool) {
	var input struct {
		Notify string `json:"notify"`
	}
	if !crewBind(c, &input) {
		return "", false
	}
	if !models.ValidCrewNotify(input.Notify) {
		fail(c, http.StatusBadRequest, "Unbekannte Einstellung")
		return "", false
	}
	return input.Notify, true
}

// PUT /api/crew/channels/:id/notify
func (h *CrewHandler) SetNotify(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	level, ok := crewNotifyInput(c)
	if !ok {
		return
	}
	if err := h.repo.SetNotify(c.Param("id"), user.ID, level); err != nil {
		crewFail(c, err)
		return
	}
	h.hub.ToUsers([]string{user.ID}, crewEvent{Type: "sync"})
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// PUT /api/crew/channels/:id/read
func (h *CrewHandler) MarkRead(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	var input struct {
		ID int64 `json:"id"`
	}
	if !crewBind(c, &input) {
		return
	}
	if err := h.repo.MarkRead(c.Param("id"), user.ID, input.ID); err != nil {
		crewFail(c, err)
		return
	}
	// The other devices of the account drop their badge too
	h.hub.ToUsers([]string{user.ID}, crewEvent{Type: "read", Channel: c.Param("id"), ReadID: input.ID})
	// … and between two people the other one sees it, if both want that
	peer, read, err := h.repo.ShowRead(c.Param("id"), user.ID, input.ID)
	if err != nil {
		log.Printf("crew show read: %v", err)
	} else if peer != "" {
		h.hub.ToUsers([]string{peer}, crewEvent{Type: "seen", Channel: c.Param("id"), ReadID: read})
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// SetTyping: PUT /api/crew/typing
func (h *CrewHandler) SetTyping(c *gin.Context) { h.turn(c, h.repo.SetTyping) }

// SetReads: PUT /api/crew/receipts
func (h *CrewHandler) SetReads(c *gin.Context) { h.turn(c, h.repo.SetReads) }

// turn switches something on or off for an account.
func (h *CrewHandler) turn(c *gin.Context, set func(userID string, on bool) error) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	var input struct {
		On *bool `json:"on"`
	}
	if !crewBind(c, &input) {
		return
	}
	if input.On == nil {
		fail(c, http.StatusBadRequest, "Die Anfrage ist unvollständig")
		return
	}
	h.safetyDone(c, user, set(user.ID, *input.On))
}

// access answers 404 for channels the account may not read.
func (h *CrewHandler) access(c *gin.Context) (models.CrewAccess, bool) {
	user, ok := crewUser(c)
	if !ok {
		return models.CrewAccess{}, false
	}
	access, err := h.repo.Access(c.Param("id"), user.ID)
	if err != nil {
		crewFail(c, err)
		return access, false
	}
	return access, true
}

func crewNumber(c *gin.Context, name string) int64 {
	n, err := strconv.ParseInt(c.Query(name), 10, 64)
	if err != nil || n < 0 {
		return 0
	}
	return n
}

// GET /api/crew/channels/:id/messages?before=|after=|around=
func (h *CrewHandler) Messages(c *gin.Context) {
	if access, ok := h.access(c); ok {
		h.writePage(c, access)
	}
}

func (h *CrewHandler) writePage(c *gin.Context, access models.CrewAccess) {
	page, err := h.repo.Page(access, crewNumber(c, "before"), crewNumber(c, "after"), crewNumber(c, "around"))
	if err != nil {
		crewFail(c, err)
		return
	}
	c.JSON(http.StatusOK, page)
}

// GET /api/crew/channels/:id/changes?since=
func (h *CrewHandler) Changes(c *gin.Context) {
	access, ok := h.access(c)
	if !ok {
		return
	}
	changes, err := h.repo.Changes(access, crewNumber(c, "since"))
	if err != nil {
		crewFail(c, err)
		return
	}
	c.JSON(http.StatusOK, changes)
}

// crewBody checks what somebody has written. An encrypted text can only have the
// right form, whether it is empty or too long the device of the other one says.
func crewBody(c *gin.Context, text string, sealed *models.CrewEnvelope, attachments int) (string, bool) {
	if sealed != nil {
		if !sealed.Valid() {
			fail(c, http.StatusBadRequest, "Die Anfrage ist unvollständig")
			return "", false
		}
		return "", true
	}
	body, ok := models.CleanCrewBody(text)
	if !ok {
		fail(c, http.StatusBadRequest, "Die Nachricht ist zu lang (höchstens %d Zeichen)", models.CrewMaxBody)
		return "", false
	}
	if body == "" && attachments == 0 {
		fail(c, http.StatusBadRequest, "Die Nachricht ist leer")
		return "", false
	}
	return body, true
}

// POST /api/crew/channels/:id/messages
func (h *CrewHandler) Send(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	var input struct {
		ClientID string   `json:"client_id"`
		Body     string   `json:"body"`
		ReplyTo  int64    `json:"reply_to"`
		Images   []string `json:"images"`
		Files    []string `json:"files"`
		// Between two people with keys, instead of the body
		Sealed *models.CrewEnvelope `json:"sealed"`
	}
	if !crewBind(c, &input) {
		return
	}
	if _, err := uuid.Parse(input.ClientID); err != nil || len(input.ClientID) != 36 {
		fail(c, http.StatusBadRequest, "Die Anfrage ist unvollständig")
		return
	}
	if len(input.Images) > models.CrewMaxImages {
		fail(c, http.StatusBadRequest, "Höchstens %d Bilder je Nachricht", models.CrewMaxImages)
		return
	}
	most := models.CrewMaxFiles
	if input.Sealed != nil {
		most += models.CrewMaxImages // nobody can tell them apart
	}
	if len(input.Files) > most {
		fail(c, http.StatusBadRequest, "Höchstens %d Dateien je Nachricht", models.CrewMaxFiles)
		return
	}
	body, ok := crewBody(c, input.Body, input.Sealed, len(input.Images)+len(input.Files))
	if !ok {
		return
	}
	sent, err := h.repo.Send(repository.CrewDraft{
		ChannelID: c.Param("id"), AuthorID: user.ID, ClientID: input.ClientID,
		Body: body, ReplyTo: input.ReplyTo, ImageIDs: input.Images, FileIDs: input.Files, Sealed: input.Sealed,
	})
	if err != nil {
		crewFail(c, err)
		return
	}
	if sent.Fresh {
		h.announce(sent)
		h.pusher.Announce(sent)
		h.engine.Heard(sent)
	}
	c.JSON(http.StatusOK, gin.H{"message": sent.Message})
}

func crewMessageID(c *gin.Context) (int64, bool) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		crewFail(c, repository.ErrCrewNotFound)
		return 0, false
	}
	return id, true
}

// finish announces a changed message and answers with it, without a quote the
// account may not read.
func (h *CrewHandler) finish(c *gin.Context, userID string, sent repository.CrewSent, err error) {
	if err != nil {
		crewFail(c, err)
		return
	}
	if sent.Fresh {
		h.announce(sent)
	}
	message := &sent.Message
	for _, member := range sent.Members {
		if member.UserID == userID && message.Reply != nil && message.Reply.ID < member.VisibleFrom {
			message = withoutQuote(*message)
		}
	}
	c.JSON(http.StatusOK, gin.H{"message": message})
}

// PUT /api/crew/messages/:id
func (h *CrewHandler) Edit(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	id, ok := crewMessageID(c)
	if !ok {
		return
	}
	var input struct {
		Body   string               `json:"body"`
		Sealed *models.CrewEnvelope `json:"sealed"`
	}
	if !crewBind(c, &input) {
		return
	}
	body, ok := crewBody(c, input.Body, input.Sealed, 0)
	if !ok {
		return
	}
	sent, err := h.repo.Edit(id, user.ID, body, input.Sealed)
	h.finish(c, user.ID, sent, err)
}

// DELETE /api/crew/messages/:id
func (h *CrewHandler) Delete(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	id, ok := crewMessageID(c)
	if !ok {
		return
	}
	sent, err := h.repo.Delete(id, user.ID)
	h.keeper.Wake()
	h.finish(c, user.ID, sent, err)
}

// PUT /api/crew/messages/:id/reactions
func (h *CrewHandler) React(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	id, ok := crewMessageID(c)
	if !ok {
		return
	}
	var input struct {
		Key string `json:"key"`
		On  bool   `json:"on"`
	}
	if !crewBind(c, &input) {
		return
	}
	if !models.ValidCrewReaction(input.Key) && !models.ValidCrewMark(input.Key) {
		fail(c, http.StatusBadRequest, "Unbekannte Reaktion")
		return
	}
	sent, err := h.repo.React(id, user.ID, input.Key, input.On)
	h.finish(c, user.ID, sent, err)
}

// GET /api/crew/search?q=&channel=
func (h *CrewHandler) Search(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	text, fits := models.CleanCrewLine(c.Query("q"), 100)
	if !fits || utf8.RuneCountInString(text) < 2 {
		fail(c, http.StatusBadRequest, "Bitte 2 bis 100 Zeichen eingeben")
		return
	}
	hits, err := h.repo.Search(user.ID, text, c.Query("channel"))
	if err != nil {
		crewFail(c, err)
		return
	}
	for i := range hits {
		hits[i].Body = crewSnippet(hits[i].Body, text, 200)
	}
	c.JSON(http.StatusOK, gin.H{"hits": hits})
}

// crewSnippet cuts a long message so that the found text stays in it.
func crewSnippet(body, text string, max int) string {
	line := []rune(strings.Join(strings.Fields(body), " "))
	if len(line) <= max {
		return string(line)
	}
	start := 0
	if at := strings.Index(strings.ToLower(string(line)), strings.ToLower(text)); at > 0 {
		start = max0(utf8.RuneCountInString(strings.ToLower(string(line))[:at]) - max/3)
	}
	end := min(start+max, len(line))
	snippet := string(line[min(start, end):end])
	if start > 0 {
		snippet = "…" + snippet
	}
	if end < len(line) {
		snippet += "…"
	}
	return snippet
}

func max0(n int) int { return max(n, 0) }

// DeleteUserData runs when an account is deleted. It also comes before the
// account itself goes: who takes over a server is decided here.
func (h *CrewHandler) DeleteUserData(userID string) error {
	h.engine.StopFor(userID)
	channels, err := h.repo.SpokeIn(userID)
	if err != nil {
		return err
	}
	err = h.repo.DeleteUserData(userID)
	h.keeper.Wake()
	h.hub.ToAll(crewEvent{Type: "sync"})
	// Whoever has one of them open sees the messages go
	for _, id := range channels {
		h.sync(id)
	}
	return err
}

// Dismiss ends the open connections of a deleted account, a running call included.
func (h *CrewHandler) Dismiss(userID string) { h.hub.Dismiss(userID) }
