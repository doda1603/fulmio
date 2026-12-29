package api

import (
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/models"
)

func TestCSVFollowsTheLanguage(t *testing.T) {
	feedIn := 7.25
	reading := models.ConsumptionReading{ReadingDate: "2026-12-29", Value: 12345.6, FeedInValue: &feedIn}
	for language, want := range map[string]string{
		"de": "\ufeffDatum;Zählerstand;Einspeisung;PV-Erzeugung;Notiz\n2026-12-29;12345,6;7,25;;\n",
		"en": "\ufeffDate,Reading,Feed-in,Solar generation,Note\n2026-12-29,12345.6,7.25,,\n",
	} {
		format := csvFormatFor(&models.User{Language: language})
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		format.write(c, format.filename("Keller/Haus"), format.reading, [][]string{format.row(reading)})
		if got := recorder.Body.String(); got != want {
			t.Errorf("%s: got %q, want %q", language, got, want)
		}
	}
	if got := csvFormatFor(&models.User{}).filename(`Keller/"Haus"`); got != "Keller__Haus_-verbrauch.csv" {
		t.Errorf("filename = %q", got)
	}
}

// Every language needs a format, else its export is empty.
func TestCSVKnowsEveryLanguage(t *testing.T) {
	for _, language := range models.Languages {
		if _, ok := csvFormats[language]; !ok {
			t.Errorf("no CSV format for %q", language)
		}
	}
}
