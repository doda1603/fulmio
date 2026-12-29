package api

import (
	"errors"
	"log"
	"net/http"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
)

// Servers: circles of people with channels of their own. What somebody may do
// decides the repository, by the role (see models/crew_servers.go).

// syncServer makes the devices of everybody in it load their list again, and of
// others who should hear of it.
func (h *CrewHandler) syncServer(serverID string, others ...string) {
	ids, err := h.repo.ServerMemberIDs(serverID)
	if err != nil {
		log.Printf("crew sync server: %v", err)
	}
	h.hub.ToUsers(append(ids, others...), crewEvent{Type: "sync", Server: serverID})
}

// arrived shows everybody somebody who is new in a server.
func (h *CrewHandler) arrived(arrival repository.CrewArrival) {
	if arrival.ChannelID != "" {
		h.sync(arrival.ChannelID)
	}
	h.syncServer(arrival.ServerID)
}

// parted takes away from somebody what they no longer may read.
func (h *CrewHandler) parted(serverID, userID string, parting repository.CrewParting) {
	h.engine.AccountChecked(serverID)
	for _, id := range parting.Lost {
		h.voice.Kick(id, userID)
		h.engine.Refresh(id)
		h.hub.ToUsers([]string{userID}, crewEvent{Type: "gone", Channel: id})
	}
	h.dropped(parting.Removed)
	if parting.ChannelID != "" {
		h.sync(parting.ChannelID)
	}
	h.keeper.Wake()
	h.syncServer(serverID, userID)
}

// dropped ends everything that still goes on in channels that are deleted.
func (h *CrewHandler) dropped(channels []string) {
	for _, id := range channels {
		h.engine.Stop(id, "")
		h.voice.Kick(id, "")
	}
}

type crewServerInput struct {
	Name string `json:"name"`
}

func (input *crewServerInput) clean(c *gin.Context) bool {
	var ok bool
	if input.Name, ok = models.CleanCrewLine(input.Name, models.CrewMaxName); input.Name == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Der Server braucht einen Namen"})
		return false
	}
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Der Name ist zu lang (höchstens " + strconv.Itoa(models.CrewMaxName) + " Zeichen)"})
		return false
	}
	return crewNameFits(c, input.Name)
}

// POST /api/crew/servers
func (h *CrewHandler) CreateServer(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	var input crewServerInput
	if !crewBind(c, &input) || !input.clean(c) {
		return
	}
	most := models.CrewMaxServers
	if user.IsSuperadmin() {
		most = 1000
	}
	id, channelID, err := h.repo.CreateServer(user.ID, input.Name, most)
	if err != nil {
		crewFail(c, err)
		return
	}
	h.syncServer(id)
	c.JSON(http.StatusCreated, gin.H{"id": id, "channel_id": channelID})
}

// PUT /api/crew/servers/:id
func (h *CrewHandler) RenameServer(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	var input crewServerInput
	if !crewBind(c, &input) || !input.clean(c) {
		return
	}
	h.serverDone(c, h.repo.RenameServer(c.Param("id"), user.ID, input.Name))
}

