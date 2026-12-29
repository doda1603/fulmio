package models

import (
	"database/sql"
	"testing"
)

func TestSegmentsFromRowLegacy(t *testing.T) {
	row := &ConsensusWeightsRow{WeightAuto: 70, WeightEcmwf: 20, WeightGfs: 10}
	segs := SegmentsFromRow(row)
	if len(segs) != 1 || segs[0].From != 1 || segs[0].To != 14 {
		t.Fatalf("legacy segment = %+v", segs)
	}
	if segs[0].Weights.Auto != 70 || segs[0].Weights.Gfs != 10 {
		t.Fatalf("legacy weights = %+v", segs[0].Weights)
	}
}

func TestSegmentsFromRowJSON(t *testing.T) {
	row := &ConsensusWeightsRow{
		WeightAuto: 50, WeightEcmwf: 35, WeightGfs: 15,
		Segments: sql.NullString{String: `[{"from":1,"to":3,"weights":{"auto":70,"ecmwf":20,"gfs":10}}]`, Valid: true},
	}
	segs := SegmentsFromRow(row)
	if len(segs) != 1 || segs[0].From != 1 || segs[0].To != 3 || segs[0].Weights.Auto != 70 {
		t.Fatalf("json segments = %+v", segs)
	}
}
