package api

import (
	"encoding/csv"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
)

type ConsumptionHandler struct {
	repo *repository.ConsumptionRepository
}

func NewConsumptionHandler(repo *repository.ConsumptionRepository) *ConsumptionHandler {
	return &ConsumptionHandler{repo: repo}
}

func (h *ConsumptionHandler) user(c *gin.Context) *models.User {
	u, exists := c.Get("user")
	if !exists {
		return nil
	}
	return u.(*models.User)
}

// ============================================================================
// Locations
// ============================================================================

// GetLocations GET /api/consumption/locations
func (h *ConsumptionHandler) GetLocations(c *gin.Context) {
	u := h.user(c)
	if u == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Nicht authentifiziert"})
		return
	}

	locations, err := h.repo.GetLocations(u.ID)
	if err != nil {
		internalError(c, err, "Fehler beim Laden")
		return
	}
	if locations == nil {
		locations = []models.ConsumptionLocation{}
	}

	c.JSON(http.StatusOK, locations)
}

// CreateLocation POST /api/consumption/locations
func (h *ConsumptionHandler) CreateLocation(c *gin.Context) {
	u := h.user(c)
	if u == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Nicht authentifiziert"})
		return
	}

	var req models.CreateLocationRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Ungültige Daten", "message": err.Error()})
		return
	}

	loc, err := h.repo.CreateLocation(u.ID, &req)
	if errors.Is(err, repository.ErrConsumptionFull) {
		refuseOver(c, "too_many_locations", models.MaxConsumptionLocations, fmt.Sprintf("Mehr als %d Standorte lassen sich nicht speichern.", models.MaxConsumptionLocations))
		return
	}
	if err != nil {
		internalError(c, err, "Fehler beim Erstellen")
		return
	}

	c.JSON(http.StatusCreated, loc)
}

// UpdateLocation PUT /api/consumption/locations/:id
func (h *ConsumptionHandler) UpdateLocation(c *gin.Context) {
	u := h.user(c)
	if u == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Nicht authentifiziert"})
		return
	}

	var req models.CreateLocationRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Ungültige Daten", "message": err.Error()})
		return
	}

	loc, err := h.repo.UpdateLocation(u.ID, c.Param("id"), &req)
	if err != nil {
		internalError(c, err, "Fehler beim Aktualisieren")
		return
	}
	if loc == nil {
		refuse(c, http.StatusNotFound, "location_gone", "Standort nicht gefunden")
		return
	}

	c.JSON(http.StatusOK, loc)
}

// DeleteLocation DELETE /api/consumption/locations/:id
func (h *ConsumptionHandler) DeleteLocation(c *gin.Context) {
	u := h.user(c)
	if u == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Nicht authentifiziert"})
		return
	}

	if err := h.repo.DeleteLocation(u.ID, c.Param("id")); err != nil {
		internalError(c, err, "Fehler beim Löschen")
		return
	}

	c.JSON(http.StatusOK, gin.H{"success": true})
}

// GetLocationSummary GET /api/consumption/locations/:id/summary?start=...&end=...
func (h *ConsumptionHandler) GetLocationSummary(c *gin.Context) {
	u := h.user(c)
	if u == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Nicht authentifiziert"})
		return
	}

	start, end, ok := periodParams(c)
	if !ok {
		return
	}

	summary, err := h.repo.GetLocationSummary(u.ID, c.Param("id"), start, end)
	if err != nil {
		internalError(c, err, "Fehler beim Laden")
		return
	}
	if summary == nil {
		refuse(c, http.StatusNotFound, "location_gone", "Standort nicht gefunden")
		return
	}

	c.JSON(http.StatusOK, summary)
}

// GetLocationSeries GET /api/consumption/locations/:id/series?meter_type=...&start=...&end=...
func (h *ConsumptionHandler) GetLocationSeries(c *gin.Context) {
	u := h.user(c)
	if u == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Nicht authentifiziert"})
		return
	}

	meterType := c.Query("meter_type")
	if meterType == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "meter_type erforderlich"})
		return
	}
	start, end, ok := periodParams(c)
	if !ok {
		return
	}

	points, err := h.repo.GetLocationSeries(u.ID, c.Param("id"), models.MeterType(meterType), start, end)
	if err != nil {
		internalError(c, err, "Fehler beim Laden")
		return
	}
	if points == nil {
		points = []models.ConsumptionPoint{}
	}

	c.JSON(http.StatusOK, gin.H{"points": points})
}

