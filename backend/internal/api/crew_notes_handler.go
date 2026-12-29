package api

import (
	"errors"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
)

// crewNotesFail says what memory, skills and agents of users do not allow.
func crewNotesFail(c *gin.Context, err error) {
	problem, status := "", http.StatusConflict
	switch {
	case errors.Is(err, repository.ErrCrewKnown):
		problem = "Das steht schon im Gedächtnis"
	case errors.Is(err, repository.ErrCrewMemoryFull):
		problem = "Das Gedächtnis ist voll (höchstens " + strconv.Itoa(models.CrewMaxMemories) + " Notizen). Lösch zuerst etwas."
	case errors.Is(err, repository.ErrCrewSkillTaken):
		problem = "Einen Skill mit diesem Namen gibt es schon"
	case errors.Is(err, repository.ErrCrewTooManyAgents):
		problem = "Mehr eigene Agenten sind gerade nicht erlaubt"
	case errors.Is(err, repository.ErrCrewTooManyHere):
		problem = "Mehr Skills gehen hier nicht (höchstens " + strconv.Itoa(models.CrewMaxSkills) + ")"
	default:
		crewFail(c, err)
		return
	}
	c.JSON(status, gin.H{"error": problem})
}

// notesAccess: memory and skills are for the members, like the messages.
func (h *CrewHandler) notesAccess(c *gin.Context) (models.CrewAccess, bool) {
	access, ok := h.access(c)
	if ok && !access.Member {
		crewFail(c, repository.ErrCrewNotMember)
		return access, false
	}
	return access, ok
}

func (h *CrewHandler) notesDone(c *gin.Context, err error) {
	if err != nil {
		crewNotesFail(c, err)
		return
	}
	h.sync(c.Param("id"))
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

type crewMemoryView struct {
	models.CrewMemory
	MayChange bool `json:"may_change"`
}

func (h *CrewHandler) writeMemory(c *gin.Context, access models.CrewAccess, userID string) {
	list, err := h.repo.Memories(access.Channel.ID, access.Manages && access.KnowsPast())
	if err != nil {
		crewFail(c, err)
		return
	}
	views := make([]crewMemoryView, len(list))
	for i, memory := range list {
		views[i] = crewMemoryView{CrewMemory: memory, MayChange: memory.MayChange(access.Manages, userID)}
	}
	c.JSON(http.StatusOK, gin.H{"on": access.Channel.MemoryOn, "entries": views})
}

// GET /api/crew/channels/:id/memory
func (h *CrewHandler) Memory(c *gin.Context) {
	if access, ok := h.notesAccess(c); ok {
		h.writeMemory(c, access, c.GetString("user_id"))
	}
}

// PUT /api/crew/channels/:id/memory
func (h *CrewHandler) SwitchMemory(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	var input struct {
		On bool `json:"on"`
	}
	if crewBind(c, &input) {
		h.notesDone(c, h.repo.SwitchMemory(c.Param("id"), user.ID, input.On))
	}
}

func crewMemoryText(c *gin.Context, text string) (string, bool) {
	text, ok := models.CleanCrewLine(text, models.CrewMaxMemory)
	if !ok || text == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Eine Notiz hat 1 bis " + strconv.Itoa(models.CrewMaxMemory) + " Zeichen"})
		return "", false
	}
	return text, true
}

// POST /api/crew/channels/:id/memory
// PUT /api/crew/channels/:id/memory/:entry
func (h *CrewHandler) SaveMemory(c *gin.Context) {
	access, ok := h.notesAccess(c)
	if !ok {
		return
	}
	var input struct {
		Text    string `json:"text"`
		Release bool   `json:"release"`
	}
	if !crewBind(c, &input) {
		return
	}
	text, ok := crewMemoryText(c, input.Text)
	if !ok {
		return
	}
	userID := c.GetString("user_id")
	if id := c.Param("entry"); id != "" {
		h.notesDone(c, h.repo.ChangeMemory(access.Channel.ID, userID, id, text, input.Release))
		return
	}
	h.notesDone(c, h.repo.Remember(models.CrewMemory{ChannelID: access.Channel.ID, Text: text, ByID: userID}, "", 0))
}

// DELETE /api/crew/channels/:id/memory/:entry
func (h *CrewHandler) DeleteMemory(c *gin.Context) {
	if access, ok := h.notesAccess(c); ok {
		h.notesDone(c, h.repo.Forget(access.Channel.ID, c.GetString("user_id"), c.Param("entry")))
	}
}

// ---- Skills

