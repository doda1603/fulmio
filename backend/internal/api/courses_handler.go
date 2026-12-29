package api

import (
	"database/sql"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
	"fulmio/backend/internal/services"
)

type CoursesHandler struct {
	repo    *repository.CoursesRepository
	service *services.CoursesService
}

func NewCoursesHandler(repo *repository.CoursesRepository, service *services.CoursesService) *CoursesHandler {
	return &CoursesHandler{repo: repo, service: service}
}

func (h *CoursesHandler) ListCourses(c *gin.Context) {
	limit := 0
	if raw := c.Query("limit"); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil && parsed > 0 {
			limit = parsed
		}
	}

	courses, err := h.service.ListCourses(limit)
	if err != nil {
		upstreamError(c, err, "Die Kurse sind gerade nicht zu bekommen. Bitte später noch einmal.")
		return
	}

	c.JSON(http.StatusOK, gin.H{"courses": courses})
}

func (h *CoursesHandler) ListSelections(c *gin.Context) {
	userID := c.GetString("user_id")
	if userID == "" {
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return
	}

	selections, err := h.repo.ListSelections(userID)
	if err != nil {
		internalError(c, err, "Deine Favoriten sind gerade nicht zu bekommen. Bitte später noch einmal.")
		return
	}

	// Enrich selections with course data
	type selectionResponse struct {
		models.UserCourseSelection
		Course *models.CoinCourse `json:"course"`
	}

	response := make([]selectionResponse, 0, len(selections))
	for _, sel := range selections {
		course, err := h.service.GetCourseByID(sel.CoinID)
		if err != nil {
			upstreamError(c, err, "Die Kurse sind gerade nicht zu bekommen. Bitte später noch einmal.")
			return
		}
		response = append(response, selectionResponse{
			UserCourseSelection: sel,
			Course:              course,
		})
	}

	c.JSON(http.StatusOK, gin.H{"selections": response})
}

func (h *CoursesHandler) AddSelection(c *gin.Context) {
	userID := c.GetString("user_id")
	if userID == "" {
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return
	}

	var req models.AddCourseRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}

	req.CoinID = strings.TrimSpace(req.CoinID)
	if req.CoinID == "" {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}

	course, err := h.service.GetCourseByID(req.CoinID)
	if err != nil {
		upstreamError(c, err, "Die Kurse sind gerade nicht zu bekommen. Bitte später noch einmal.")
		return
	}
	if course == nil {
		fail(c, http.StatusNotFound, "Diesen Coin gibt es nicht mehr")
		return
	}

	selection, err := h.repo.CreateSelection(userID, course)
	if err != nil {
		internalError(c, err, "Der Coin ließ sich nicht speichern. Bitte später noch einmal.")
		return
	}

	c.JSON(http.StatusCreated, gin.H{
		"selection": selection,
		"course":    course,
	})
}

func (h *CoursesHandler) DeleteSelection(c *gin.Context) {
	userID := c.GetString("user_id")
	if userID == "" {
		fail(c, http.StatusUnauthorized, "Nicht angemeldet")
		return
	}

	coinID := c.Param("coinID")
	if coinID == "" {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}

	if err := h.repo.DeleteSelection(userID, coinID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			fail(c, http.StatusNotFound, "Dieser Coin ist nicht mehr gespeichert")
			return
		}
		internalError(c, err, "Der Coin ließ sich nicht entfernen. Bitte später noch einmal.")
		return
	}

	c.JSON(http.StatusOK, gin.H{"ok": true})
}
