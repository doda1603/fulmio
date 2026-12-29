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
		c.JSON(http.StatusBadGateway, gin.H{"error": "failed to fetch courses"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"courses": courses})
}

func (h *CoursesHandler) ListSelections(c *gin.Context) {
	userID := c.GetString("user_id")
	if userID == "" {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "not authenticated"})
		return
	}

	selections, err := h.repo.ListSelections(userID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to load selections"})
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
			c.JSON(http.StatusBadGateway, gin.H{"error": "failed to fetch course details"})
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
		c.JSON(http.StatusUnauthorized, gin.H{"error": "not authenticated"})
		return
	}

	var req models.AddCourseRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}

	req.CoinID = strings.TrimSpace(req.CoinID)
	if req.CoinID == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "coin_id is required"})
		return
	}

	course, err := h.service.GetCourseByID(req.CoinID)
	if err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": "failed to fetch course"})
		return
	}
	if course == nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "course not found"})
		return
	}

	selection, err := h.repo.CreateSelection(userID, course)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to save selection"})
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
		c.JSON(http.StatusUnauthorized, gin.H{"error": "not authenticated"})
		return
	}

	coinID := c.Param("coinID")
	if coinID == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "coinID is required"})
		return
	}

	if err := h.repo.DeleteSelection(userID, coinID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			c.JSON(http.StatusNotFound, gin.H{"error": "course selection not found"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to delete selection"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"ok": true})
}
