package api

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"image"
	"io"
	"log"
	"net/http"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/i18n"
	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
	"fulmio/backend/internal/safe"
	"fulmio/backend/internal/services"
)

// SetAgents connects the engine and the models. Its answers reach the channel
// the same way as those of people.
func (h *CrewHandler) SetAgents(engine *services.CrewEngine, router *services.OpenRouter, vault *services.CrewVault) {
	h.vault = vault
	engine.SetVault(vault)
	h.engine, h.router = engine, router
	engine.OnAnswer(func(sent repository.CrewSent) {
		h.announce(sent)
		if !sent.Quiet {
			h.pusher.Announce(sent)
		}
	})
	engine.OnNoted(h.sync)
}

// crewAgentView is what everybody may know about an agent. Its role stays with
// the superadmin.
type crewAgentView struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	Description   string `json:"description"`
	ModelID       string `json:"model_id"`
	VoiceModelID  string `json:"voice_model_id"`
	Internet      bool   `json:"internet"`
	PersonaName   string `json:"persona_name"`
	PersonaAvatar string `json:"persona_avatar"`
	PersonaLocked bool   `json:"persona_locked"`
	Speaks        bool   `json:"speaks"` // has a voice for voice channels
	// OwnerID and OwnerName only for agents somebody made for themselves
	OwnerID   string `json:"owner_id"`
	OwnerName string `json:"owner_name,omitempty"`
	// ServerID only for those of a server with an account of its own
	ServerID string `json:"server_id,omitempty"`
}

// crewModelView is what everybody may know about a model they can choose.
type crewModelView struct {
	ID              string  `json:"id"`
	Name            string  `json:"name"`
	PromptPrice     float64 `json:"prompt_price"`
	CompletionPrice float64 `json:"completion_price"`
	Images          bool    `json:"images"`
	Score           int     `json:"score"`
	TopScore        int     `json:"top_score"`
	SentenceMS      int     `json:"sentence_ms"`
	Expires         string  `json:"expires"`
	Gone            bool    `json:"gone"`
}

func viewModel(m models.CrewModel) crewModelView {
	return crewModelView{ID: m.ID, Name: m.Name, PromptPrice: m.PromptPrice, CompletionPrice: m.CompletionPrice, Images: m.Images,
		Score: m.Score, TopScore: m.TopScore, SentenceMS: m.SentenceMS, Expires: m.Expires, Gone: m.Gone}
}

// agentsForState lists the active agents an account may know and the models
// owners of channels may choose. Agents of others only show up where they
// belong to a channel the account can see.
func (h *CrewHandler) agentsForState(user *models.User) ([]crewAgentView, []crewModelView, error) {
	agents, err := h.repo.AgentsSeenBy(user.ID)
	if err != nil {
		return nil, nil, err
	}
	list, err := h.repo.Models()
	if err != nil {
		return nil, nil, err
	}
	views, offered := []crewAgentView{}, []crewModelView{}
	within, err := h.repo.AgentsWithin(user.ID)
	if err != nil {
		return nil, nil, err
	}
	owners := h.ownerNames(agents)
	for _, a := range agents {
		if known := a.OwnerID == "" || a.OwnerID == user.ID || within[a.ID]; a.Active && known {
			views = append(views, crewAgentView{ServerID: a.ServerID, OwnerID: a.OwnerID, OwnerName: owners[a.OwnerID], ID: a.ID, Name: a.Name, Description: a.Description, ModelID: a.ModelID, VoiceModelID: a.VoiceModelID, Internet: a.Internet,
				PersonaName: a.PersonaName, PersonaAvatar: a.PersonaAvatar, PersonaLocked: a.PersonaLocked, Speaks: a.Voice != ""})
		}
	}
	for _, m := range list {
		if m.UserChoice {
			offered = append(offered, viewModel(m))
		}
	}
	return views, offered, nil
}

