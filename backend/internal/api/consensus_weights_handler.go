package api

import (
	"fmt"
	"net/http"
	"sort"
	"strconv"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
)

const (
	consensusSegmentMinDay = 1
	consensusSegmentMaxDay = 16
	consensusMaxSegments   = 5
)

type ConsensusWeightsHandler struct {
	repo *repository.ConsensusWeightsRepository
}

func NewConsensusWeightsHandler(repo *repository.ConsensusWeightsRepository) *ConsensusWeightsHandler {
	return &ConsensusWeightsHandler{repo: repo}
}

func (h *ConsensusWeightsHandler) getUserID(c *gin.Context) (string, error) {
	userID, exists := c.Get("user_id")
	if !exists {
		return "", fmt.Errorf("user not authenticated")
	}
	userIDStr, ok := userID.(string)
	if !ok {
		return "", fmt.Errorf("invalid user ID")
	}
	return userIDStr, nil
}

func parseLatLonQuery(c *gin.Context) (float64, float64, error) {
	latStr := c.Query("lat")
	lonStr := c.Query("lon")
	if latStr == "" || lonStr == "" {
		return 0, 0, fmt.Errorf("lat and lon are required")
	}
	lat, err := strconv.ParseFloat(latStr, 64)
	if err != nil {
		return 0, 0, fmt.Errorf("invalid lat")
	}
	lon, err := strconv.ParseFloat(lonStr, 64)
	if err != nil {
		return 0, 0, fmt.Errorf("invalid lon")
	}
	if lat < -90 || lat > 90 || lon < -180 || lon > 180 {
		return 0, 0, fmt.Errorf("lat/lon out of range")
	}
	return lat, lon, nil
}

func validateWeights(w models.ConsensusModelWeights) error {
	if w.Auto < 0 || w.Auto > 100 || w.Ecmwf < 0 || w.Ecmwf > 100 || w.Gfs < 0 || w.Gfs > 100 {
		return fmt.Errorf("each weight must be between 0 and 100")
	}
	if w.Auto+w.Ecmwf+w.Gfs != 100 {
		return fmt.Errorf("weights must sum to 100")
	}
	return nil
}

func validateSegments(segs []models.ConsensusWeightSegment) error {
	if len(segs) < 1 || len(segs) > consensusMaxSegments {
		return fmt.Errorf("between 1 and %d segments required", consensusMaxSegments)
	}
	sorted := append([]models.ConsensusWeightSegment(nil), segs...)
	sort.Slice(sorted, func(i, j int) bool { return sorted[i].From < sorted[j].From })
	for i, s := range sorted {
		if s.From < consensusSegmentMinDay || s.To > consensusSegmentMaxDay || s.From > s.To {
			return fmt.Errorf("invalid day range")
		}
		if err := validateWeights(s.Weights); err != nil {
			return err
		}
		if i > 0 && s.From <= sorted[i-1].To {
			return fmt.Errorf("segments must not overlap")
		}
	}
	return nil
}

func resolveRequestSegments(req models.UpsertConsensusWeightsRequest) ([]models.ConsensusWeightSegment, error) {
	if len(req.Segments) > 0 {
		if err := validateSegments(req.Segments); err != nil {
			return nil, err
		}
		return req.Segments, nil
	}
	if req.Weights != nil {
		if err := validateWeights(*req.Weights); err != nil {
			return nil, err
		}
		return []models.ConsensusWeightSegment{{
			From:    1,
			To:      14,
			Weights: *req.Weights,
		}}, nil
	}
	return nil, fmt.Errorf("segments or weights required")
}

func rowToResponse(row *models.ConsensusWeightsRow) models.ConsensusWeightsResponse {
	if row == nil {
		return models.ConsensusWeightsResponse{Mode: "standard"}
	}
	segs := models.SegmentsFromRow(row)
	resp := models.ConsensusWeightsResponse{
		Mode:         "custom",
		Segments:     segs,
		LocationName: row.LocationName,
	}
	if len(segs) > 0 {
		w := segs[0].Weights
		resp.Weights = &w
	}
	return resp
}

func customResponse(segs []models.ConsensusWeightSegment, locationName string) models.ConsensusWeightsResponse {
	resp := models.ConsensusWeightsResponse{
		Mode:         "custom",
		Segments:     segs,
		LocationName: locationName,
	}
	if len(segs) > 0 {
		w := segs[0].Weights
		resp.Weights = &w
	}
	return resp
}

// Get returns stored custom weights for the current user and location, or standard mode.
// GET /api/weather/consensus-weights?lat=&lon=
func (h *ConsensusWeightsHandler) Get(c *gin.Context) {
	userID, err := h.getUserID(c)
	if err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": err.Error()})
		return
	}
	lat, lon, err := parseLatLonQuery(c)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	latKey, lonKey := repository.CoordKeys(lat, lon)
	row, err := h.repo.Get(userID, latKey, lonKey)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to load consensus weights"})
		return
	}
	c.JSON(http.StatusOK, rowToResponse(row))
}

// Put saves custom consensus weights for the current user and location.
// PUT /api/weather/consensus-weights
func (h *ConsensusWeightsHandler) Put(c *gin.Context) {
	userID, err := h.getUserID(c)
	if err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": err.Error()})
		return
	}
	var req models.UpsertConsensusWeightsRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request body"})
		return
	}
	if req.Lat < -90 || req.Lat > 90 || req.Lon < -180 || req.Lon > 180 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "lat/lon out of range"})
		return
	}
	segs, err := resolveRequestSegments(req)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	segmentsJSON, err := models.MarshalSegments(segs)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to encode segments"})
		return
	}
	first := segs[0].Weights
	latKey, lonKey := repository.CoordKeys(req.Lat, req.Lon)
	if err := h.repo.Upsert(userID, latKey, lonKey, req.LocationName, first.Auto, first.Ecmwf, first.Gfs, segmentsJSON); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to save consensus weights"})
		return
	}
	c.JSON(http.StatusOK, customResponse(segs, req.LocationName))
}

// Delete removes a custom override so the location falls back to standard consensus.
// DELETE /api/weather/consensus-weights?lat=&lon=
func (h *ConsensusWeightsHandler) Delete(c *gin.Context) {
	userID, err := h.getUserID(c)
	if err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": err.Error()})
		return
	}
	lat, lon, err := parseLatLonQuery(c)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	latKey, lonKey := repository.CoordKeys(lat, lon)
	if err := h.repo.Delete(userID, latKey, lonKey); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to reset consensus weights"})
		return
	}
	c.JSON(http.StatusOK, models.ConsensusWeightsResponse{Mode: "standard"})
}
