package api

import (
	"net/http"
	"slices"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/i18n"
	"fulmio/backend/internal/models"
)

var crewBadName = i18n.Mark("Dieser Name geht nicht, bitte wähle einen anderen")

// crewNameFits answers itself if the filter finds something in a name.
func crewNameFits(c *gin.Context, names ...string) bool {
	if slices.ContainsFunc(names, models.CrewNameOffends) {
		fail(c, http.StatusBadRequest, crewBadName)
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
		fail(c, http.StatusBadRequest, "Die Anfrage ist unvollständig")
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
			fail(c, http.StatusBadRequest, "Höchstens %d Einträge je Liste", models.CrewMaxWords)
			return
		}
		for i, entry := range *list {
			word, ok := models.CleanCrewWord(entry)
			if !ok {
				fail(c, http.StatusBadRequest, "„%s“ geht nicht: 3 bis %d Zeichen, Sterne nur am Anfang und Ende", models.CrewPreview(entry, 40), models.CrewMaxWord)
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
