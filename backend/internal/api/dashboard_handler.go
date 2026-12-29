package api

import (
	"net/http"
	"sync"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
	"fulmio/backend/internal/safe"
)

type DashboardHandler struct {
	shoppingRepo    *repository.ShoppingListRepository
	coursesRepo     *repository.CoursesRepository
	consumptionRepo *repository.ConsumptionRepository
	financePlanRepo *repository.FinancePlanRepository
}

func NewDashboardHandler(
	shoppingRepo *repository.ShoppingListRepository,
	coursesRepo *repository.CoursesRepository,
	consumptionRepo *repository.ConsumptionRepository,
	financePlanRepo *repository.FinancePlanRepository,
) *DashboardHandler {
	return &DashboardHandler{
		shoppingRepo:    shoppingRepo,
		coursesRepo:     coursesRepo,
		consumptionRepo: consumptionRepo,
		financePlanRepo: financePlanRepo,
	}
}

type ShoppingPreview struct {
	Items []models.ShoppingListItem `json:"items"`
	Count int                       `json:"count"`
}

type CoursesPreview struct {
	Courses []models.UserCourseSelection `json:"courses"`
	Count   int                          `json:"count"`
}

type DashboardData struct {
	Shopping    *ShoppingPreview             `json:"shopping,omitempty"`
	Courses     *CoursesPreview              `json:"courses,omitempty"`
	Consumption *models.ConsumptionDashboard `json:"consumption,omitempty"`
	FinancePlan *models.FinancePlanDigest    `json:"finance_plan,omitempty"`
}

func (h *DashboardHandler) user(c *gin.Context) *models.User {
	u, exists := c.Get("user")
	if !exists {
		return nil
	}
	return u.(*models.User)
}

func (h *DashboardHandler) GetDashboard(c *gin.Context) {
	u := h.user(c)
	if u == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Nicht authentifiziert"})
		return
	}

	data := &DashboardData{}
	var wg sync.WaitGroup
	var mu sync.Mutex

	permissions := u.EffectiveModules()

	if permissions.ShoppingList {
		wg.Add(1)
		go func() {
			defer wg.Done()
			defer safe.Recover("dashboard shopping")
			preview := h.getShoppingPreview(u.ID)
			mu.Lock()
			data.Shopping = preview
			mu.Unlock()
		}()
	}

	if permissions.Courses {
		wg.Add(1)
		go func() {
			defer wg.Done()
			defer safe.Recover("dashboard courses")
			preview := h.getCoursesPreview(u.ID)
			mu.Lock()
			data.Courses = preview
			mu.Unlock()
		}()
	}

	if permissions.FinancePlan && h.financePlanRepo != nil {
		wg.Add(1)
		go func() {
			defer wg.Done()
			defer safe.Recover("dashboard finance plan")
			preview, err := h.financePlanRepo.Digest(u.ID)
			if err != nil || preview == nil {
				return
			}
			mu.Lock()
			data.FinancePlan = preview
			mu.Unlock()
		}()
	}

	if permissions.ConsumptionTracker {
		wg.Add(1)
		go func() {
			defer wg.Done()
			defer safe.Recover("dashboard consumption")
			preview, err := h.consumptionRepo.GetDashboard(u.ID)
			if err != nil {
				return
			}
			mu.Lock()
			data.Consumption = preview
			mu.Unlock()
		}()
	}

	wg.Wait()

	c.JSON(http.StatusOK, data)
}

func (h *DashboardHandler) getShoppingPreview(userID string) *ShoppingPreview {
	user := &models.User{ID: userID}
	items, err := h.shoppingRepo.ListItemsForUser(user)
	if err != nil {
		return &ShoppingPreview{Items: []models.ShoppingListItem{}, Count: 0}
	}
	return &ShoppingPreview{Items: items, Count: len(items)}
}

func (h *DashboardHandler) getCoursesPreview(userID string) *CoursesPreview {
	courses, err := h.coursesRepo.ListSelections(userID)
	if err != nil {
		return &CoursesPreview{Courses: []models.UserCourseSelection{}, Count: 0}
	}
	return &CoursesPreview{Courses: courses, Count: len(courses)}
}
