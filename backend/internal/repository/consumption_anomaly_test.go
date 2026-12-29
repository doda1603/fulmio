package repository

import (
	"strings"
	"testing"

	"fulmio/backend/internal/models"
)

// The app writes the sentence itself, so the answer needs the numbers and names behind it.
func TestAnomalyCarriesWhatTheAppSays(t *testing.T) {
	start := day("2026-01-01")
	readings := []models.ConsumptionReading{}
	value := 0.0
	for i := 0; i < 24; i++ {
		readings = append(readings, models.ConsumptionReading{ReadingDate: start.AddDate(0, 0, i*10).Format(dateLayout), Value: value})
		if i < 12 {
			value += 10
		} else {
			value += 30
		}
	}
	p := computePrediction(&models.ConsumptionMeter{MeterType: models.MeterTypeWater}, readings, nil, day("2026-08-20"))
	if !p.AnomalyDetected || p.AnomalyPercent == nil || *p.AnomalyPercent < 60 {
		t.Fatalf("three times the usual usage must stand out with its percentage: %+v", p)
	}
	if p.AnomalyMessage == nil || !strings.Contains(*p.AnomalyMessage, "Leck") {
		t.Errorf("older apps still need the sentence, got %v", p.AnomalyMessage)
	}

	var all predictionAccumulator
	all.add(p, "Bad")
	all.add(&models.ConsumptionPrediction{}, "Garten")
	if got := all.result(); len(got.AnomalyMeters) != 1 || got.AnomalyMeters[0] != "Bad" {
		t.Errorf("a location names the meters that stand out, got %v", got.AnomalyMeters)
	}
}
