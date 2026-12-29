package api

import (
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
)

// Who may reach whom: strangers ask first, anybody can be blocked, and the
// superadmin deletes what does not belong here.

// crewPeer is somebody a request names. id is empty if there is no such account
// or it may not use Crew: whoever asks must not learn which.
type crewPeer struct {
	id   string
	name string
	// quiet: they have blocked the one who asks
	quiet bool
}

// crewPeer reads the name and answers itself if nothing can come of it.
func (h *CrewHandler) crewPeer(c *gin.Context, user *models.User) (crewPeer, bool) {
	var input struct {
		Username string `json:"username"`
	}
	if !crewBindAgain(c, &input) {
		return crewPeer{}, false
	}
	name, fits := models.CleanCrewLine(strings.TrimPrefix(strings.TrimSpace(input.Username), "@"), models.CrewMaxPeerName)
	if name == "" || !fits {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Das ist kein Benutzername"})
		return crewPeer{}, false
	}
	peer := crewPeer{name: name}
	account, err := h.users.GetUserByUsername(name)
	if err != nil {
		crewFail(c, err)
		return peer, false
	}
	if account == nil || !account.EffectiveModules().Crew {
		return peer, true
	}
	if account.ID == user.ID {
		crewFail(c, repository.ErrCrewSelf)
		return peer, false
	}
	mine, err := h.repo.HasBlocked(user.ID, account.ID)
	if err == nil && mine {
		c.JSON(http.StatusConflict, gin.H{"error": "Du hast " + account.Username + " blockiert. Heb das zuerst auf."})
		return peer, false
	}
	if err == nil {
		peer.quiet, err = h.repo.HasBlocked(account.ID, user.ID)
	}
	if err != nil {
		crewFail(c, err)
		return peer, false
	}
	peer.id = account.ID
	return peer, true
}

// crewBindAgain leaves the body for a second look.
func crewBindAgain(c *gin.Context, into any) bool {
	if err := c.ShouldBindBodyWithJSON(into); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Die Anfrage ist unvollständig"})
		return false
	}
	return true
}

// OpenDirect begins a conversation with one person, or finds the one there is.
// People who share no server and have never written get a request first. That
// part answers the same for every name, also for one nobody has.
// POST /api/crew/direct
func (h *CrewHandler) OpenDirect(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	peer, ok := h.crewPeer(c, user)
	if !ok {
		return
	}
	if peer.id != "" && h.openKnown(c, user, peer) {
		return
	}
	var input struct {
		Body string `json:"body"`
	}
	if !crewBindAgain(c, &input) {
		return
	}
	if strings.TrimSpace(input.Body) == "" {
		c.JSON(http.StatusOK, gin.H{"stranger": true})
		return
	}
	body, fits := models.CleanCrewBody(input.Body)
	if !fits || len([]rune(body)) > models.CrewMaxRequest {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Die Anfrage ist zu lang (höchstens " + strconv.Itoa(models.CrewMaxRequest) + " Zeichen)"})
		return
	}
	// Whoever writes to somebody for the first time does it properly. It is the same for every name.
	if word := models.CrewOffence(body); word != "" {
		c.JSON(http.StatusUnprocessableEntity, gin.H{"error": "Der Filter lässt „" + models.CrewPreview(word, 40) + "“ in einer Anfrage nicht zu"})
		return
	}
	if err := h.repo.Ask(user.ID, peer.id, peer.name, body, peer.quiet); err != nil {
		crewFail(c, err)
		return
	}
	if peer.id != "" && !peer.quiet {
		// Not if it was declined before and sent again: then it does not get through
		if id, err := h.repo.RequestFrom(peer.id, user.ID); err == nil && id != "" {
			h.hub.ToUsers([]string{peer.id}, crewEvent{Type: "sync"})
			h.pusher.AnnounceRequest(peer.id, user.ID, user.Username)
		}
	}
	c.JSON(http.StatusOK, gin.H{"asked": true})
}

