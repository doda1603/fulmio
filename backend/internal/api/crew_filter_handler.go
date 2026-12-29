package api

import (
	"net/http"
	"slices"
	"strconv"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/models"
)

const crewBadName = "Dieser Name geht nicht, bitte wähle einen anderen"

// crewNameFits answers itself if the filter finds something in a name.
func crewNameFits(c *gin.Context, names ...string) bool {
	if slices.ContainsFunc(names, models.CrewNameOffends) {
		c.JSON(http.StatusBadRequest, gin.H{"error": crewBadName})
		return false
	}
	return true
}

// SetFilter: PUT /api/crew/filter
func (h *CrewHandler) SetFilter(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	var input models.CrewFilter
	if !crewBind(c, &input) {
		return
	}
	if !input.Valid() {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Die Anfrage ist unvollständig"})
		return
	}
	h.safetyDone(c, user, h.repo.SetFilter(user.ID, input))
}

// ShowPictures: PUT /api/crew/channels/:id/pictures
func (h *CrewHandler) ShowPictures(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	var input struct {
		Show bool `json:"show"`
	}
	if crewBind(c, &input) {
		h.safetyDone(c, user, h.repo.ShowPictures(c.Param("id"), user.ID, input.Show))
	}
}

// SetServerFilter: PUT /api/crew/servers/:id/filter
func (h *CrewHandler) SetServerFilter(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	var input struct {
		Strict bool `json:"strict"`
	}
	if crewBind(c, &input) {
		h.serverDone(c, h.repo.SetStrict(c.Param("id"), user.ID, input.Strict))
	}
}

type crewWords struct {
	Add   []string `json:"add"`
	Allow []string `json:"allow"`
}

// AdminWords: GET /api/crew/admin/words
func (h *CrewHandler) AdminWords(c *gin.Context) {
	if _, ok := crewSuperadmin(c); !ok {
		return
	}
	add, allow, err := h.repo.Words()
	if err != nil {
		crewFail(c, err)
		return
	}
	c.JSON(http.StatusOK, crewWords{Add: add, Allow: allow})
}

// AdminSetWords: PUT /api/crew/admin/words
func (h *CrewHandler) AdminSetWords(c *gin.Context) {
	if _, ok := crewSuperadmin(c); !ok {
		return
	}
	var input crewWords
	if !crewBind(c, &input) {
		return
	}
	for _, list := range []*[]string{&input.Add, &input.Allow} {
		if len(*list) > models.CrewMaxWords {
			c.JSON(http.StatusBadRequest, gin.H{"error": "Höchstens " + strconv.Itoa(models.CrewMaxWords) + " Einträge je Liste"})
			return
		}
		for i, entry := range *list {
			word, ok := models.CleanCrewWord(entry)
			if !ok {
				c.JSON(http.StatusBadRequest, gin.H{"error": "„" + models.CrewPreview(entry, 40) + "“ geht nicht: 3 bis " + strconv.Itoa(models.CrewMaxWord) + " Zeichen, Sterne nur am Anfang und Ende"})
				return
			}
			(*list)[i] = word
		}
		slices.Sort(*list)
		*list = slices.Compact(*list)
	}
	if err := h.repo.SetWords(input.Add, input.Allow); err != nil {
		crewFail(c, err)
		return
	}
	c.JSON(http.StatusOK, input)
}