// consumptionMaxYears is more than any meter has, and few enough weeks to hold in
// memory: from year 1 to 9999 they took 220 MB.
const consumptionMaxYears = 100

// periodParams reads start and end, by default the last year, and answers itself
// if they are too far apart.
func periodParams(c *gin.Context) (start, end string, ok bool) {
	start = c.DefaultQuery("start", time.Now().AddDate(-1, 0, 0).Format("2006-01-02"))
	end = c.DefaultQuery("end", time.Now().Format("2006-01-02"))
	from, err1 := time.Parse("2006-01-02", start)
	to, err2 := time.Parse("2006-01-02", end)
	if err1 == nil && err2 == nil && to.After(from.AddDate(consumptionMaxYears, 0, 0)) {
		refuse(c, http.StatusBadRequest, "range_too_long", "Der Zeitraum ist zu lang")
		return "", "", false
	}
	return start, end, true
}

func granularityParam(c *gin.Context) string {
	if c.Query("granularity") == "week" {
		return "week"
	}
	return "month"
}

// GetLocationBreakdown GET /api/consumption/locations/:id/breakdown?meter_type=...&start=...&end=...&granularity=month|week
func (h *ConsumptionHandler) GetLocationBreakdown(c *gin.Context) {
	u := h.user(c)
	if u == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Nicht authentifiziert"})
		return
	}

	meterType := c.Query("meter_type")
	if meterType == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "meter_type erforderlich"})
		return
	}
	start, end, ok := periodParams(c)
	if !ok {
		return
	}

	buckets, err := h.repo.GetLocationBreakdown(u.ID, c.Param("id"), models.MeterType(meterType), start, end, granularityParam(c))
	if err != nil {
		internalError(c, err, "Fehler beim Laden")
		return
	}

	c.JSON(http.StatusOK, gin.H{"buckets": buckets})
}

// GetLocationOverview GET /api/consumption/locations/:id/overview
func (h *ConsumptionHandler) GetLocationOverview(c *gin.Context) {
	u := h.user(c)
	if u == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Nicht authentifiziert"})
		return
	}

	location, err := h.repo.GetLocationByID(u.ID, c.Param("id"))
	if err != nil || location == nil {
		refuse(c, http.StatusNotFound, "location_gone", "Standort nicht gefunden")
		return
	}

	meters, err := h.repo.GetLocationOverview(u.ID, location.ID)
	if err != nil {
		internalError(c, err, "Fehler beim Laden")
		return
	}

	c.JSON(http.StatusOK, gin.H{"meters": meters})
}

// ExportLocationCSV GET /api/consumption/locations/:id/export.csv
func (h *ConsumptionHandler) ExportLocationCSV(c *gin.Context) {
	u := h.user(c)
	if u == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Nicht authentifiziert"})
		return
	}

	location, err := h.repo.GetLocationByID(u.ID, c.Param("id"))
	if err != nil || location == nil {
		refuse(c, http.StatusNotFound, "location_gone", "Standort nicht gefunden")
		return
	}

	meters, err := h.repo.GetMeters(u.ID, false)
	if err != nil {
		internalError(c, err, "Fehler beim Laden")
		return
	}

	format := csvFormatFor(u)
	var rows [][]string
	for _, m := range meters {
		if m.LocationID != location.ID {
			continue
		}
		readings, err := h.repo.GetReadings(u.ID, m.ID)
		if err != nil {
			continue
		}
		for _, rd := range readings {
			rows = append(rows, append([]string{m.Name, string(m.MeterType)}, format.row(rd)...))
		}
	}

	format.write(c, format.filename(location.Name), append(slices.Clone(format.meter), format.reading...), rows)
}

// ============================================================================
// Meters
// ============================================================================

// GetMeters GET /api/consumption/meters?include_archived=true
func (h *ConsumptionHandler) GetMeters(c *gin.Context) {
	u := h.user(c)
	if u == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Nicht authentifiziert"})
		return
	}

	includeArchived := c.Query("include_archived") == "true"
	meters, err := h.repo.GetMeters(u.ID, includeArchived)
	if err != nil {
		internalError(c, err, "Fehler beim Laden")
		return
	}
	if meters == nil {
		meters = []models.ConsumptionMeter{}
	}

	c.JSON(http.StatusOK, meters)
}