// openKnown opens the conversation if nobody has to ask, or if the other one has.
func (h *CrewHandler) openKnown(c *gin.Context, user *models.User, peer crewPeer) (done bool) {
	waiting, err := h.repo.RequestFrom(user.ID, peer.id)
	if err != nil {
		crewFail(c, err)
		return true
	}
	if waiting != "" {
		h.accept(c, user, waiting)
		return true
	}
	knows, err := h.repo.Knows(user.ID, peer.id)
	if err != nil {
		crewFail(c, err)
		return true
	}
	if !knows {
		return false
	}
	id, err := h.repo.OpenDirect(user.ID, peer.id)
	if err != nil {
		crewFail(c, err)
		return true
	}
	// Also the other one, whose list keeps it back until the first message or call
	h.hub.ToUsers([]string{user.ID, peer.id}, crewEvent{Type: "sync"})
	c.JSON(http.StatusOK, gin.H{"id": id})
	return true
}

func (h *CrewHandler) accept(c *gin.Context, user *models.User, requestID string) {
	channelID, sent, err := h.repo.AcceptRequest(requestID, user.ID)
	if err != nil {
		crewRequestFail(c, err)
		return
	}
	h.hub.ToUsers([]string{user.ID, sent.Message.AuthorID}, crewEvent{Type: "sync"})
	h.pusher.AnnounceAccepted(sent.Message.AuthorID, user.Username, channelID)
	c.JSON(http.StatusOK, gin.H{"id": channelID})
}

func crewRequestFail(c *gin.Context, err error) {
	if errors.Is(err, repository.ErrCrewNotFound) {
		c.JSON(http.StatusNotFound, gin.H{"error": "Die Anfrage gibt es nicht mehr"})
		return
	}
	crewFail(c, err)
}

// AnswerRequest: POST /api/crew/requests/:id
func (h *CrewHandler) AnswerRequest(c *gin.Context) {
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
	if input.Accept {
		h.accept(c, user, c.Param("id"))
		return
	}
	h.safetyDone(c, user, h.repo.DeclineRequest(c.Param("id"), user.ID))
}

// DELETE /api/crew/requests/:id
func (h *CrewHandler) WithdrawRequest(c *gin.Context) {
	if user, ok := crewUser(c); ok {
		h.safetyDone(c, user, h.repo.WithdrawRequest(c.Param("id"), user.ID))
	}
}

func (h *CrewHandler) safetyDone(c *gin.Context, user *models.User, err error) {
	if err != nil {
		crewFail(c, err)
		return
	}
	h.hub.ToUsers([]string{user.ID}, crewEvent{Type: "sync"})
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// Block says nothing to the other one, and nothing about whether there is one.
// PUT /api/crew/blocks/:user
func (h *CrewHandler) Block(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	other := c.Param("user")
	if other == user.ID {
		crewFail(c, repository.ErrCrewSelf)
		return
	}
	channelID, err := h.repo.Block(user.ID, other)
	if err == nil && channelID != "" {
		h.voice.Kick(channelID, user.ID)
	}
	h.safetyDone(c, user, err)
}

// DELETE /api/crew/blocks/:user
func (h *CrewHandler) Unblock(c *gin.Context) {
	if user, ok := crewUser(c); ok {
		h.safetyDone(c, user, h.repo.Unblock(user.ID, c.Param("user")))
	}
}

// safetyFor is the part of the state about requests and blocks.
func (h *CrewHandler) safetyFor(userID string) (requests []models.CrewRequest, sent []models.CrewSentRequest, blocked []models.CrewPerson, err error) {
	if requests, err = h.repo.Requests(userID); err != nil {
		return
	}
	if sent, err = h.repo.SentRequests(userID); err != nil {
		return
	}
	blocked, err = h.repo.Blocked(userID)
	return
}

// ---- For the superadmin

// DELETE /api/crew/admin/messages/:id
func (h *CrewHandler) AdminDeleteMessage(c *gin.Context) {
	user, ok := crewSuperadmin(c)
	if !ok {
		return
	}
	id, ok := crewMessageID(c)
	if !ok {
		return
	}
	sent, err := h.repo.ModerateMessage(id, user.ID)
	if err != nil {
		crewFail(c, err)
		return
	}
	h.keeper.Wake()
	h.announce(sent)
	h.sync(sent.Channel.ID)
	c.JSON(http.StatusOK, gin.H{"message": sent.Message})
}
