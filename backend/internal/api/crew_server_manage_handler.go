package api

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
)

// What the superadmin does for the whole app, the owner of a server with an
// account of its own does for this server: agents, models and skills. The checks
// are the same (crew_agents_handler.go), only the place is another one.

// furnished lets in the owner of a server that has an account.
func (h *CrewHandler) furnished(c *gin.Context) (*models.User, models.CrewServerAI, bool) {
	user, ok := h.serverOwner(c)
	if !ok {
		return nil, models.CrewServerAI{}, false
	}
	own, _, err := h.repo.ServerAI(c.Param("id"))
	if err != nil {
		crewFail(c, err)
		return nil, own, false
	}
	return user, own, true
}

// ServerSetup is AdminSetup for one server.
// GET /api/crew/servers/:id/ai/setup
func (h *CrewHandler) ServerSetup(c *gin.Context) {
	if _, _, ok := h.furnished(c); !ok {
		return
	}
	id := c.Param("id")
	all, err := h.repo.Agents(id)
	if err != nil {
		crewFail(c, err)
		return
	}
	agents := []models.CrewAgent{}
	for _, agent := range all {
		// What members bring along is theirs, also what they have told it to do
		if agent.ServerID == id {
			agents = append(agents, agent)
		}
	}
	list, err := h.repo.ServerModels(id)
	if err != nil {
		crewFail(c, err)
		return
	}
	skills, err := h.repo.Skills(id)
	if err != nil {
		crewFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"agents": agents, "models": list, "skills": skills, "voices": models.CrewVoices})
}

// SaveServerAgent: POST /api/crew/servers/:id/ai/agents and PUT /api/crew/servers/:id/ai/agents/:agent
func (h *CrewHandler) SaveServerAgent(c *gin.Context) {
	user, _, ok := h.furnished(c)
	if !ok {
		return
	}
	id := c.Param("id")
	list, err := h.repo.ServerModels(id)
	if err != nil {
		crewFail(c, err)
		return
	}
	input, ok := h.agentInput(c, list, true)
	if !ok {
		return
	}
	saved, err := h.repo.SaveServerAgent(id, user.ID, input)
	if errors.Is(err, repository.ErrCrewTooManyAgents) {
		c.JSON(http.StatusConflict, gin.H{"error": "Mehr als " + strconv.Itoa(models.CrewMaxServerAgent) + " Agenten gehen auf einem Server nicht"})
		return
	}
	if err != nil {
		crewFail(c, err)
		return
	}
	h.syncServer(id)
	c.JSON(http.StatusOK, gin.H{"id": saved})
}

// DELETE /api/crew/servers/:id/ai/agents/:agent
func (h *CrewHandler) DeleteServerAgent(c *gin.Context) {
	user, _, ok := h.furnished(c)
	if !ok {
		return
	}
	channels, err := h.repo.DeleteServerAgent(c.Param("id"), user.ID, c.Param("agent"))
	if err != nil {
		crewFail(c, err)
		return
	}
	for _, channel := range channels {
		h.engine.StopAgent(channel, c.Param("agent"))
		h.sync(channel)
	}
	h.serverDone(c, nil)
}

// POST /api/crew/servers/:id/ai/agents/:agent/try
func (h *CrewHandler) TryServerAgent(c *gin.Context) {
	user, _, ok := h.furnished(c)
	if !ok {
		return
	}
	if _, ok := h.agentOf(c, c.Param("id")); ok {
		h.try(c, user, "")
	}
}

// GET /api/crew/servers/:id/ai/voices/:file
func (h *CrewHandler) ServerVoiceSample(c *gin.Context) {
	if user, _, ok := h.furnished(c); ok {
		h.playVoice(c, user, c.Param("id"))
	}
}

// GET /api/crew/servers/:id/ai/catalog
func (h *CrewHandler) ServerCatalog(c *gin.Context) {
	if _, own, ok := h.furnished(c); ok {
		h.writeCatalog(c, own.ZDROnly)
	}
}

// POST /api/crew/servers/:id/ai/tempo
func (h *CrewHandler) ServerMeasure(c *gin.Context) {
	if user, _, ok := h.furnished(c); ok {
		h.measure(c, user, c.Param("id"))
	}
}

// PUT /api/crew/servers/:id/ai/models
func (h *CrewHandler) SaveServerModels(c *gin.Context) {
	user, _, ok := h.furnished(c)
	if !ok {
		return
	}
	id := c.Param("id")
	known, err := h.repo.ServerModels(id)
	if err != nil {
		crewFail(c, err)
		return
	}
	list, ok := h.wantedModels(c, known)
	if !ok {
		return
	}
	if len(list) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Ein Modell muss bleiben, sonst antwortet hier kein Agent"})
		return
	}
	h.serverDone(c, h.repo.SaveServerModels(id, user.ID, list))
}

// SaveServerSkill: POST /api/crew/servers/:id/ai/skills and PUT /api/crew/servers/:id/ai/skills/:skill
func (h *CrewHandler) SaveServerSkill(c *gin.Context) {
	user, _, ok := h.furnished(c)
	if !ok {
		return
	}
	skill, ok := crewSkillInput(c)
	if !ok {
		return
	}
	skill.ChannelID = c.Param("id")
	if _, err := h.repo.SaveSkill(user.ID, skill); err != nil {
		crewNotesFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// DELETE /api/crew/servers/:id/ai/skills/:skill
func (h *CrewHandler) DeleteServerSkill(c *gin.Context) {
	user, _, ok := h.furnished(c)
	if !ok {
		return
	}
	if err := h.repo.DeleteSkill(c.Param("id"), user.ID, c.Param("skill")); err != nil {
		crewFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}