func (h *CrewHandler) ownerNames(agents []models.CrewAgent) map[string]string {
	names := map[string]string{}
	for _, a := range agents {
		if _, known := names[a.OwnerID]; known || a.OwnerID == "" {
			continue
		}
		names[a.OwnerID] = ""
		if user, err := h.users.GetUserByID(a.OwnerID); err == nil && user != nil {
			names[a.OwnerID] = user.Username
		}
	}
	return names
}

type crewChannelAgentView struct {
	models.CrewChannelAgent
	AutoLimit int `json:"auto_limit"`
	AutoToday int `json:"auto_today"`
}

// channelAgents lists the agents of a channel. What a persona says exactly is
// for the owner, the others see its effect.
func (h *CrewHandler) channelAgents(channelID string, mayEdit bool) ([]crewChannelAgentView, error) {
	channel, err := h.repo.Whole(channelID)
	if err != nil {
		return nil, err
	}
	here, err := h.repo.ChannelAgents(channelID)
	if err != nil {
		return nil, err
	}
	agents, err := h.repo.Agents(channel.Channel.ServerID)
	if err != nil {
		return nil, err
	}
	today, err := h.repo.AutoToday(channelID, time.Now())
	if err != nil {
		return nil, err
	}
	views := []crewChannelAgentView{}
	for _, own := range here {
		i := slices.IndexFunc(agents, func(a models.CrewAgent) bool { return a.ID == own.AgentID })
		if i < 0 {
			continue
		}
		view := crewChannelAgentView{CrewChannelAgent: own, AutoLimit: models.CrewAutoLimit(agents[i], &own), AutoToday: today[own.AgentID]}
		if !mayEdit {
			view.PersonaText = ""
		}
		views = append(views, view)
	}
	return views, nil
}

