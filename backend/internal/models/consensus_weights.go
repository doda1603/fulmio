package models

import (
	"database/sql"
	"encoding/json"
	"strings"
	"time"
)

// ConsensusModelWeights holds integer percentages for the three consensus models.
// Values are 0–100 and must sum to 100.
type ConsensusModelWeights struct {
	Auto  int `json:"auto"`
	Ecmwf int `json:"ecmwf"`
	Gfs   int `json:"gfs"`
}

// ConsensusWeightSegment is a day-range override (1-based, inclusive).
type ConsensusWeightSegment struct {
	From    int                   `json:"from"`
	To      int                   `json:"to"`
	Weights ConsensusModelWeights `json:"weights"`
}

// ConsensusWeightsRow is a persisted per-user, per-location consensus override.
type ConsensusWeightsRow struct {
	UserID       string         `json:"user_id" db:"user_id"`
	LatKey       int            `json:"lat_key" db:"lat_key"`
	LonKey       int            `json:"lon_key" db:"lon_key"`
	LocationName string         `json:"location_name" db:"location_name"`
	WeightAuto   int            `json:"weight_auto" db:"weight_auto"`
	WeightEcmwf  int            `json:"weight_ecmwf" db:"weight_ecmwf"`
	WeightGfs    int            `json:"weight_gfs" db:"weight_gfs"`
	Segments     sql.NullString `json:"-" db:"segments"`
	CreatedAt    time.Time      `json:"created_at" db:"created_at"`
	UpdatedAt    time.Time      `json:"updated_at" db:"updated_at"`
}

// ConsensusWeightsResponse is returned by GET /api/weather/consensus-weights.
type ConsensusWeightsResponse struct {
	Mode         string                   `json:"mode"` // "standard" | "custom"
	Weights      *ConsensusModelWeights   `json:"weights,omitempty"`
	Segments     []ConsensusWeightSegment `json:"segments,omitempty"`
	LocationName string                   `json:"location_name,omitempty"`
}

// UpsertConsensusWeightsRequest is the body for PUT /api/weather/consensus-weights.
type UpsertConsensusWeightsRequest struct {
	Lat          float64                  `json:"lat"`
	Lon          float64                  `json:"lon"`
	LocationName string                   `json:"location_name"`
	Weights      *ConsensusModelWeights   `json:"weights,omitempty"`
	Segments     []ConsensusWeightSegment `json:"segments,omitempty"`
}

// SegmentsFromRow uses JSON segments when present, otherwise one 1–14 window from legacy columns.
func SegmentsFromRow(row *ConsensusWeightsRow) []ConsensusWeightSegment {
	if row == nil {
		return nil
	}
	if row.Segments.Valid {
		raw := strings.TrimSpace(row.Segments.String)
		if raw != "" && raw != "null" {
			var segs []ConsensusWeightSegment
			if err := json.Unmarshal([]byte(raw), &segs); err == nil && len(segs) > 0 {
				return segs
			}
		}
	}
	return []ConsensusWeightSegment{{
		From: 1,
		To:   14,
		Weights: ConsensusModelWeights{
			Auto:  row.WeightAuto,
			Ecmwf: row.WeightEcmwf,
			Gfs:   row.WeightGfs,
		},
	}}
}

// MarshalSegments encodes segments as JSON for storage.
func MarshalSegments(segs []ConsensusWeightSegment) (string, error) {
	b, err := json.Marshal(segs)
	if err != nil {
		return "", err
	}
	return string(b), nil
}