// CreateMeter POST /api/consumption/meters
func (h *ConsumptionHandler) CreateMeter(c *gin.Context) {
	u := h.user(c)
	if u == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Nicht authentifiziert"})
		return
	}

	var req models.CreateMeterRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Ungültige Daten", "message": err.Error()})
		return
	}

	// Verify the location belongs to this user
	loc, err := h.repo.GetLocationByID(u.ID, req.LocationID)
	if err != nil || loc == nil {
		refuse(c, http.StatusBadRequest, "location_gone", "Standort nicht gefunden")
		return
	}

	meter, err := h.repo.CreateMeter(u.ID, &req)
	if errors.Is(err, repository.ErrConsumptionFull) {
		refuseOver(c, "too_many_meters", models.MaxConsumptionMeters, fmt.Sprintf("Mehr als %d Zähler lassen sich nicht speichern.", models.MaxConsumptionMeters))
		return
	}
	if err != nil {
		internalError(c, err, "Fehler beim Erstellen")
		return
	}

	c.JSON(http.StatusCreated, meter)
}

// UpdateMeter PUT /api/consumption/meters/:id
func (h *ConsumptionHandler) UpdateMeter(c *gin.Context) {
	u := h.user(c)
	if u == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Nicht authentifiziert"})
		return
	}

	var req models.UpdateMeterRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Ungültige Daten", "message": err.Error()})
		return
	}

	// Moving it is only possible to a location of one's own
	loc, err := h.repo.GetLocationByID(u.ID, req.LocationID)
	if err != nil || loc == nil {
		refuse(c, http.StatusBadRequest, "location_gone", "Standort nicht gefunden")
		return
	}

	meter, err := h.repo.UpdateMeter(u.ID, c.Param("id"), &req)
	if err != nil {
		internalError(c, err, "Fehler beim Aktualisieren")
		return
	}
	if meter == nil {
		refuse(c, http.StatusNotFound, "meter_gone", "Zähler nicht gefunden")
		return
	}

	c.JSON(http.StatusOK, meter)
}

// DeleteMeter DELETE /api/consumption/meters/:id
func (h *ConsumptionHandler) DeleteMeter(c *gin.Context) {
	u := h.user(c)
	if u == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Nicht authentifiziert"})
		return
	}

	if err := h.repo.DeleteMeter(u.ID, c.Param("id")); err != nil {
		internalError(c, err, "Fehler beim Löschen")
		return
	}

	c.JSON(http.StatusOK, gin.H{"success": true})
}

// GetMeterStats GET /api/consumption/meters/:id/stats?start=...&end=...
func (h *ConsumptionHandler) GetMeterStats(c *gin.Context) {
	u := h.user(c)
	if u == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Nicht authentifiziert"})
		return
	}

	start := c.DefaultQuery("start", time.Now().AddDate(0, -1, 0).Format("2006-01-02"))
	end := c.DefaultQuery("end", time.Now().Format("2006-01-02"))

	stats, err := h.repo.GetMeterStats(u.ID, c.Param("id"), start, end)
	if err != nil {
		internalError(c, err, "Fehler beim Laden")
		return
	}

	c.JSON(http.StatusOK, stats)
}

// GetMeterPrediction GET /api/consumption/meters/:id/prediction
func (h *ConsumptionHandler) GetMeterPrediction(c *gin.Context) {
	u := h.user(c)
	if u == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Nicht authentifiziert"})
		return
	}

	prediction, err := h.repo.GetMeterPrediction(u.ID, c.Param("id"))
	if err != nil {
		internalError(c, err, "Fehler beim Laden")
		return
	}

	c.JSON(http.StatusOK, prediction)
}

// GetMeterBreakdown GET /api/consumption/meters/:id/breakdown?start=...&end=...&granularity=month|week
func (h *ConsumptionHandler) GetMeterBreakdown(c *gin.Context) {
	u := h.user(c)
	if u == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Nicht authentifiziert"})
		return
	}

	start, end, ok := periodParams(c)
	if !ok {
		return
	}

	buckets, err := h.repo.GetMeterBreakdown(u.ID, c.Param("id"), start, end, granularityParam(c))
	if err != nil {
		internalError(c, err, "Fehler beim Laden")
		return
	}
	if buckets == nil {
		refuse(c, http.StatusNotFound, "meter_gone", "Zähler nicht gefunden")
		return
	}

	c.JSON(http.StatusOK, gin.H{"buckets": buckets})
}