// PUT /api/crew/channels/:id/agents/:agent
func (h *CrewHandler) PutAgent(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	var input struct {
		Mode    string             `json:"mode"`
		ModelID string             `json:"model_id"`
		Persona models.CrewPersona `json:"persona"`
	}
	if !crewBind(c, &input) {
		return
	}
	persona, ok := h.persona(c, input.Persona)
	if !ok {
		return
	}
	if !models.ValidCrewMode(input.Mode) {
		fail(c, http.StatusBadRequest, "Unbekannte Einstellung")
		return
	}
	id := c.Param("id")
	_, err := h.repo.PutChannelAgent(user.ID, models.CrewChannelAgent{ChannelID: id, AgentID: c.Param("agent"), Mode: input.Mode, ModelID: input.ModelID,
		PersonaText: persona.Text, PersonaName: persona.Name, PersonaAvatar: persona.Avatar})
	if err != nil {
		crewFail(c, err)
		return
	}
	h.sync(id)
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// persona checks length and picture. Whether the agent may have one is up to the repository.
func (h *CrewHandler) persona(c *gin.Context, input models.CrewPersona) (models.CrewPersona, bool) {
	persona, ok := models.CleanCrewPersona(input)
	if !ok {
		fail(c, http.StatusBadRequest, "Die Persona ist zu lang (höchstens %d Zeichen, der Name %d)", models.CrewMaxPersona, models.CrewMaxPersonaName)
		return persona, false
	}
	if !crewNameFits(c, persona.Name) {
		return persona, false
	}
	if persona.Avatar != "" {
		if _, _, err := h.repo.Avatar(persona.Avatar); err != nil {
			crewFail(c, repository.ErrCrewBadImage)
			return persona, false
		}
	}
	return persona, true
}

// DELETE /api/crew/channels/:id/agents/:agent
func (h *CrewHandler) RemoveAgent(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	id, agent := c.Param("id"), c.Param("agent")
	if err := h.repo.RemoveChannelAgent(id, user.ID, agent); err != nil {
		crewFail(c, err)
		return
	}
	h.engine.StopAgent(id, agent)
	h.sync(id)
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

const (
	crewModelsFirst = 90 * time.Second // after the start, when the server is no longer busy
	crewModelsEvery = 6 * time.Hour
	crewModelsLeast = 50
)

// It is answered in the language it is asked in
var crewTryQuestion = i18n.Mark("Stell dich kurz vor und sag, wobei du hier helfen kannst.")

// TryPersona answers with a persona that is not saved yet.
// POST /api/crew/channels/:id/agents/:agent/try
func (h *CrewHandler) TryPersona(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	access, ok := h.access(c)
	if !ok {
		return
	}
	if !access.Manages {
		crewFail(c, repository.ErrCrewForbidden)
		return
	}
	h.try(c, user, access.Channel.ID)
}

// POST /api/crew/admin/agents/:agent/try
func (h *CrewHandler) AdminTry(c *gin.Context) {
	user, ok := crewSuperadmin(c)
	if !ok {
		return
	}
	// One of a server costs its owner money
	if _, ok := h.agentOf(c, ""); ok {
		h.try(c, user, "")
	}
}

func (h *CrewHandler) try(c *gin.Context, user *models.User, channelID string) {
	var input models.CrewPersona
	if !crewBind(c, &input) {
		return
	}
	persona, ok := h.persona(c, input)
	if !ok {
		return
	}
	text, err := h.engine.Try(c.Request.Context(), user.ID, channelID, c.Param("agent"), persona, sayTo(c)(crewTryQuestion))
	if err != nil {
		h.agentFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"text": text})
}

// agentFail says why an agent or a model did not answer.
func (h *CrewHandler) agentFail(c *gin.Context, err error) {
	var llm *services.LLMError
	switch {
	case errors.As(err, &llm), errors.Is(err, services.ErrLLMNoKey):
		upstreamError(c, err, services.CrewProblem(err))
	case services.CrewLimitReached(err):
		fail(c, http.StatusConflict, services.CrewProblem(err))
	default:
		crewFail(c, err)
	}
}

// Stop is for everybody who may write in the channel.
// POST /api/crew/channels/:id/stop
func (h *CrewHandler) Stop(c *gin.Context) {
	access, ok := h.access(c)
	if !ok {
		return
	}
	if !access.Member {
		crewFail(c, repository.ErrCrewNotMember)
		return
	}
	var input struct {
		Run string `json:"run"`
	}
	if !crewBind(c, &input) {
		return
	}
	stopped := h.engine.Stop(access.Channel.ID, input.Run)
	h.engine.Hush(access.Channel.ID, input.Run)
	c.JSON(http.StatusOK, gin.H{"stopped": stopped})
}

// UploadAvatar takes a small picture for a persona. Its name is its content, so
// the same picture is kept once and never changes.
// POST /api/crew/avatars
func (h *CrewHandler) UploadAvatar(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	data, err := io.ReadAll(io.LimitReader(c.Request.Body, models.CrewAvatarBytes+1))
	if err != nil || len(data) > models.CrewAvatarBytes {
		fail(c, http.StatusBadRequest, "Das Bild ist zu groß")
		return
	}
	config, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || config.Width > models.CrewAvatarSide || config.Height > models.CrewAvatarSide {
		fail(c, http.StatusBadRequest, "Dieses Bild lässt sich nicht verwenden")
		return
	}
	sum := sha256.Sum256(data)
	id := hex.EncodeToString(sum[:])
	if err := h.repo.SaveAvatar(id, "image/"+format, data, user.ID); err != nil {
		crewFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"id": id})
}

// GET /api/crew/avatars/:file
func (h *CrewHandler) Avatar(c *gin.Context) {
	if _, ok := crewUser(c); !ok {
		return
	}
	mime, data, err := h.repo.Avatar(crewFileID(c))
	if err != nil {
		crewFail(c, err)
		return
	}
	c.Header("Content-Type", mime)
	c.Data(http.StatusOK, mime, data)
}

// ---- Jobs