func (h *CrewHandler) writeSkills(c *gin.Context, channel models.CrewChannel, everything bool) {
	own, err := h.repo.Skills(channel.ID)
	if err != nil {
		crewFail(c, err)
		return
	}
	// Those for all channels are the server's own if it has an account
	account, err := h.repo.AccountOn(channel.ServerID)
	if err != nil {
		crewFail(c, err)
		return
	}
	shared, err := h.repo.Skills(account)
	if err != nil {
		crewFail(c, err)
		return
	}
	if !everything {
		own = slices.DeleteFunc(own, func(s models.CrewSkill) bool { return s.Hidden })
	}
	c.JSON(http.StatusOK, gin.H{"own": own, "shared": shared})
}

// GET /api/crew/channels/:id/skills
func (h *CrewHandler) Skills(c *gin.Context) {
	if access, ok := h.notesAccess(c); ok {
		h.writeSkills(c, access.Channel, access.Manages && access.KnowsPast())
	}
}

func crewSkillInput(c *gin.Context) (models.CrewSkill, bool) {
	var input struct {
		Name string `json:"name"`
		Note string `json:"note"`
		Body string `json:"body"`
	}
	if !crewBind(c, &input) {
		return models.CrewSkill{}, false
	}
	skill, ok := models.CrewSkill{ID: c.Param("skill"), Name: input.Name, Note: input.Note, Body: input.Body}.Clean()
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Ein Skill braucht einen Namen (höchstens " + strconv.Itoa(models.CrewMaxSkillName) + " Zeichen), einen Satz, wann er hilft (" +
			strconv.Itoa(models.CrewMaxSkillNote) + "), und eine Anleitung (" + strconv.Itoa(models.CrewMaxSkillBody) + ")"})
	}
	return skill, ok
}

// POST /api/crew/channels/:id/skills
// PUT /api/crew/channels/:id/skills/:skill
func (h *CrewHandler) SaveSkill(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	if skill, ok := crewSkillInput(c); ok {
		skill.ChannelID = c.Param("id")
		_, err := h.repo.SaveSkill(user.ID, skill)
		h.notesDone(c, err)
	}
}

// POST /api/crew/channels/:id/skills/:skill/accept
func (h *CrewHandler) AcceptSkill(c *gin.Context) {
	if user, ok := crewUser(c); ok {
		h.notesDone(c, h.repo.AcceptSkill(c.Param("id"), user.ID, c.Param("skill")))
	}
}

// DELETE /api/crew/channels/:id/skills/:skill
func (h *CrewHandler) DeleteSkill(c *gin.Context) {
	if user, ok := crewUser(c); ok {
		h.notesDone(c, h.repo.DeleteSkill(c.Param("id"), user.ID, c.Param("skill")))
	}
}