// ExportMeterCSV GET /api/consumption/meters/:id/export.csv
func (h *ConsumptionHandler) ExportMeterCSV(c *gin.Context) {
	u := h.user(c)
	if u == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Nicht authentifiziert"})
		return
	}

	meter, err := h.repo.GetMeterByID(u.ID, c.Param("id"))
	if err != nil || meter == nil {
		refuse(c, http.StatusNotFound, "meter_gone", "Zähler nicht gefunden")
		return
	}

	readings, err := h.repo.GetReadings(u.ID, meter.ID)
	if err != nil {
		internalError(c, err, "Fehler beim Laden")
		return
	}

	format := csvFormatFor(u)
	var rows [][]string
	for _, rd := range readings {
		rows = append(rows, format.row(rd))
	}

	format.write(c, format.filename(meter.Name), format.reading, rows)
}

// GetSolarAnalysis GET /api/consumption/meters/:id/solar?start=...&end=...&granularity=month|week
func (h *ConsumptionHandler) GetSolarAnalysis(c *gin.Context) {
	u := h.user(c)
	if u == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Nicht authentifiziert"})
		return
	}

	start, end, ok := periodParams(c)
	if !ok {
		return
	}

	analysis, err := h.repo.GetSolarAnalysis(u.ID, c.Param("id"), start, end, granularityParam(c))
	if err != nil {
		internalError(c, err, "Fehler beim Laden")
		return
	}
	if analysis == nil {
		refuse(c, http.StatusNotFound, "meter_gone", "Zähler nicht gefunden")
		return
	}

	c.JSON(http.StatusOK, analysis)
}

// ============================================================================
// Tariff history ("Preisverlauf")
// ============================================================================

// GetPricePeriods GET /api/consumption/meters/:id/prices
func (h *ConsumptionHandler) GetPricePeriods(c *gin.Context) {
	u := h.user(c)
	if u == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Nicht authentifiziert"})
		return
	}

	periods, err := h.repo.GetPricePeriods(u.ID, c.Param("id"))
	if err != nil {
		internalError(c, err, "Fehler beim Laden")
		return
	}
	if periods == nil {
		periods = []models.MeterPricePeriod{}
	}

	c.JSON(http.StatusOK, periods)
}

// CreatePricePeriod POST /api/consumption/meters/:id/prices
func (h *ConsumptionHandler) CreatePricePeriod(c *gin.Context) {
	u := h.user(c)
	if u == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Nicht authentifiziert"})
		return
	}

	meterID := c.Param("id")
	meter, err := h.repo.GetMeterByID(u.ID, meterID)
	if err != nil || meter == nil {
		refuse(c, http.StatusNotFound, "meter_gone", "Zähler nicht gefunden")
		return
	}

	var req models.CreatePricePeriodRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Ungültige Daten", "message": err.Error()})
		return
	}

	period, err := h.repo.CreatePricePeriod(u.ID, meterID, &req)
	if errors.Is(err, repository.ErrConsumptionFull) {
		refuseOver(c, "too_many_prices", models.MaxConsumptionPrices, fmt.Sprintf("Mehr als %d Preise je Zähler lassen sich nicht speichern.", models.MaxConsumptionPrices))
		return
	}
	if err != nil {
		internalError(c, err, "Fehler beim Speichern")
		return
	}

	c.JSON(http.StatusCreated, period)
}

// DeletePricePeriod DELETE /api/consumption/meters/:id/prices/:priceId
func (h *ConsumptionHandler) DeletePricePeriod(c *gin.Context) {
	u := h.user(c)
	if u == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Nicht authentifiziert"})
		return
	}

	if err := h.repo.DeletePricePeriod(u.ID, c.Param("id"), c.Param("priceId")); err != nil {
		internalError(c, err, "Fehler beim Löschen")
		return
	}

	c.JSON(http.StatusOK, gin.H{"success": true})
}

// ============================================================================
// Readings
// ============================================================================

// GetReadings GET /api/consumption/meters/:id/readings
func (h *ConsumptionHandler) GetReadings(c *gin.Context) {
	u := h.user(c)
	if u == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Nicht authentifiziert"})
		return
	}

	readings, err := h.repo.GetReadings(u.ID, c.Param("id"))
	if err != nil {
		internalError(c, err, "Fehler beim Laden")
		return
	}
	if readings == nil {
		readings = []models.ConsumptionReading{}
	}

	c.JSON(http.StatusOK, gin.H{"readings": readings, "count": len(readings)})
}

