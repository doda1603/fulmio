package api

import (
	"log"
	"net/http"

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
	identity, account, err := h.repo.Identity(user.ID)
	if err != nil {
		crewFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"identity": identity, "account": account})
}

// crewKeysInput is what a device sends of the keys. Proof shows that it has the
// account key, which only comes with the password or the recovery code: with a
// stolen session somebody could set up their own keys otherwise, and everybody
// would encrypt for them.
type crewKeysInput struct {
	models.CrewIdentity
	Proof string `json:"proof"`
	// Was is only for SetKeySecret
	Was string `json:"was"`
}

func (h *CrewHandler) keysFrom(c *gin.Context) (user *models.User, input crewKeysInput, ok bool) {
	if user, ok = h.encrypter(c); !ok || !crewBind(c, &input) {
		return nil, input, false
	}
	if input.Proof == "" {
		tooOld(c)
		return nil, input, false
	}
	if !input.Valid() {
		fail(c, http.StatusBadRequest, "Die Anfrage ist unvollständig")
		return nil, input, false
	}
	return user, input, true
}

// SetKeys stores new keys of an account.
// PUT /api/crew/keys
func (h *CrewHandler) SetKeys(c *gin.Context) {
	user, input, ok := h.keysFrom(c)
	if !ok {
		return
	}
	if err := h.repo.AddIdentity(user.ID, input.CrewIdentity, input.Proof); err != nil {
		crewFail(c, err)
		return
	}
	h.keysChanged(user.ID, true)
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// SetKeySecret stores the private keys once more, with earlier ones or for another account key.
// PUT /api/crew/keys/secret
func (h *CrewHandler) SetKeySecret(c *gin.Context) {
	user, input, ok := h.keysFrom(c)
	if !ok {
		return
	}
	if err := h.repo.SetSecret(user.ID, input.CrewIdentity, input.Was, input.Proof); err != nil {
		crewFail(c, err)
		return
	}
	h.keysChanged(user.ID, false)
	c.JSON(http.StatusOK, gin.H{"ok": true})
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