// POST /api/crew/admin/skills
// PUT /api/crew/admin/skills/:skill
func (h *CrewHandler) AdminSaveSkill(c *gin.Context) {
	user, ok := crewSuperadmin(c)
	if !ok {
		return
	}
	skill, ok := crewSkillInput(c)
	if !ok {
		return
	}
	if _, err := h.repo.SaveGlobalSkill(user.ID, skill); err != nil {
		crewNotesFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// DELETE /api/crew/admin/skills/:skill
func (h *CrewHandler) AdminDeleteSkill(c *gin.Context) {
	if _, ok := crewSuperadmin(c); !ok {
		return
	}
	if err := h.repo.DeleteGlobalSkill(c.Param("skill")); err != nil {
		crewFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// ---- Agents of users

// OwnAgents lists what somebody has made, with everything only they may read,
// and what is on offer for it.
// GET /api/crew/agents
func (h *CrewHandler) OwnAgents(c *gin.Context) {
	user, ok := crewUser(c)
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
	agents = slices.DeleteFunc(agents, func(a models.CrewAgent) bool { return a.OwnerID != user.ID })
	c.JSON(http.StatusOK, gin.H{"agents": agents, "most": settings.AgentsPerUser, "internet": settings.AgentInternet, "voices": models.CrewVoices})
}

// agentText checks what an agent of the superadmin and one of a user have in common.
func (h *CrewHandler) agentText(c *gin.Context, input *models.CrewAgent) (problem string, ok bool) {
	persona, ok := h.persona(c, input.Persona())
	if !ok {
		return "", false
	}
	input.PersonaText, input.PersonaName, input.PersonaAvatar = persona.Text, persona.Name, persona.Avatar
	description, fits := models.CleanCrewLine(input.Description, models.CrewMaxDescription)
	input.Description = description
	input.Role, _ = models.CleanCrewBody(input.Role)
	_, voiceOK := models.CrewVoiceNamed(input.Voice)
	switch {
	case !models.ValidCrewAgentName(input.Name):
		problem = "Der Name ist ein Wort aus 2 bis 24 Buchstaben, Ziffern oder Unterstrichen, damit @Name funktioniert"
	case models.CrewNameOffends(input.Name):
		problem = crewBadName
	case !fits:
		problem = "Die Beschreibung ist zu lang (höchstens " + strconv.Itoa(models.CrewMaxDescription) + " Zeichen)"
	case input.Role == "" || utf8.RuneCountInString(input.Role) > models.CrewMaxRole:
		problem = "Beschreib die Aufgabe mit höchstens " + strconv.Itoa(models.CrewMaxRole) + " Zeichen"
	case !voiceOK && input.Voice != "":
		problem = "Diese Stimme gibt es nicht"
	}
	return problem, true
}

// SaveOwnAgent takes only what a user decides: no length, no limits.
// POST /api/crew/agents
// PUT /api/crew/agents/:agent
func (h *CrewHandler) SaveOwnAgent(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	var wish struct {
		Name          string `json:"name"`
		Description   string `json:"description"`
		Role          string `json:"role"`
		ModelID       string `json:"model_id"`
		VoiceModelID  string `json:"voice_model_id"`
		Internet      bool   `json:"internet"`
		PersonaText   string `json:"persona_text"`
		PersonaName   string `json:"persona_name"`
		PersonaAvatar string `json:"persona_avatar"`
		Voice         string `json:"voice"`
	}
	if !crewBind(c, &wish) {
		return
	}
	input := models.CrewAgent{ID: c.Param("agent"), Name: wish.Name, Description: wish.Description, Role: wish.Role, ModelID: wish.ModelID, VoiceModelID: wish.VoiceModelID,
		Internet: wish.Internet, PersonaText: wish.PersonaText, PersonaName: wish.PersonaName, PersonaAvatar: wish.PersonaAvatar, Voice: wish.Voice}
	problem, ok := h.agentText(c, &input)
	if !ok {
		return
	}
	settings, err := h.repo.Settings()
	if err != nil {
		crewFail(c, err)
		return
	}
	list, err := h.repo.Models()
	if err != nil {
		crewFail(c, err)
		return
	}
	for _, id := range []string{input.ModelID, input.VoiceModelID} {
		if problem == "" && id != "" && !slices.ContainsFunc(list, func(m models.CrewModel) bool { return m.ID == id && m.UserChoice }) {
			problem = "Dieses Modell steht nicht zur Wahl"
		}
	}
	if problem != "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": problem})
		return
	}
	id, err := h.repo.SaveOwnAgent(user.ID, input, settings.AgentsPerUser)
	if err != nil {
		crewNotesFail(c, err)
		return
	}
	h.hub.ToAll(crewEvent{Type: "sync"})
	c.JSON(http.StatusOK, gin.H{"id": id})
}

// DELETE /api/crew/agents/:agent
func (h *CrewHandler) DeleteOwnAgent(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	id := c.Param("agent")
	channels, err := h.repo.DeleteOwnAgent(user.ID, id)
	if err != nil {
		crewFail(c, err)
		return
	}
	h.agentGone(id, channels)
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (h *CrewHandler) agentGone(id string, channels []string) {
	for _, channel := range channels {
		h.engine.StopAgent(channel, id)
		h.sync(channel)
	}
	h.hub.ToAll(crewEvent{Type: "sync"})
}

// TryOwnAgent answers with a persona that is not saved yet.
// POST /api/crew/agents/:agent/try
func (h *CrewHandler) TryOwnAgent(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	agent, err := h.repo.Agent(c.Param("agent"))
	if err == nil && agent.OwnerID != user.ID {
		err = repository.ErrCrewNotFound
	}
	if err != nil {
		crewFail(c, err)
		return
	}
	h.try(c, user, "")
}

// VoiceSample plays a voice before an agent gets it. It costs a fraction of a
// cent and counts against the budget of whoever listens.
// GET /api/crew/voices/:file
func (h *CrewHandler) VoiceSample(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	h.playVoice(c, user, "")
}

func (h *CrewHandler) playVoice(c *gin.Context, user *models.User, serverID string) {
	sound, err := h.engine.TryVoice(c.Request.Context(), user.ID, serverID, strings.TrimSuffix(c.Param("file"), ".mp3"))
	if err != nil {
		h.crewVoiceFail(c, err)
		return
	}
	c.Header("Content-Type", "audio/mpeg")
	c.Data(http.StatusOK, "audio/mpeg", sound)
}