// GET /api/crew/channels/:id/jobs
func (h *CrewHandler) Jobs(c *gin.Context) {
	access, ok := h.access(c)
	if !ok {
		return
	}
	if !access.Member {
		crewFail(c, repository.ErrCrewNotMember)
		return
	}
	jobs, err := h.repo.Jobs(access.Channel.ID)
	if err != nil {
		crewFail(c, err)
		return
	}
	say := sayTo(c)
	for i := range jobs {
		// Stored in German, see CrewProblem
		jobs[i].LastError = say(jobs[i].LastError)
	}
	c.JSON(http.StatusOK, gin.H{"jobs": jobs})
}

// crewJobInput checks a job and finds out when it is due first.
func crewJobInput(input models.CrewJob, now time.Time, say i18n.Say) (models.CrewJob, string) {
	prompt, _ := models.CleanCrewBody(input.Prompt)
	input.Prompt = prompt
	if prompt == "" || utf8.RuneCountInString(prompt) > models.CrewMaxJobPrompt {
		return input, say("Beschreib den Auftrag mit höchstens %d Zeichen", models.CrewMaxJobPrompt)
	}
	if input.Days < 0 || input.Days > 127 {
		return input, say("Unbekannte Wochentage")
	}
	if input.Days > 0 {
		input.RunDate = ""
	}
	next, ok := input.Next(now)
	if !ok {
		return input, say("Dieser Zeitpunkt liegt in der Vergangenheit oder ist unvollständig")
	}
	input.NextRun.Time, input.NextRun.Valid = next, true
	return input, ""
}

// SaveJob: POST /api/crew/channels/:id/jobs and PUT /api/crew/channels/:id/jobs/:job
func (h *CrewHandler) SaveJob(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	var input models.CrewJob
	if !crewBind(c, &input) {
		return
	}
	job, problem := crewJobInput(input, time.Now(), sayTo(c))
	if problem != "" {
		failWith(c, http.StatusBadRequest, problem)
		return
	}
	job.ID, job.ChannelID = c.Param("job"), c.Param("id")
	agreed, err := h.repo.AgreedToAgents([]string{user.ID})
	if err != nil {
		crewFail(c, err)
		return
	}
	// It would only fail later, when nobody is looking
	if job.Active && !agreed[user.ID] {
		h.agentFail(c, services.ErrCrewNoConsent)
		return
	}
	id, err := h.repo.SaveJob(user.ID, job)
	if err != nil {
		crewFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"id": id})
}