// CreateReading POST /api/consumption/meters/:id/readings
func (h *ConsumptionHandler) CreateReading(c *gin.Context) {
	u := h.user(c)
	if u == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Nicht authentifiziert"})
		return
	}

	meterID := c.Param("id")
	meter, err := h.repo.GetMeterByID(u.ID, meterID)
	if err != nil || meter == nil {
		refuse(c, http.StatusNotFound, "meter_gone", "Zähler nicht gefunden")
		return
	}

	var req models.CreateReadingRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Ungültige Daten", "message": err.Error()})
		return
	}

	reading, err := h.repo.CreateReading(u.ID, meterID, &req)
	if errors.Is(err, repository.ErrConsumptionFull) {
		refuseOver(c, "too_many_readings", models.MaxConsumptionReadings, fmt.Sprintf("Mehr als %d Ablesungen lassen sich nicht speichern.", models.MaxConsumptionReadings))
		return
	}
	if err != nil {
		internalError(c, err, "Fehler beim Speichern")
		return
	}

	c.JSON(http.StatusOK, reading)
}

// UpdateReading PUT /api/consumption/meters/:id/readings/:date
func (h *ConsumptionHandler) UpdateReading(c *gin.Context) {
	u := h.user(c)
	if u == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Nicht authentifiziert"})
		return
	}

	var req models.UpdateReadingRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Ungültige Daten", "message": err.Error()})
		return
	}

	reading, err := h.repo.UpdateReading(u.ID, c.Param("id"), c.Param("date"), &req)
	if err != nil {
		internalError(c, err, "Fehler beim Aktualisieren")
		return
	}

	c.JSON(http.StatusOK, reading)
}

// DeleteReading DELETE /api/consumption/meters/:id/readings/:date
func (h *ConsumptionHandler) DeleteReading(c *gin.Context) {
	u := h.user(c)
	if u == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Nicht authentifiziert"})
		return
	}

	if err := h.repo.DeleteReading(u.ID, c.Param("id"), c.Param("date")); err != nil {
		internalError(c, err, "Fehler beim Löschen")
		return
	}

	c.JSON(http.StatusOK, gin.H{"success": true})
}

// ============================================================================
// Dashboard
// ============================================================================

// GetDashboard GET /api/consumption/dashboard
func (h *ConsumptionHandler) GetDashboard(c *gin.Context) {
	u := h.user(c)
	if u == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Nicht authentifiziert"})
		return
	}

	dash, err := h.repo.GetDashboard(u.ID)
	if err != nil {
		internalError(c, err, "Fehler beim Laden")
		return
	}

	c.JSON(http.StatusOK, dash)
}

// ============================================================================
// CSV export helpers
// ============================================================================

// csvFormat is how Excel in a language opens a CSV without a manual import
// dialog: a German one expects semicolons, because the comma is its decimal sign.
type csvFormat struct {
	comma   rune
	decimal string
	reading []string
	meter   []string
	suffix  string
}

var csvFormats = map[string]csvFormat{
	"de": {';', ",", []string{"Datum", "Zählerstand", "Einspeisung", "PV-Erzeugung", "Notiz"}, []string{"Zähler", "Art"}, "verbrauch"},
	"en": {',', ".", []string{"Date", "Reading", "Feed-in", "Solar generation", "Note"}, []string{"Meter", "Type"}, "readings"},
}

func csvFormatFor(user *models.User) csvFormat {
	return csvFormats[models.LanguageOr(user.Language)]
}

func (f csvFormat) number(v float64) string {
	return strings.Replace(strconv.FormatFloat(v, 'f', -1, 64), ".", f.decimal, 1)
}

func (f csvFormat) row(rd models.ConsumptionReading) []string {
	optional := func(v *float64) string {
		if v == nil {
			return ""
		}
		return f.number(*v)
	}
	note := ""
	if rd.Note != nil {
		note = *rd.Note
	}
	return []string{rd.ReadingDate, f.number(rd.Value), optional(rd.FeedInValue), optional(rd.ProductionValue), note}
}

func (f csvFormat) filename(name string) string {
	safe := strings.Map(func(r rune) rune {
		if r == '/' || r == '\\' || r == '"' {
			return '_'
		}
		return r
	}, name)
	return fmt.Sprintf("%s-%s.csv", safe, f.suffix)
}

// write streams rows as a CSV with a UTF-8 BOM, without it Excel breaks umlauts.
func (f csvFormat) write(c *gin.Context, filename string, header []string, rows [][]string) {
	c.Header("Content-Type", "text/csv; charset=utf-8")
	c.Header("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	c.Writer.Write([]byte{0xEF, 0xBB, 0xBF})
	w := csv.NewWriter(c.Writer)
	w.Comma = f.comma
	_ = w.Write(header)
	for _, row := range rows {
		_ = w.Write(row)
	}
	w.Flush()
}