func (h *CrewHandler) serverDone(c *gin.Context, err error, others ...string) {
	if err != nil {
		crewFail(c, err)
		return
	}
	h.syncServer(c.Param("id"), others...)
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// DELETE /api/crew/servers/:id
func (h *CrewHandler) DeleteServer(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	id := c.Param("id")
	members, err := h.repo.ServerMemberIDs(id)
	if err != nil {
		crewFail(c, err)
		return
	}
	channels, err := h.repo.DeleteServer(id, user.ID)
	if err != nil {
		crewFail(c, err)
		return
	}
	h.serverGone(id, members, channels)
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// serverGone takes a deleted server away from everybody who was in it.
func (h *CrewHandler) serverGone(id string, members, channels []string) {
	h.dropped(channels)
	h.keeper.Wake()
	for _, channel := range channels {
		h.hub.ToUsers(members, crewEvent{Type: "gone", Channel: channel})
	}
	h.hub.ToUsers(members, crewEvent{Type: "sync", Server: id})
}

// serverRole answers 404 for somebody who is not in the server.
func (h *CrewHandler) serverRole(c *gin.Context) (string, bool) {
	user, ok := crewUser(c)
	if !ok {
		return "", false
	}
	role, err := h.repo.ServerRole(c.Param("id"), user.ID)
	if err == nil && role == "" {
		err = repository.ErrCrewNotFound
	}
	if err != nil {
		crewFail(c, err)
		return "", false
	}
	return role, true
}

// ServerMembers also names who is asked and which link works, for those who may invite.
// GET /api/crew/servers/:id/members
func (h *CrewHandler) ServerMembers(c *gin.Context) {
	role, ok := h.serverRole(c)
	if !ok {
		return
	}
	id := c.Param("id")
	members, err := h.repo.ServerMembers(id)
	if err != nil {
		crewFail(c, err)
		return
	}
	answer := gin.H{"members": members, "invited": []models.CrewPerson{}, "link": models.CrewInviteLink{}}
	if models.CrewLeads(role) {
		if answer["invited"], err = h.repo.Invited(id); err == nil {
			answer["link"], err = h.repo.InviteLink(id, time.Now())
		}
		if err != nil {
			crewFail(c, err)
			return
		}
	}
	c.JSON(http.StatusOK, answer)
}

// PUT /api/crew/servers/:id/members/:user
func (h *CrewHandler) SetServerRole(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	var input struct {
		Role string `json:"role"`
	}
	if !crewBind(c, &input) {
		return
	}
	if input.Role != models.CrewRoleOwner && input.Role != models.CrewRoleMod && input.Role != models.CrewRoleMember {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Unbekannte Rolle"})
		return
	}
	err := h.repo.SetRole(c.Param("id"), user.ID, c.Param("user"), input.Role)
	if err == nil && input.Role == models.CrewRoleOwner {
		h.engine.AccountChecked(c.Param("id"))
	}
	h.serverDone(c, err)
}

// DELETE /api/crew/servers/:id/members/:user
func (h *CrewHandler) RemoveFromServer(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	id, target := c.Param("id"), c.Param("user")
	parting, err := h.repo.RemoveFromServer(id, user.ID, target)
	if err != nil {
		crewFail(c, err)
		return
	}
	h.parted(id, target, parting)
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// POST /api/crew/servers/:id/leave
func (h *CrewHandler) LeaveServer(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	id := c.Param("id")
	parting, err := h.repo.LeaveServer(id, user.ID)
	if err != nil {
		crewFail(c, err)
		return
	}
	h.parted(id, user.ID, parting)
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// PUT /api/crew/servers/:id/notify
func (h *CrewHandler) SetServerNotify(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	level, ok := crewNotifyInput(c)
	if !ok {
		return
	}
	if err := h.repo.SetServerNotify(c.Param("id"), user.ID, level); err != nil {
		crewFail(c, err)
		return
	}
	h.hub.ToUsers([]string{user.ID}, crewEvent{Type: "sync"})
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// ---- Invitations

// POST /api/crew/servers/:id/invite
func (h *CrewHandler) CreateInvite(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	link, err := h.repo.CreateInvite(c.Param("id"), user.ID)
	if err != nil {
		crewFail(c, err)
		return
	}
	c.JSON(http.StatusOK, link)
}

// DELETE /api/crew/servers/:id/invite
func (h *CrewHandler) RevokeInvite(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	if err := h.repo.RevokeInvite(c.Param("id"), user.ID); err != nil {
		crewFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func crewInviteFail(c *gin.Context, err error) {
	if errors.Is(err, repository.ErrCrewNotFound) {
		c.JSON(http.StatusNotFound, gin.H{"error": "Der Einladungslink ist abgelaufen oder wurde ersetzt"})
		return
	}
	crewFail(c, err)
}

// InviteInfo says where a link leads, before somebody follows it.
// GET /api/crew/invites/:code
func (h *CrewHandler) InviteInfo(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	info, err := h.repo.InviteInfo(c.Param("code"), user.ID)
	if err != nil {
		crewInviteFail(c, err)
		return
	}
	c.JSON(http.StatusOK, info)
}

// POST /api/crew/invites/:code
func (h *CrewHandler) JoinByInvite(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	arrival, err := h.repo.JoinByInvite(c.Param("code"), user.ID)
	if err != nil {
		crewInviteFail(c, err)
		return
	}
	h.arrived(arrival)
	c.JSON(http.StatusOK, gin.H{"server_id": arrival.ServerID, "channel_id": arrival.ChannelID})
}

// Invite asks somebody by name. They are in once they have agreed, not before.
// POST /api/crew/servers/:id/invitations
func (h *CrewHandler) Invite(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	// Before looking for a name: only who may invite learns whether there is one
	role, ok := h.serverRole(c)
	if !ok {
		return
	}
	if !models.CrewLeads(role) {
		crewFail(c, repository.ErrCrewForbidden)
		return
	}
	peer, ok := h.crewPeer(c, user)
	if !ok {
		return
	}
	if peer.quiet {
		peer.id = ""
	}
	fresh, member, err := h.repo.Invite(c.Param("id"), user.ID, peer.id, peer.name)
	if err != nil {
		crewFail(c, err)
		return
	}
	if fresh && peer.id != "" {
		h.hub.ToUsers([]string{peer.id}, crewEvent{Type: "sync"})
		h.invited(peer.id, user.Username, c.Param("id"))
	}
	c.JSON(http.StatusOK, gin.H{"username": peer.name, "fresh": fresh, "member": member})
}

// invited sends the push message about an invitation.
func (h *CrewHandler) invited(userID, by, serverID string) {
	list, err := h.repo.Invitations(userID)
	if err != nil {
		log.Printf("crew invited: %v", err)
		return
	}
	for _, invitation := range list {
		if invitation.ServerID == serverID {
			h.pusher.AnnounceInvitation(userID, by, invitation)
		}
	}
}

// DELETE /api/crew/servers/:id/invitations/:user
func (h *CrewHandler) Uninvite(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	invited, err := h.repo.Uninvite(c.Param("id"), user.ID, c.Param("user"))
	if err != nil {
		crewFail(c, err)
		return
	}
	h.hub.ToUsers([]string{invited}, crewEvent{Type: "sync"})
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// AnswerInvitation: POST /api/crew/invitations/:id
func (h *CrewHandler) AnswerInvitation(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	var input struct {
		Accept bool `json:"accept"`
	}
	if !crewBind(c, &input) {
		return
	}
	arrival, err := h.repo.AnswerInvitation(c.Param("id"), user.ID, input.Accept)
	if errors.Is(err, repository.ErrCrewNotFound) {
		c.JSON(http.StatusNotFound, gin.H{"error": "Die Einladung gibt es nicht mehr"})
		return
	}
	if err != nil {
		crewFail(c, err)
		return
	}
	if input.Accept {
		h.arrived(arrival)
	} else {
		h.hub.ToUsers([]string{user.ID}, crewEvent{Type: "sync"})
	}
	c.JSON(http.StatusOK, gin.H{"server_id": arrival.ServerID, "channel_id": arrival.ChannelID})
}