// DELETE /api/crew/channels/:id/jobs/:job
func (h *CrewHandler) DeleteJob(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	if err := h.repo.DeleteJob(c.Param("id"), user.ID, c.Param("job")); err != nil {
		crewFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// ---- Settings of the superadmin. Every handler checks the right itself.

// GET /api/crew/admin/setup
func (h *CrewHandler) AdminSetup(c *gin.Context) {
	admin, ok := crewSuperadmin(c)
	if !ok {
		return
	}
	settings, err := h.repo.Settings()
	if err != nil {
		crewFail(c, err)
		return
	}
	agents, err := h.repo.Agents("")
	if err != nil {
		crewFail(c, err)
		return
	}
	list, err := h.repo.Models()
	if err != nil {
		crewFail(c, err)
		return
	}
	limits, err := h.repo.LimitRows(admin.ID, time.Now())
	if err != nil {
		crewFail(c, err)
		return
	}
	for i, row := range limits {
		if rest, private := strings.CutPrefix(row.ChannelName, repository.CrewPrivateChannel); private {
			limits[i].ChannelName = sayTo(c)(repository.CrewPrivateChannel) + rest
		}
	}
	skills, err := h.repo.Skills("")
	if err != nil {
		crewFail(c, err)
		return
	}
	accounts, err := h.repo.ServersWithAccount()
	if err != nil {
		crewFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"skills": skills, "owners": h.ownerNames(agents), "settings": settings, "agents": agents, "models": list, "limits": limits, "voices": crewVoicesIn(sayTo(c)), "ready": h.router.Ready(),
		"own_keys_ready": h.vault != nil, "own_keys_servers": accounts})
}

// PUT /api/crew/admin/settings
func (h *CrewHandler) AdminSaveSettings(c *gin.Context) {
	if _, ok := crewSuperadmin(c); !ok {
		return
	}
	// What an older app does not know stays as it is
	input, err := h.repo.Settings()
	if err != nil {
		crewFail(c, err)
		return
	}
	if !crewBind(c, &input) {
		return
	}
	if !input.Valid() {
		fail(c, http.StatusBadRequest, "Bitte die Zahlen prüfen: Budgets von 0 bis 100 $, Nachrichten bis 1.000, Kanäle bis 500, eigene Agenten bis 50")
		return
	}
	if input.AgentModel != "" {
		list, err := h.repo.Models()
		if err != nil {
			crewFail(c, err)
			return
		}
		if !slices.ContainsFunc(list, func(m models.CrewModel) bool { return m.ID == input.AgentModel }) {
			crewFail(c, repository.ErrCrewBadModel)
			return
		}
	}
	if err := h.repo.SaveSettings(input); err != nil {
		crewFail(c, err)
		return
	}
	if input.Paused {
		h.engine.StopAll()
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// GET /api/crew/admin/catalog
func (h *CrewHandler) AdminCatalog(c *gin.Context) {
	if _, ok := crewSuperadmin(c); !ok {
		return
	}
	settings, err := h.repo.Settings()
	if err != nil {
		crewFail(c, err)
		return
	}
	h.writeCatalog(c, settings.ZDROnly)
}

// writeCatalog lists all models of OpenRouter that agents can work with.
func (h *CrewHandler) writeCatalog(c *gin.Context, zdr bool) {
	catalog, err := h.router.Catalog(c.Request.Context())
	if err != nil {
		upstreamError(c, err, "Die Modelle von OpenRouter sind gerade nicht erreichbar")
		return
	}
	tempo, err := h.repo.Tempo()
	if err != nil {
		crewFail(c, err)
		return
	}
	// A copy: the catalog is shared
	catalog = slices.DeleteFunc(slices.Clone(catalog), func(m models.CrewModel) bool { return zdr && !m.Private })
	for i := range catalog {
		catalog[i].SentenceMS = tempo[catalog[i].ID]
	}
	c.JSON(http.StatusOK, gin.H{"models": catalog})
}

// StartModelRefresh keeps prices, ratings and end dates of the chosen models up
// to date: the budget counts with these prices.
func (h *CrewHandler) StartModelRefresh(ctx context.Context) {
	safe.Go("crew models", func() {
		wait := time.NewTimer(crewModelsFirst)
		defer wait.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-wait.C:
			}
			safe.Func("crew models", func() {
				if err := h.refreshModels(ctx); err != nil {
					log.Printf("crew models: %v", err)
				}
			})
			wait.Reset(crewModelsEvery)
		}
	})
}

func (h *CrewHandler) refreshModels(ctx context.Context) error {
	catalog, err := h.router.Catalog(ctx)
	if err != nil {
		return err
	}
	// Half an answer would mark every model as gone
	if len(catalog) < crewModelsLeast {
		return fmt.Errorf("only %d models in the catalog", len(catalog))
	}
	return h.repo.RefreshModels(catalog)
}

// POST /api/crew/admin/tempo
func (h *CrewHandler) AdminMeasure(c *gin.Context) {
	if user, ok := crewSuperadmin(c); ok {
		h.measure(c, user, "")
	}
}

// measure asks models like an agent would: whether they answer at all, and how
// long the first sentence takes. The server pays, without one the superadmin.
func (h *CrewHandler) measure(c *gin.Context, user *models.User, serverID string) {
	var input struct {
		IDs []string `json:"ids"`
	}
	if !crewBind(c, &input) {
		return
	}
	catalog, err := h.router.Catalog(c.Request.Context())
	if err != nil {
		upstreamError(c, err, "Die Modelle von OpenRouter sind gerade nicht erreichbar")
		return
	}
	list := []models.CrewModel{}
	for _, m := range catalog {
		if slices.Contains(input.IDs, m.ID) {
			list = append(list, m)
		}
	}
	if len(list) == 0 || len(list) > services.CrewTempoMost {
		fail(c, http.StatusBadRequest, "Bitte 1 bis %d Modelle zum Messen wählen", services.CrewTempoMost)
		return
	}
	measured, err := h.engine.Measure(c.Request.Context(), user.ID, serverID, list)
	if err != nil {
		h.agentFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"measured": measured})
}

