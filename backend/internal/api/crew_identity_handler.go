package api

import (
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
)

// Keys for encrypted conversations between two people, see models/crew_identity.go.

// encrypts says whether an account can use keys. Whoever has some keeps them,
// otherwise a changed setting would close conversations to those in them.
func (h *CrewHandler) encrypts(user *models.User) (bool, error) {
	if user.MayEncrypt() {
		return true, nil
	}
	return h.repo.HasKeys(user.ID)
}

func (h *CrewHandler) encrypter(c *gin.Context) (*models.User, bool) {
	user, ok := crewUser(c)
	if !ok {
		return nil, false
	}
	may, err := h.encrypts(user)
	if err == nil && !may {
		err = repository.ErrCrewNotFound
	}
	if err != nil {
		crewFail(c, err)
		return nil, false
	}
	return user, true
}

// samePassword asks for the password of the account once more, before something
// happens that a stolen session must not be able to do. A wrong one is 403: 401 would end the session.
func (h *CrewHandler) samePassword(c *gin.Context, user *models.User, password string) bool {
	if password != "" && (h.users.ValidatePassword(user, password) || h.users.ValidatePassword(user, strings.TrimSpace(password))) {
		return true
	}
	fail(c, http.StatusForbidden, "Das Passwort stimmt nicht.")
	return false
}

// keysChanged tells the other devices of the account, and with new keys also
// everybody it has a conversation with.
func (h *CrewHandler) keysChanged(userID string, everybody bool) {
	ids := []string{userID}
	if everybody {
		partners, err := h.repo.KeyPartners(userID)
		if err != nil {
			log.Printf("crew keys: %v", err)
		}
		ids = append(ids, partners...)
	}
	h.hub.ToUsers(ids, crewEvent{Type: "keys", User: userID})
}

// GET /api/crew/keys
func (h *CrewHandler) Keys(c *gin.Context) {
	user, ok := h.encrypter(c)
	if !ok {
		return
	}
	identity, err := h.repo.Identity(user.ID)
	if err != nil {
		crewFail(c, err)
		return
	}
	until, err := h.repo.PassUntil(user.ID, time.Now())
	if err != nil {
		crewFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"identity": identity, "pass_until": until})
}

// SetKeys stores the keys of an account. That takes the password, also for the
// first ones: with a stolen session somebody could set up their own otherwise,
// and everybody would encrypt for them.
// PUT /api/crew/keys
func (h *CrewHandler) SetKeys(c *gin.Context) {
	user, ok := h.encrypter(c)
	if !ok {
		return
	}
	var input struct {
		models.CrewIdentity
		Password string `json:"password"`
	}
	if !crewBind(c, &input) {
		return
	}
	if !input.Valid() {
		fail(c, http.StatusBadRequest, "Die Anfrage ist unvollständig")
		return
	}
	if !h.samePassword(c, user, input.Password) {
		return
	}
	if err := h.repo.AddIdentity(user.ID, input.CrewIdentity); err != nil {
		crewFail(c, err)
		return
	}
	h.keysChanged(user.ID, true)
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// SetKeyRecovery replaces the recovery code.
// PUT /api/crew/keys/recovery
func (h *CrewHandler) SetKeyRecovery(c *gin.Context) {
	user, ok := h.encrypter(c)
	if !ok {
		return
	}
	var input struct {
		Version  int             `json:"version"`
		Slot     models.CrewSlot `json:"slot"`
		Password string          `json:"password"`
	}
	if !crewBind(c, &input) {
		return
	}
	if !input.Slot.Valid(models.CrewSlotRecovery) {
		fail(c, http.StatusBadRequest, "Die Anfrage ist unvollständig")
		return
	}
	if !h.samePassword(c, user, input.Password) {
		return
	}
	if err := h.repo.SetRecovery(user.ID, input.Version, input.Slot); err != nil {
		crewFail(c, err)
		return
	}
	h.keysChanged(user.ID, false)
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// AddKeyPass lets in one more device for ten minutes.
// PUT /api/crew/keys/pass
func (h *CrewHandler) AddKeyPass(c *gin.Context) {
	user, ok := h.encrypter(c)
	if !ok {
		return
	}
	var input struct {
		Version int             `json:"version"`
		Slot    models.CrewSlot `json:"slot"`
	}
	if !crewBind(c, &input) {
		return
	}
	if !input.Slot.Valid(models.CrewSlotDevice) {
		fail(c, http.StatusBadRequest, "Die Anfrage ist unvollständig")
		return
	}
	now := time.Now()
	// The keeper does that every hour, but only where files are set up
	if err := h.repo.SweepPasses(now); err != nil {
		log.Printf("crew keys: %v", err)
	}
	until := now.Add(models.CrewPassTime)
	if err := h.repo.KeepPass(user.ID, input.Version, input.Slot, until); err != nil {
		crewFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"until": until})
}

// DELETE /api/crew/keys/pass
func (h *CrewHandler) DropKeyPass(c *gin.Context) {
	user, ok := h.encrypter(c)
	if !ok {
		return
	}
	if err := h.repo.DropPass(user.ID); err != nil {
		crewFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// ClaimKeyPass hands out what the code of another device opens, once.
// POST /api/crew/keys/pass/claim
func (h *CrewHandler) ClaimKeyPass(c *gin.Context) {
	user, ok := h.encrypter(c)
	if !ok {
		return
	}
	slot, err := h.repo.ClaimPass(user.ID, time.Now())
	if err != nil {
		crewFail(c, err)
		return
	}
	if slot != nil {
		// The device that shows the code says that it was used
		h.keysChanged(user.ID, false)
	}
	c.JSON(http.StatusOK, gin.H{"slot": slot})
}

// PeerKeys are the public keys of the other person in a direct channel.
// GET /api/crew/channels/:id/peer-keys
func (h *CrewHandler) PeerKeys(c *gin.Context) {
	user, ok := h.encrypter(c)
	if !ok {
		return
	}
	peer, identities, err := h.repo.PeerIdentities(c.Param("id"), user.ID)
	if err != nil {
		crewFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"user": peer, "identities": identities})
}

// SealedLines are encrypted texts for the search on a device.
// GET /api/crew/channels/:id/sealed?before=
func (h *CrewHandler) SealedLines(c *gin.Context) {
	access, ok := h.access(c)
	if !ok {
		return
	}
	lines, more, err := h.repo.SealedLines(access, crewNumber(c, "before"))
	if err != nil {
		crewFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"lines": lines, "more": more})
}

// Words is the list of the filter, for texts only the devices can read.
// GET /api/crew/words
func (h *CrewHandler) Words(c *gin.Context) {
	if _, ok := h.encrypter(c); !ok {
		return
	}
	add, allow, err := h.repo.Words()
	if err != nil {
		crewFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"list": models.CrewWordLines(), "add": add, "allow": allow})
}