// PUT /api/crew/admin/models
func (h *CrewHandler) AdminSaveModels(c *gin.Context) {
	if _, ok := crewSuperadmin(c); !ok {
		return
	}
	known, err := h.repo.Models()
	if err != nil {
		crewFail(c, err)
		return
	}
	list, ok := h.wantedModels(c, known)
	if !ok {
		return
	}
	if err := h.repo.SaveModels(list); err != nil {
		crewFail(c, err)
		return
	}
	h.hub.ToAll(crewEvent{Type: "sync"})
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// wantedModels takes ids and who may choose them. Names and prices come from OpenRouter.
func (h *CrewHandler) wantedModels(c *gin.Context, known []models.CrewModel) ([]models.CrewModel, bool) {
	var input struct {
		Models []struct {
			ID         string `json:"id"`
			UserChoice bool   `json:"user_choice"`
		} `json:"models"`
	}
	if !crewBind(c, &input) {
		return nil, false
	}
	if len(input.Models) > models.CrewMaxModels {
		fail(c, http.StatusBadRequest, "Höchstens %d Modelle", models.CrewMaxModels)
		return nil, false
	}
	catalog, err := h.router.Catalog(c.Request.Context())
	if err != nil {
		upstreamError(c, err, "Die Modelle von OpenRouter sind gerade nicht erreichbar")
		return nil, false
	}
	list := []models.CrewModel{}
	for _, wanted := range input.Models {
		same := func(m models.CrewModel) bool { return m.ID == wanted.ID }
		if slices.ContainsFunc(list, same) {
			continue
		}
		var model models.CrewModel
		if i := slices.IndexFunc(catalog, same); i >= 0 {
			model = catalog[i]
		} else if i := slices.IndexFunc(known, same); i >= 0 {
			model = known[i] // gone from the catalog, but still in use here
		} else {
			crewFail(c, repository.ErrCrewBadModel)
			return nil, false
		}
		model.UserChoice = wanted.UserChoice
		list = append(list, model)
	}
	return list, true
}

// agentOf finds the agent in the address if it belongs to a server, or to none.
func (h *CrewHandler) agentOf(c *gin.Context, serverID string) (models.CrewAgent, bool) {
	agent, err := h.repo.Agent(c.Param("agent"))
	if err == nil && agent.ServerID != serverID {
		err = repository.ErrCrewNotFound
	}
	if err != nil {
		crewFail(c, err)
	}
	return agent, err == nil
}

// AdminSaveAgent: POST /api/crew/admin/agents and PUT /api/crew/admin/agents/:agent
func (h *CrewHandler) AdminSaveAgent(c *gin.Context) {
	if _, ok := crewSuperadmin(c); !ok {
		return
	}
	owner := ""
	if c.Param("agent") != "" {
		known, ok := h.agentOf(c, "")
		if !ok {
			return
		}
		owner = known.OwnerID
	}
	list, err := h.repo.Models()
	if err != nil {
		crewFail(c, err)
		return
	}
	// The agent of a user may leave the model open
	input, ok := h.agentInput(c, list, owner != "")
	if !ok {
		return
	}
	input.OwnerID = owner
	id, err := h.repo.SaveAgent(input)
	if err != nil {
		crewFail(c, err)
		return
	}
	h.hub.ToAll(crewEvent{Type: "sync"})
	c.JSON(http.StatusOK, gin.H{"id": id})
}

// agentInput checks everything whoever runs agents for others may decide.
// open: without a model it takes the usual one.
func (h *CrewHandler) agentInput(c *gin.Context, list []models.CrewModel, open bool) (models.CrewAgent, bool) {
	var input models.CrewAgent
	if !crewBind(c, &input) {
		return input, false
	}
	input.ID, input.OwnerID, input.ServerID = c.Param("agent"), "", ""
	problem, ok := h.agentText(c, &input)
	if !ok {
		return input, false
	}
	say := sayTo(c)
	offered := func(id string) bool {
		return slices.ContainsFunc(list, func(m models.CrewModel) bool { return m.ID == id })
	}
	switch {
	case problem != "":
	case (!open || input.ModelID != "") && !offered(input.ModelID), input.FallbackID != "" && !offered(input.FallbackID), input.VoiceModelID != "" && !offered(input.VoiceModelID):
		problem = say("Bitte ein Modell aus deiner Liste wählen")
	case input.MaxTokens < 100 || input.MaxTokens > 8000:
		problem = say("Die Länge der Antworten liegt zwischen 100 und 8.000 Token")
	case input.AutoDaily < 0 || input.AutoDaily > 1000:
		problem = say("Selbstständige Nachrichten: 0 bis 1.000 am Tag")
	}
	if problem != "" {
		failWith(c, http.StatusBadRequest, problem)
	}
	return input, problem == ""
}

// DELETE /api/crew/admin/agents/:agent
func (h *CrewHandler) AdminDeleteAgent(c *gin.Context) {
	if _, ok := crewSuperadmin(c); !ok {
		return
	}
	agent, ok := h.agentOf(c, "")
	if !ok {
		return
	}
	channels, err := h.repo.DeleteAgent(agent.ID)
	if err != nil {
		crewFail(c, err)
		return
	}
	h.agentGone(agent.ID, channels)
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// AdminSetLimit sets how often an agent may speak up in one channel. Without a
// number the limit of the agent counts again.
// PUT /api/crew/admin/channels/:id/agents/:agent/limit
func (h *CrewHandler) AdminSetLimit(c *gin.Context) {
	if _, ok := crewSuperadmin(c); !ok {
		return
	}
	var input struct {
		Limit *int `json:"limit"`
	}
	if !crewBind(c, &input) {
		return
	}
	limit := -1
	if input.Limit != nil {
		if limit = *input.Limit; limit < 0 || limit > 1000 {
			fail(c, http.StatusBadRequest, "Selbstständige Nachrichten: 0 bis 1.000 am Tag")
			return
		}
	}
	if err := h.repo.SetAutoLimit(c.Param("id"), c.Param("agent"), limit); err != nil {
		crewFail(c, err)
		return
	}
	h.sync(c.Param("id"))
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// GET /api/crew/admin/spend?days=1|7|30
func (h *CrewHandler) AdminSpend(c *gin.Context) {
	admin, ok := crewSuperadmin(c)
	if !ok {
		return
	}
	days := min(max(int(crewNumber(c, "days")), 1), 365)
	since := models.CrewDay(time.Now().AddDate(0, 0, 1-days))
	answer := gin.H{"days": days}
	for _, by := range []string{"agent", "payer", "channel", "day"} {
		list, err := h.repo.Spend(admin.ID, by, since)
		if err != nil {
			crewFail(c, err)
			return
		}
		answer[by] = crewSpendIn(sayTo(c), list)
	}
	c.JSON(http.StatusOK, answer)
}

// crewSpendIn says the lines that stand for no name (a deleted channel, everything private) in the
// language of whoever asks. The database only knows them in German.
func crewSpendIn(say i18n.Say, list []repository.CrewSpend) []repository.CrewSpend {
	for i, line := range list {
		if slices.Contains(repository.CrewSpendWords, line.Label) {
			list[i].Label = say(line.Label)
		}
	}
	return list
}

// crewVoicesIn names the voices with what they sound like.
func crewVoicesIn(say i18n.Say) []models.CrewVoice {
	voices := slices.Clone(models.CrewVoices)
	for i := range voices {
		voices[i].Name = say(voices[i].Name)
	}
	return voices
}
