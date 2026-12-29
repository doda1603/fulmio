package repository

import (
	"database/sql"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jmoiron/sqlx"

	"fulmio/backend/internal/models"
)

type ConsumptionRepository struct {
	db *sqlx.DB
}

func NewConsumptionRepository(db *sqlx.DB) *ConsumptionRepository {
	return &ConsumptionRepository{db: db}
}

// ============================================================================
// Schema
// ============================================================================

// consumptionMetersDDL and consumptionColumnMigrations are the single source
// of truth for the consumption_meters columns. Meter queries select cm.*,
// and sqlx fails the entire scan when a returned column has no destination
// field, so models.ConsumptionMeter has to map every column listed here —
// consumption_repository_test.go enforces that.
const consumptionMetersDDL = `CREATE TABLE IF NOT EXISTS consumption_meters (
		id CHAR(36) PRIMARY KEY,
		user_id CHAR(36) NOT NULL,
		location_id CHAR(36) NOT NULL,
		name VARCHAR(100) NOT NULL,
		meter_type VARCHAR(20) NOT NULL,
		unit VARCHAR(20) NOT NULL,
		meter_number VARCHAR(100) NULL,
		price_per_unit DECIMAL(10,4) NULL,
		base_fee_month DECIMAL(10,2) NULL,
		target_per_year DECIMAL(12,2) NULL,
		sort_order INT NOT NULL DEFAULT 0,
		archived BOOLEAN NOT NULL DEFAULT FALSE,
		created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
		updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
		INDEX idx_cmeter_user (user_id),
		INDEX idx_cmeter_location (location_id)
	)`

// columnMigration adds a column to an already-created table.
type columnMigration struct {
	table      string
	column     string
	definition string
}

// consumptionReadingsDDL — GetReadings selects *, so the same invariant
// applies to models.ConsumptionReading.
const consumptionReadingsDDL = `CREATE TABLE IF NOT EXISTS consumption_readings (
		id CHAR(36) PRIMARY KEY,
		meter_id CHAR(36) NOT NULL,
		user_id CHAR(36) NOT NULL,
		reading_date DATE NOT NULL,
		value DECIMAL(14,3) NOT NULL,
		note TEXT NULL,
		created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
		updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
		UNIQUE KEY unique_reading_meter_date (meter_id, reading_date),
		INDEX idx_cread_meter (meter_id),
		INDEX idx_cread_user (user_id),
		INDEX idx_cread_date (reading_date)
	)`

var consumptionColumnMigrations = []columnMigration{
	{"consumption_meters", "last_reminder_sent_at", "TIMESTAMP NULL"},
	{"consumption_meters", "feed_in_enabled", "BOOLEAN NOT NULL DEFAULT FALSE"},
	{"consumption_meters", "feed_in_tariff", "DECIMAL(10,4) NULL"},
	{"consumption_meters", "production_enabled", "BOOLEAN NOT NULL DEFAULT FALSE"},
	{"consumption_meters", "pv_peak_kw", "DECIMAL(8,2) NULL"},
	{"consumption_meters", "pv_orientation", "VARCHAR(4) NULL"},
	{"consumption_meters", "pv_tilt", "SMALLINT NULL"},
	{"consumption_readings", "feed_in_value", "DECIMAL(14,3) NULL"},
	{"consumption_readings", "production_value", "DECIMAL(14,3) NULL"},
}

func (r *ConsumptionRepository) EnsureSchema() error {
	if _, err := r.db.Exec(`CREATE TABLE IF NOT EXISTS consumption_locations (
		id CHAR(36) PRIMARY KEY,
		user_id CHAR(36) NOT NULL,
		name VARCHAR(100) NOT NULL,
		icon VARCHAR(10) NULL,
		sort_order INT NOT NULL DEFAULT 0,
		created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
		updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
		INDEX idx_cloc_user (user_id)
	)`); err != nil {
		return fmt.Errorf("failed to create consumption_locations: %w", err)
	}

	if _, err := r.db.Exec(consumptionMetersDDL); err != nil {
		return fmt.Errorf("failed to create consumption_meters: %w", err)
	}

	if _, err := r.db.Exec(consumptionReadingsDDL); err != nil {
		return fmt.Errorf("failed to create consumption_readings: %w", err)
	}

	if _, err := r.db.Exec(`CREATE TABLE IF NOT EXISTS consumption_meter_prices (
		id CHAR(36) PRIMARY KEY,
		meter_id CHAR(36) NOT NULL,
		user_id CHAR(36) NOT NULL,
		valid_from DATE NOT NULL,
		price_per_unit DECIMAL(10,4) NULL,
		base_fee_month DECIMAL(10,2) NULL,
		note VARCHAR(255) NULL,
		created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
		UNIQUE KEY unique_price_meter_date (meter_id, valid_from),
		INDEX idx_cprice_meter (meter_id),
		INDEX idx_cprice_user (user_id)
	)`); err != nil {
		return fmt.Errorf("failed to create consumption_meter_prices: %w", err)
	}

	for _, m := range consumptionColumnMigrations {
		if err := r.addColumnIfNotExists(m.table, m.column, m.definition); err != nil {
			return err
		}
	}

	return nil
}

// addColumnIfNotExists fails loudly: the model already maps the column, so
// a silently skipped ALTER would break every SELECT * scan at runtime.
func (r *ConsumptionRepository) addColumnIfNotExists(table, column, definition string) error {
	var cnt int
	columnCheck := `SELECT COUNT(*) FROM information_schema.COLUMNS
		WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`
	if err := r.db.Get(&cnt, columnCheck, table, column); err != nil {
		return fmt.Errorf("failed to check column %s.%s: %w", table, column, err)
	}
	if cnt > 0 {
		return nil
	}
	alterQuery := fmt.Sprintf(`ALTER TABLE %s ADD COLUMN %s %s`, table, column, definition)
	if _, err := r.db.Exec(alterQuery); err != nil {
		return fmt.Errorf("failed to add column %s.%s: %w", table, column, err)
	}
	return nil
}

// ============================================================================
// Locations
// ============================================================================

// ErrConsumptionFull: the account has as many of these as it can have.
var ErrConsumptionFull = errors.New("consumption: limit reached")

func (r *ConsumptionRepository) room(limit int, count string, args ...any) error {
	var n int
	if err := r.db.Get(&n, count, args...); err != nil {
		return fmt.Errorf("failed to count: %w", err)
	}
	if n >= limit {
		return ErrConsumptionFull
	}
	return nil
}

func (r *ConsumptionRepository) CreateLocation(userID string, req *models.CreateLocationRequest) (*models.ConsumptionLocation, error) {
	if err := r.room(models.MaxConsumptionLocations, `SELECT COUNT(*) FROM consumption_locations WHERE user_id = ?`, userID); err != nil {
		return nil, err
	}
	id := uuid.New().String()

	var maxSort int
	r.db.Get(&maxSort, `SELECT COALESCE(MAX(sort_order),0) FROM consumption_locations WHERE user_id = ?`, userID)

	_, err := r.db.Exec(`INSERT INTO consumption_locations (id, user_id, name, icon, sort_order) VALUES (?, ?, ?, ?, ?)`,
		id, userID, req.Name, req.Icon, maxSort+1)
	if err != nil {
		return nil, fmt.Errorf("failed to create location: %w", err)
	}

	return r.GetLocationByID(userID, id)
}

func (r *ConsumptionRepository) GetLocationByID(userID, id string) (*models.ConsumptionLocation, error) {
	var loc models.ConsumptionLocation
	err := r.db.Get(&loc, `SELECT * FROM consumption_locations WHERE id = ? AND user_id = ?`, id, userID)
	if err != nil {
		if err == sql.ErrNoRows {
			return nil, nil
		}
		return nil, fmt.Errorf("failed to get location: %w", err)
	}
	return &loc, nil
}

// GetLocations returns all locations for a user, each with its meters
// (including latest reading) attached.
func (r *ConsumptionRepository) GetLocations(userID string) ([]models.ConsumptionLocation, error) {
	var locations []models.ConsumptionLocation
	err := r.db.Select(&locations, `SELECT * FROM consumption_locations WHERE user_id = ? ORDER BY sort_order ASC, name ASC`, userID)
	if err != nil {
		return nil, fmt.Errorf("failed to get locations: %w", err)
	}

	meters, err := r.GetMeters(userID, true)
	if err != nil {
		return nil, err
	}

	byLocation := make(map[string][]models.ConsumptionMeter)
	for _, m := range meters {
		byLocation[m.LocationID] = append(byLocation[m.LocationID], m)
	}

	for i := range locations {
		locations[i].Meters = byLocation[locations[i].ID]
		if locations[i].Meters == nil {
			locations[i].Meters = []models.ConsumptionMeter{}
		}
	}

	return locations, nil
}

func (r *ConsumptionRepository) UpdateLocation(userID, id string, req *models.CreateLocationRequest) (*models.ConsumptionLocation, error) {
	_, err := r.db.Exec(`UPDATE consumption_locations SET name = ?, icon = ? WHERE id = ? AND user_id = ?`,
		req.Name, req.Icon, id, userID)
	if err != nil {
		return nil, fmt.Errorf("failed to update location: %w", err)
	}
	return r.GetLocationByID(userID, id)
}

func (r *ConsumptionRepository) DeleteLocation(userID, id string) error {
	// Meters (and their readings) referencing this location are removed too.
	var meterIDs []string
	r.db.Select(&meterIDs, `SELECT id FROM consumption_meters WHERE location_id = ? AND user_id = ?`, id, userID)
	for _, mid := range meterIDs {
		r.db.Exec(`DELETE FROM consumption_readings WHERE meter_id = ? AND user_id = ?`, mid, userID)
	}
	r.db.Exec(`DELETE FROM consumption_meters WHERE location_id = ? AND user_id = ?`, id, userID)

	_, err := r.db.Exec(`DELETE FROM consumption_locations WHERE id = ? AND user_id = ?`, id, userID)
	if err != nil {
		return fmt.Errorf("failed to delete location: %w", err)
	}
	return nil
}

// ============================================================================
// Meters
// ============================================================================

func (r *ConsumptionRepository) CreateMeter(userID string, req *models.CreateMeterRequest) (*models.ConsumptionMeter, error) {
	if err := r.room(models.MaxConsumptionMeters, `SELECT COUNT(*) FROM consumption_meters WHERE user_id = ?`, userID); err != nil {
		return nil, err
	}
	id := uuid.New().String()

	var maxSort int
	r.db.Get(&maxSort, `SELECT COALESCE(MAX(sort_order),0) FROM consumption_meters WHERE user_id = ? AND location_id = ?`, userID, req.LocationID)

	solar := solarSettings(req.MeterType, req.FeedInEnabled, req.FeedInTariff, req.ProductionEnabled, req.PVPeakKW, req.PVOrientation, req.PVTilt)
	_, err := r.db.Exec(`INSERT INTO consumption_meters
		(id, user_id, location_id, name, meter_type, unit, meter_number, price_per_unit, base_fee_month, target_per_year,
		 feed_in_enabled, feed_in_tariff, production_enabled, pv_peak_kw, pv_orientation, pv_tilt, sort_order)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		id, userID, req.LocationID, req.Name, req.MeterType, req.Unit, req.MeterNumber,
		req.PricePerUnit, req.BaseFeeMonth, req.TargetPerYear,
		solar.feedIn, solar.tariff, solar.production, solar.peakKW, solar.orientation, solar.tilt, maxSort+1)
	if err != nil {
		return nil, fmt.Errorf("failed to create meter: %w", err)
	}

	// Seed the tariff history with the initial price, valid retroactively
	// for all of the meter's history — matching the old flat-price
	// behaviour until the user records an actual tariff change.
	if req.PricePerUnit != nil || req.BaseFeeMonth != nil {
		r.db.Exec(`INSERT INTO consumption_meter_prices (id, meter_id, user_id, valid_from, price_per_unit, base_fee_month)
			VALUES (?, ?, ?, '1970-01-01', ?, ?)`,
			uuid.New().String(), id, userID, req.PricePerUnit, req.BaseFeeMonth)
	}

	return r.GetMeterByID(userID, id)
}

type meterSolarSettings struct {
	feedIn, production bool
	tariff, peakKW     *float64
	orientation        *string
	tilt               *int
}

// solarSettings only lets electricity meters carry the solar registers, so
// switching a meter's type away from electricity also switches them off.
func solarSettings(meterType models.MeterType, feedIn bool, tariff *float64, production bool, peakKW *float64,
	orientation *string, tilt *int) meterSolarSettings {
	if meterType != models.MeterTypeElectricity || !feedIn {
		return meterSolarSettings{}
	}
	return meterSolarSettings{feedIn: true, tariff: tariff, production: production, peakKW: peakKW, orientation: orientation, tilt: tilt}
}

// ============================================================================
// Tariff history ("Preisverlauf")
// ============================================================================

func (r *ConsumptionRepository) CreatePricePeriod(userID, meterID string, req *models.CreatePricePeriodRequest) (*models.MeterPricePeriod, error) {
	// One for a day that already has one replaces it
	if err := r.room(models.MaxConsumptionPrices, `SELECT IF(EXISTS (SELECT 1 FROM consumption_meter_prices WHERE meter_id = ? AND valid_from = ?), 0,
		(SELECT COUNT(*) FROM consumption_meter_prices WHERE meter_id = ?))`, meterID, req.ValidFrom, meterID); err != nil {
		return nil, err
	}
	id := uuid.New().String()
	_, err := r.db.Exec(`INSERT INTO consumption_meter_prices (id, meter_id, user_id, valid_from, price_per_unit, base_fee_month, note)
		VALUES (?, ?, ?, ?, ?, ?, ?)
		ON DUPLICATE KEY UPDATE price_per_unit = VALUES(price_per_unit), base_fee_month = VALUES(base_fee_month), note = VALUES(note)`,
		id, meterID, userID, req.ValidFrom, req.PricePerUnit, req.BaseFeeMonth, req.Note)
	if err != nil {
		return nil, fmt.Errorf("failed to create price period: %w", err)
	}

	var period models.MeterPricePeriod
	if err := r.db.Get(&period, `SELECT * FROM consumption_meter_prices WHERE meter_id = ? AND user_id = ? AND valid_from = ?`,
		meterID, userID, req.ValidFrom); err != nil {
		return nil, fmt.Errorf("failed to load price period: %w", err)
	}
	period.ValidFrom = normalizeDate(period.ValidFrom)
	return &period, nil
}

// GetPricePeriods returns a meter's tariff history, oldest → newest.
func (r *ConsumptionRepository) GetPricePeriods(userID, meterID string) ([]models.MeterPricePeriod, error) {
	var periods []models.MeterPricePeriod
	err := r.db.Select(&periods, `SELECT * FROM consumption_meter_prices WHERE meter_id = ? AND user_id = ? ORDER BY valid_from ASC`, meterID, userID)
	if err != nil {
		return nil, fmt.Errorf("failed to get price periods: %w", err)
	}
	for i := range periods {
		periods[i].ValidFrom = normalizeDate(periods[i].ValidFrom)
	}
	return periods, nil
}

func (r *ConsumptionRepository) DeletePricePeriod(userID, meterID, id string) error {
	_, err := r.db.Exec(`DELETE FROM consumption_meter_prices WHERE id = ? AND meter_id = ? AND user_id = ?`, id, meterID, userID)
	if err != nil {
		return fmt.Errorf("failed to delete price period: %w", err)
	}
	return nil
}

// proratedCost distributes usage across [start, end] proportionally by day
// and applies the tariff (price per unit + prorated monthly base fee) that
// was in effect during each sub-segment. Time before the earliest known
// price period is left uncosted rather than guessed. prices must be sorted
// ascending by ValidFrom.
func proratedCost(prices []models.MeterPricePeriod, start, end string, usage float64) *float64 {
	if len(prices) == 0 {
		return nil
	}
	startDate, err1 := time.Parse(dateLayout, start)
	endDate, err2 := time.Parse(dateLayout, end)
	if err1 != nil || err2 != nil {
		return nil
	}
	totalDays := endDate.Sub(startDate).Hours()/24 + 1
	if totalDays <= 0 {
		return nil
	}

	var cost float64
	have := false
	for i, p := range prices {
		segStart := p.ValidFrom
		if segStart < start {
			segStart = start
		}
		segEnd := end
		if i+1 < len(prices) {
			segEndExclusive := prices[i+1].ValidFrom
			segEndInclusive := prevDay(segEndExclusive)
			if segEndInclusive < segEnd {
				segEnd = segEndInclusive
			}
		}
		if segStart > segEnd {
			continue
		}
		segStartD, e1 := time.Parse(dateLayout, segStart)
		segEndD, e2 := time.Parse(dateLayout, segEnd)
		if e1 != nil || e2 != nil {
			continue
		}
		days := segEndD.Sub(segStartD).Hours()/24 + 1
		if days <= 0 {
			continue
		}
		segUsage := usage * (days / totalDays)
		if p.PricePerUnit != nil {
			cost += segUsage * *p.PricePerUnit
			have = true
		}
		if p.BaseFeeMonth != nil {
			cost += *p.BaseFeeMonth * (days / 30.4368)
			have = true
		}
	}
	if !have {
		return nil
	}
	return &cost
}

// currentPricePeriod returns the tariff in effect today, i.e. the entry
// with the latest ValidFrom that isn't in the future. prices must be
// sorted ascending by ValidFrom.
func currentPricePeriod(prices []models.MeterPricePeriod) *models.MeterPricePeriod {
	today := time.Now().Format(dateLayout)
	var current *models.MeterPricePeriod
	for i := range prices {
		if prices[i].ValidFrom <= today {
			current = &prices[i]
		}
	}
	if current == nil && len(prices) > 0 {
		current = &prices[len(prices)-1]
	}
	return current
}

func (r *ConsumptionRepository) GetMeterByID(userID, id string) (*models.ConsumptionMeter, error) {
	var m models.ConsumptionMeter
	err := r.db.Get(&m, `SELECT cm.*, cl.name AS location_name
		FROM consumption_meters cm
		JOIN consumption_locations cl ON cl.id = cm.location_id
		WHERE cm.id = ? AND cm.user_id = ?`, id, userID)
	if err != nil {
		if err == sql.ErrNoRows {
			return nil, nil
		}
		return nil, fmt.Errorf("failed to get meter: %w", err)
	}

	r.attachLatest(&m)
	return &m, nil
}

// attachLatest fills the virtual "latest reading" fields. The solar
// registers are looked up separately because the newest reading doesn't
// necessarily carry them (they're optional per reading).
func (r *ConsumptionRepository) attachLatest(m *models.ConsumptionMeter) {
	if latest, err := r.GetLatestReading(m.ID); err == nil && latest != nil {
		m.LatestValue = &latest.Value
		m.LatestDate = &latest.ReadingDate
	}
	if !m.FeedInEnabled {
		return
	}
	var row struct {
		ReadingDate string   `db:"reading_date"`
		Value       *float64 `db:"value"`
	}
	if err := r.db.Get(&row, `SELECT reading_date, feed_in_value AS value FROM consumption_readings
		WHERE meter_id = ? AND feed_in_value IS NOT NULL ORDER BY reading_date DESC LIMIT 1`, m.ID); err == nil {
		d := normalizeDate(row.ReadingDate)
		m.LatestFeedIn, m.LatestFeedInDate = row.Value, &d
	}
	if !m.ProductionEnabled {
		return
	}
	row.Value = nil
	if err := r.db.Get(&row, `SELECT reading_date, production_value AS value FROM consumption_readings
		WHERE meter_id = ? AND production_value IS NOT NULL ORDER BY reading_date DESC LIMIT 1`, m.ID); err == nil {
		d := normalizeDate(row.ReadingDate)
		m.LatestProduction, m.LatestProductionDate = row.Value, &d
	}
}

// GetMeters returns all meters for a user, optionally including archived ones.
func (r *ConsumptionRepository) GetMeters(userID string, includeArchived bool) ([]models.ConsumptionMeter, error) {
	var meters []models.ConsumptionMeter
	query := `SELECT cm.*, cl.name AS location_name
		FROM consumption_meters cm
		JOIN consumption_locations cl ON cl.id = cm.location_id
		WHERE cm.user_id = ?`
	if !includeArchived {
		query += ` AND cm.archived = FALSE`
	}
	query += ` ORDER BY cm.sort_order ASC, cm.name ASC`

	if err := r.db.Select(&meters, query, userID); err != nil {
		return nil, fmt.Errorf("failed to get meters: %w", err)
	}

	for i := range meters {
		r.attachLatest(&meters[i])
	}

	return meters, nil
}

func (r *ConsumptionRepository) UpdateMeter(userID, id string, req *models.UpdateMeterRequest) (*models.ConsumptionMeter, error) {
	solar := solarSettings(req.MeterType, req.FeedInEnabled, req.FeedInTariff, req.ProductionEnabled, req.PVPeakKW, req.PVOrientation, req.PVTilt)
	_, err := r.db.Exec(`UPDATE consumption_meters SET
		location_id = ?, name = ?, meter_type = ?, unit = ?, meter_number = ?,
		price_per_unit = ?, base_fee_month = ?, target_per_year = ?, archived = ?,
		feed_in_enabled = ?, feed_in_tariff = ?, production_enabled = ?, pv_peak_kw = ?, pv_orientation = ?, pv_tilt = ?
		WHERE id = ? AND user_id = ?`,
		req.LocationID, req.Name, req.MeterType, req.Unit, req.MeterNumber,
		req.PricePerUnit, req.BaseFeeMonth, req.TargetPerYear, req.Archived,
		solar.feedIn, solar.tariff, solar.production, solar.peakKW, solar.orientation, solar.tilt, id, userID)
	if err != nil {
		return nil, fmt.Errorf("failed to update meter: %w", err)
	}
	return r.GetMeterByID(userID, id)
}

func (r *ConsumptionRepository) DeleteMeter(userID, id string) error {
	r.db.Exec(`DELETE FROM consumption_readings WHERE meter_id = ? AND user_id = ?`, id, userID)
	_, err := r.db.Exec(`DELETE FROM consumption_meters WHERE id = ? AND user_id = ?`, id, userID)
	if err != nil {
		return fmt.Errorf("failed to delete meter: %w", err)
	}
	return nil
}

// ============================================================================
// Readings
// ============================================================================

// CreateReading logs (or, for an existing date, overwrites) a reading.
func (r *ConsumptionRepository) CreateReading(userID, meterID string, req *models.CreateReadingRequest) (*models.ConsumptionReading, error) {
	// A day that already has one can always be corrected
	if err := r.room(models.MaxConsumptionReadings, `SELECT IF(EXISTS (SELECT 1 FROM consumption_readings WHERE meter_id = ? AND reading_date = ?), 0,
		(SELECT COUNT(*) FROM consumption_readings WHERE user_id = ?))`, meterID, req.ReadingDate, userID); err != nil {
		return nil, err
	}
	id := uuid.New().String()
	_, err := r.db.Exec(`INSERT INTO consumption_readings (id, meter_id, user_id, reading_date, value, note, feed_in_value, production_value)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		ON DUPLICATE KEY UPDATE value = VALUES(value), note = VALUES(note),
			feed_in_value = VALUES(feed_in_value), production_value = VALUES(production_value)`,
		id, meterID, userID, req.ReadingDate, req.Value, req.Note, req.FeedInValue, req.ProductionValue)
	if err != nil {
		return nil, fmt.Errorf("failed to create reading: %w", err)
	}

	return r.GetReadingByDate(userID, meterID, req.ReadingDate)
}

// normalizeDate trims a DB-scanned date to its plain YYYY-MM-DD form.
// The DSN uses parseTime=True, so DATE columns arrive from the driver as
// time.Time; scanning that into a plain Go string makes database/sql format
// it as RFC3339 ("2026-09-04T00:00:00Z") instead of "2026-09-04". Left
// un-normalized, that suffix breaks every plain string comparison against a
// "YYYY-MM-DD" boundary (e.g. a reading dated exactly on the range's end day
// sorts *after* that end day and gets silently excluded) and any
// time.Parse("2006-01-02", ...) call downstream.
func normalizeDate(s string) string {
	if len(s) > 10 {
		return s[:10]
	}
	return s
}

func (r *ConsumptionRepository) GetReadingByDate(userID, meterID, date string) (*models.ConsumptionReading, error) {
	var reading models.ConsumptionReading
	err := r.db.Get(&reading, `SELECT * FROM consumption_readings WHERE meter_id = ? AND user_id = ? AND reading_date = ?`, meterID, userID, date)
	if err != nil {
		if err == sql.ErrNoRows {
			return nil, nil
		}
		return nil, fmt.Errorf("failed to get reading: %w", err)
	}
	reading.ReadingDate = normalizeDate(reading.ReadingDate)
	return &reading, nil
}

func (r *ConsumptionRepository) GetLatestReading(meterID string) (*models.ConsumptionReading, error) {
	var reading models.ConsumptionReading
	err := r.db.Get(&reading, `SELECT * FROM consumption_readings WHERE meter_id = ? ORDER BY reading_date DESC LIMIT 1`, meterID)
	if err != nil {
		if err == sql.ErrNoRows {
			return nil, nil
		}
		return nil, fmt.Errorf("failed to get latest reading: %w", err)
	}
	reading.ReadingDate = normalizeDate(reading.ReadingDate)
	return &reading, nil
}

// GetReadings returns all readings for a meter, ordered oldest → newest.
func (r *ConsumptionRepository) GetReadings(userID, meterID string) ([]models.ConsumptionReading, error) {
	var readings []models.ConsumptionReading
	err := r.db.Select(&readings, `SELECT * FROM consumption_readings WHERE meter_id = ? AND user_id = ? ORDER BY reading_date ASC`, meterID, userID)
	if err != nil {
		return nil, fmt.Errorf("failed to get readings: %w", err)
	}
	for i := range readings {
		readings[i].ReadingDate = normalizeDate(readings[i].ReadingDate)
	}
	return readings, nil
}

func (r *ConsumptionRepository) UpdateReading(userID, meterID, date string, req *models.UpdateReadingRequest) (*models.ConsumptionReading, error) {
	if req.ReadingDate == date {
		_, err := r.db.Exec(`UPDATE consumption_readings SET value = ?, note = ?, feed_in_value = ?, production_value = ?
			WHERE meter_id = ? AND user_id = ? AND reading_date = ?`,
			req.Value, req.Note, req.FeedInValue, req.ProductionValue, meterID, userID, date)
		if err != nil {
			return nil, fmt.Errorf("failed to update reading: %w", err)
		}
		return r.GetReadingByDate(userID, meterID, date)
	}

	// Date changed: delete the old row and upsert the new one.
	if err := r.DeleteReading(userID, meterID, date); err != nil {
		return nil, err
	}
	return r.CreateReading(userID, meterID, req)
}

func (r *ConsumptionRepository) DeleteReading(userID, meterID, date string) error {
	_, err := r.db.Exec(`DELETE FROM consumption_readings WHERE meter_id = ? AND user_id = ? AND reading_date = ?`, meterID, userID, date)
	if err != nil {
		return fmt.Errorf("failed to delete reading: %w", err)
	}
	return nil
}

// ============================================================================
// Statistics & Prediction
// ============================================================================

const dateLayout = "2006-01-02"

// GetMeterStats computes usage statistics for a meter within [start, end].
func (r *ConsumptionRepository) GetMeterStats(userID, meterID, start, end string) (*models.ConsumptionStats, error) {
	readings, err := r.GetReadings(userID, meterID)
	if err != nil {
		return nil, err
	}

	meter, err := r.GetMeterByID(userID, meterID)
	if err != nil {
		return nil, err
	}

	stats := computeStats(readings, start, end)
	if stats.TotalUsage != nil {
		if prices, err := r.GetPricePeriods(userID, meterID); err == nil && len(prices) > 0 {
			stats.EstimatedCost = proratedCost(prices, start, end, *stats.TotalUsage)
		} else if meter != nil && meter.PricePerUnit != nil {
			cost := *stats.TotalUsage * *meter.PricePerUnit
			stats.EstimatedCost = &cost
		}
	}
	return stats, nil
}

// valueAtOrBefore returns the value of the latest reading at or before the
// given date. readings must be sorted ascending by date. Returns nil if no
// such reading exists.
func valueAtOrBefore(readings []models.ConsumptionReading, date string) *float64 {
	var result *float64
	for _, rd := range readings {
		if rd.ReadingDate > date {
			break
		}
		v := rd.Value
		result = &v
	}
	return result
}

func prevDay(date string) string {
	d, err := time.Parse(dateLayout, date)
	if err != nil {
		return date
	}
	return d.AddDate(0, 0, -1).Format(dateLayout)
}

// computeStats derives usage numbers for [start, end]. Whenever a reading
// exists before the window, its value is carried forward as the baseline —
// this lets a narrow window (a specific month or week, say) still yield a
// correct usage figure even when the window itself contains only a single
// reading (or none), which is the common case for meters that are read
// roughly monthly. Without a usable baseline, we fall back to comparing the
// first and last readings actually inside the window.
func computeStats(readings []models.ConsumptionReading, start, end string) *models.ConsumptionStats {
	stats := &models.ConsumptionStats{StartDate: start, EndDate: end}

	var inRange []models.ConsumptionReading
	for _, rd := range readings {
		if rd.ReadingDate >= start && rd.ReadingDate <= end {
			inRange = append(inRange, rd)
		}
	}
	stats.ReadingCount = len(inRange)
	if len(inRange) == 0 {
		return stats
	}

	last := inRange[len(inRange)-1].Value
	lastDateStr := inRange[len(inRange)-1].ReadingDate
	stats.LastValue = &last

	var first float64
	var firstDateStr string
	if baseline := valueAtOrBefore(readings, prevDay(start)); baseline != nil {
		first = *baseline
		firstDateStr = start
	} else if len(inRange) >= 2 {
		first = inRange[0].Value
		firstDateStr = inRange[0].ReadingDate
	} else {
		return stats
	}
	stats.FirstValue = &first

	usage := last - first
	stats.TotalUsage = &usage

	firstDate, err1 := time.Parse(dateLayout, firstDateStr)
	lastDate, err2 := time.Parse(dateLayout, lastDateStr)
	if err1 == nil && err2 == nil {
		days := lastDate.Sub(firstDate).Hours() / 24
		if days > 0 {
			avg := usage / days
			stats.DailyAverage = &avg
		}
	}

	return stats
}

// GetMeterPrediction derives a forecast from the recent consumption trend
// using a simple linear regression over the last data points, plus a
// year-over-year comparison when enough history is available.
func (r *ConsumptionRepository) GetMeterPrediction(userID, meterID string) (*models.ConsumptionPrediction, error) {
	readings, err := r.GetReadings(userID, meterID)
	if err != nil {
		return nil, err
	}

	meter, err := r.GetMeterByID(userID, meterID)
	if err != nil {
		return nil, err
	}

	prices, _ := r.GetPricePeriods(userID, meterID)
	return computePrediction(meter, readings, prices, time.Now()), nil
}

// currentUnitPrice is today's price per unit: the tariff history when
// there is one, else the meter's flat price.
func currentUnitPrice(meter *models.ConsumptionMeter, prices []models.MeterPricePeriod) *float64 {
	if current := currentPricePeriod(prices); current != nil {
		return current.PricePerUnit
	}
	if meter != nil {
		return meter.PricePerUnit
	}
	return nil
}

func computePrediction(meter *models.ConsumptionMeter, readings []models.ConsumptionReading, prices []models.MeterPricePeriod, now time.Time) *models.ConsumptionPrediction {
	prediction := &models.ConsumptionPrediction{Confidence: 0}
	if len(readings) < 2 {
		return prediction
	}

	// Use the trailing window (last 180 days of readings, or everything if
	// there's less history than that) to estimate the current daily rate.
	cutoff := now.AddDate(0, 0, -180).Format(dateLayout)
	var window []models.ConsumptionReading
	for _, rd := range readings {
		if rd.ReadingDate >= cutoff {
			window = append(window, rd)
		}
	}
	if len(window) < 2 {
		// Not enough recent data — fall back to the last 5 readings overall.
		start := len(readings) - 5
		if start < 0 {
			start = 0
		}
		window = readings[start:]
	}

	rate, rSquared := linearRegressionRate(window)
	if rate != nil {
		prediction.DailyRate = rate
		month := *rate * 30
		year := *rate * 365
		prediction.ProjectedMonth = &month
		prediction.ProjectedYear = &year

		// Future costs use today's tariff, not a historical blend.
		if len(prices) > 0 {
			if current := currentPricePeriod(prices); current != nil && (current.PricePerUnit != nil || current.BaseFeeMonth != nil) {
				cost := year*derefOr(current.PricePerUnit, 0) + derefOr(current.BaseFeeMonth, 0)*12
				prediction.EstimatedYearlyCost = &cost
			}
		} else if meter != nil && (meter.PricePerUnit != nil || meter.BaseFeeMonth != nil) {
			cost := year*derefOr(meter.PricePerUnit, 0) + derefOr(meter.BaseFeeMonth, 0)*12
			prediction.EstimatedYearlyCost = &cost
		}
	}

	// Confidence: more readings and a tighter linear fit → higher confidence.
	countFactor := math.Min(1, float64(len(window))/10)
	prediction.Confidence = math.Round(countFactor*rSquared*100) / 100

	// Anomaly detection: flag when the recent trend runs far hotter than
	// the meter's own longer-term history — a common signal for a leak
	// (water/gas) or an unexplained jump in usage.
	if rate != nil && *rate > 0 && len(readings) > len(window) {
		if baseline := historicalDailyRate(readings, window); baseline != nil && *baseline > 0.0001 && *rate > *baseline*1.6 {
			prediction.AnomalyDetected = true
			above := math.Round((*rate / *baseline - 1) * 100)
			prediction.AnomalyPercent = &above
			msg := anomalyMessage(meter, above)
			prediction.AnomalyMessage = &msg
		}
	}

	// Year-over-year: the 12 months up to the last reading against the 12
	// before them. Both windows must be covered by readings — comparing a
	// full year with a window that only has data for its last few months
	// would report a huge, meaningless increase.
	series := newCounterSeries(readings, consumptionRegister)
	if len(series) > 0 {
		last := series[len(series)-1].date
		yearAgo := last.AddDate(-1, 0, 0)
		if previous, ok := series.delta(yearAgo.AddDate(-1, 0, 0), yearAgo, uniformWeight); ok {
			prediction.PreviousYearUsage = &previous
			if current, ok := series.delta(yearAgo, last, uniformWeight); ok && previous != 0 {
				pct := (current - previous) / previous * 100
				prediction.YearOverYearChangePct = &pct
			}
		}
	}

	return prediction
}

// linearRegressionRate fits a line (value over days-since-first-reading) and
// returns its slope (units/day) plus the R² goodness of fit.
// historicalDailyRate derives a baseline daily rate from the readings older
// than the ones used for the "recent" rate window, so the two are computed
// from largely independent stretches of history.
func historicalDailyRate(readings, window []models.ConsumptionReading) *float64 {
	if len(readings) <= len(window) {
		return nil
	}
	older := readings[:len(readings)-len(window)]
	if len(older) < 2 {
		return nil
	}
	first := older[0]
	last := older[len(older)-1]
	firstDate, e1 := time.Parse(dateLayout, first.ReadingDate)
	lastDate, e2 := time.Parse(dateLayout, last.ReadingDate)
	if e1 != nil || e2 != nil {
		return nil
	}
	days := lastDate.Sub(firstDate).Hours() / 24
	if days <= 0 {
		return nil
	}
	rate := (last.Value - first.Value) / days
	return &rate
}

func anomalyMessage(meter *models.ConsumptionMeter, pctAbove float64) string {
	if meter != nil {
		switch meter.MeterType {
		case models.MeterTypeWater, models.MeterTypeGas:
			return fmt.Sprintf("Verbrauch zuletzt %.0f%% über dem üblichen Niveau — möglicherweise ein Leck. Zählerstand prüfen.", pctAbove)
		case models.MeterTypeElectricity:
			return fmt.Sprintf("Verbrauch zuletzt %.0f%% über dem üblichen Niveau — deutlich erhöhter Stromverbrauch.", pctAbove)
		}
	}
	return fmt.Sprintf("Verbrauch zuletzt %.0f%% über dem üblichen Niveau.", pctAbove)
}

func linearRegressionRate(readings []models.ConsumptionReading) (*float64, float64) {
	if len(readings) < 2 {
		return nil, 0
	}

	firstDate, _ := time.Parse(dateLayout, readings[0].ReadingDate)
	xs := make([]float64, len(readings))
	ys := make([]float64, len(readings))
	for i, rd := range readings {
		d, _ := time.Parse(dateLayout, rd.ReadingDate)
		xs[i] = d.Sub(firstDate).Hours() / 24
		ys[i] = rd.Value
	}

	n := float64(len(readings))
	var sumX, sumY, sumXY, sumXX float64
	for i := range xs {
		sumX += xs[i]
		sumY += ys[i]
		sumXY += xs[i] * ys[i]
		sumXX += xs[i] * xs[i]
	}

	denom := n*sumXX - sumX*sumX
	if denom == 0 {
		return nil, 0
	}
	slope := (n*sumXY - sumX*sumY) / denom
	intercept := (sumY - slope*sumX) / n

	// R²
	meanY := sumY / n
	var ssTot, ssRes float64
	for i := range xs {
		predicted := slope*xs[i] + intercept
		ssRes += (ys[i] - predicted) * (ys[i] - predicted)
		ssTot += (ys[i] - meanY) * (ys[i] - meanY)
	}
	rSquared := 1.0
	if ssTot > 0 {
		rSquared = 1 - ssRes/ssTot
	}
	if rSquared < 0 {
		rSquared = 0
	}

	if slope < 0 {
		slope = 0
	}
	return &slope, rSquared
}

func derefOr(v *float64, fallback float64) float64 {
	if v == nil {
		return fallback
	}
	return *v
}

// GetLocationSummary aggregates usage of all meters at a location, grouped
// by meter type, over [start, end], along with a combined forecast per type.
func (r *ConsumptionRepository) GetLocationSummary(userID, locationID, start, end string) (*models.LocationSummary, error) {
	location, err := r.GetLocationByID(userID, locationID)
	if err != nil || location == nil {
		return nil, err
	}

	meters, err := r.GetMeters(userID, false)
	if err != nil {
		return nil, err
	}

	byType := make(map[models.MeterType]models.ConsumptionStats)
	predAgg := make(map[models.MeterType]*predictionAccumulator)

	for _, m := range meters {
		if m.LocationID != locationID {
			continue
		}
		if stats, err := r.GetMeterStats(userID, m.ID, start, end); err == nil {
			if existing, ok := byType[m.MeterType]; ok {
				byType[m.MeterType] = mergeStats(existing, *stats)
			} else {
				byType[m.MeterType] = *stats
			}
		}

		if pred, err := r.GetMeterPrediction(userID, m.ID); err == nil && pred != nil {
			agg, ok := predAgg[m.MeterType]
			if !ok {
				agg = &predictionAccumulator{}
				predAgg[m.MeterType] = agg
			}
			agg.add(pred, m.Name)
		}
	}

	prediction := make(map[models.MeterType]models.ConsumptionPrediction)
	for t, agg := range predAgg {
		prediction[t] = agg.result()
	}

	location.Meters = nil
	return &models.LocationSummary{Location: *location, ByType: byType, Prediction: prediction}, nil
}

// predictionAccumulator sums the per-meter forecasts of a location's meters
// of the same type into one combined forecast.
type predictionAccumulator struct {
	dailyRate, projectedMonth, projectedYear, estimatedCost, prevUsage, curUsage float64
	haveDailyRate, haveProjectedMonth, haveProjectedYear, haveEstimatedCost      bool
	haveUsageTrend                                                               bool
	confidenceSum                                                                float64
	confidenceCount                                                              int
	anomalousMeters                                                              []string
}

func (a *predictionAccumulator) add(p *models.ConsumptionPrediction, meterName string) {
	if p.AnomalyDetected {
		a.anomalousMeters = append(a.anomalousMeters, meterName)
	}
	if p.DailyRate != nil {
		a.dailyRate += *p.DailyRate
		a.haveDailyRate = true
	}
	if p.ProjectedMonth != nil {
		a.projectedMonth += *p.ProjectedMonth
		a.haveProjectedMonth = true
	}
	if p.ProjectedYear != nil {
		a.projectedYear += *p.ProjectedYear
		a.haveProjectedYear = true
	}
	if p.EstimatedYearlyCost != nil {
		a.estimatedCost += *p.EstimatedYearlyCost
		a.haveEstimatedCost = true
	}
	if p.PreviousYearUsage != nil && p.YearOverYearChangePct != nil {
		cur := *p.PreviousYearUsage * (1 + *p.YearOverYearChangePct/100)
		a.prevUsage += *p.PreviousYearUsage
		a.curUsage += cur
		a.haveUsageTrend = true
	}
	a.confidenceSum += p.Confidence
	a.confidenceCount++
}

func (a *predictionAccumulator) result() models.ConsumptionPrediction {
	pred := models.ConsumptionPrediction{}
	if a.haveDailyRate {
		v := a.dailyRate
		pred.DailyRate = &v
	}
	if a.haveProjectedMonth {
		v := a.projectedMonth
		pred.ProjectedMonth = &v
	}
	if a.haveProjectedYear {
		v := a.projectedYear
		pred.ProjectedYear = &v
	}
	if a.haveEstimatedCost {
		v := a.estimatedCost
		pred.EstimatedYearlyCost = &v
	}
	if a.haveUsageTrend {
		v := a.prevUsage
		pred.PreviousYearUsage = &v
		if a.prevUsage != 0 {
			pct := (a.curUsage - a.prevUsage) / a.prevUsage * 100
			pred.YearOverYearChangePct = &pct
		}
	}
	if a.confidenceCount > 0 {
		pred.Confidence = math.Round(a.confidenceSum/float64(a.confidenceCount)*100) / 100
	}
	if len(a.anomalousMeters) > 0 {
		pred.AnomalyDetected = true
		pred.AnomalyMeters = a.anomalousMeters
		msg := fmt.Sprintf("Ungewöhnlich hoher Verbrauch bei: %s.", strings.Join(a.anomalousMeters, ", "))
		pred.AnomalyMessage = &msg
	}
	return pred
}

// GetLocationSeries returns a combined cumulative series across all
// (non-archived) meters of the given type at a location — each meter's
// counter is carried forward and summed at every date any of them was read
// within [start, end]. This powers a location-level trend chart even though
// no single meter spans the whole picture.
func (r *ConsumptionRepository) GetLocationSeries(userID, locationID string, meterType models.MeterType, start, end string) ([]models.ConsumptionPoint, error) {
	meters, err := r.GetMeters(userID, false)
	if err != nil {
		return nil, err
	}

	var perMeterReadings [][]models.ConsumptionReading
	dateSet := make(map[string]bool)
	for _, m := range meters {
		if m.LocationID != locationID || m.MeterType != meterType {
			continue
		}
		readings, err := r.GetReadings(userID, m.ID)
		if err != nil {
			return nil, err
		}
		perMeterReadings = append(perMeterReadings, readings)
		for _, rd := range readings {
			if rd.ReadingDate >= start && rd.ReadingDate <= end {
				dateSet[rd.ReadingDate] = true
			}
		}
	}
	if len(perMeterReadings) == 0 {
		return []models.ConsumptionPoint{}, nil
	}

	dates := make([]string, 0, len(dateSet))
	for d := range dateSet {
		dates = append(dates, d)
	}
	sort.Strings(dates)

	points := make([]models.ConsumptionPoint, 0, len(dates))
	for _, d := range dates {
		var sum float64
		have := false
		for _, readings := range perMeterReadings {
			if v := valueAtOrBefore(readings, d); v != nil {
				sum += *v
				have = true
			}
		}
		if have {
			points = append(points, models.ConsumptionPoint{Date: d, Value: sum})
		}
	}
	return points, nil
}

func mergeStats(a, b models.ConsumptionStats) models.ConsumptionStats {
	merged := models.ConsumptionStats{StartDate: a.StartDate, EndDate: a.EndDate}
	merged.ReadingCount = a.ReadingCount + b.ReadingCount

	if a.TotalUsage != nil || b.TotalUsage != nil {
		total := derefOr(a.TotalUsage, 0) + derefOr(b.TotalUsage, 0)
		merged.TotalUsage = &total
	}
	if a.EstimatedCost != nil || b.EstimatedCost != nil {
		cost := derefOr(a.EstimatedCost, 0) + derefOr(b.EstimatedCost, 0)
		merged.EstimatedCost = &cost
	}
	return merged
}

// ============================================================================
// Dashboard
// ============================================================================

func (r *ConsumptionRepository) GetDashboard(userID string) (*models.ConsumptionDashboard, error) {
	dash := &models.ConsumptionDashboard{}

	r.db.Get(&dash.LocationCount, `SELECT COUNT(*) FROM consumption_locations WHERE user_id = ?`, userID)
	r.db.Get(&dash.MeterCount, `SELECT COUNT(*) FROM consumption_meters WHERE user_id = ? AND archived = FALSE`, userID)

	var latestDate sql.NullString
	r.db.Get(&latestDate, `SELECT MAX(reading_date) FROM consumption_readings WHERE user_id = ?`, userID)
	if latestDate.Valid {
		d := normalizeDate(latestDate.String)
		dash.LatestReadingAt = &d
		if parsed, err := time.Parse(dateLayout, d); err == nil {
			days := int(math.Floor(time.Since(parsed).Hours() / 24))
			dash.DaysSinceLast = &days
		}
	}

	meters, err := r.GetMeters(userID, false)
	if err == nil {
		var monthlyCost float64
		hasCost := false
		for _, m := range meters {
			if m.BaseFeeMonth != nil {
				monthlyCost += *m.BaseFeeMonth
				hasCost = true
			}
			if m.PricePerUnit != nil {
				pred, err := r.GetMeterPrediction(userID, m.ID)
				if err == nil && pred.ProjectedMonth != nil {
					monthlyCost += *pred.ProjectedMonth * *m.PricePerUnit
					hasCost = true
				}
			}
		}
		if hasCost {
			dash.MonthlyEstimatedCost = &monthlyCost
		}
	}

	return dash, nil
}

// ============================================================================
// Period breakdowns ("Monats-/Wochenvergleich" bar charts, with YoY overlay)
// ============================================================================

// periodBoundaries returns ascending boundary dates covering [start, end],
// aligned to calendar weeks (Monday-start) or calendar months. Bucket i
// covers [boundaries[i], boundaries[i+1]).
func periodBoundaries(start, end time.Time, granularity string) []time.Time {
	var boundaries []time.Time
	if granularity == "week" {
		wd := int(start.Weekday())
		if wd == 0 {
			wd = 7
		}
		cursor := start.AddDate(0, 0, -(wd - 1))
		for !cursor.After(end) {
			boundaries = append(boundaries, cursor)
			cursor = cursor.AddDate(0, 0, 7)
		}
		boundaries = append(boundaries, cursor)
		return boundaries
	}

	cursor := time.Date(start.Year(), start.Month(), 1, 0, 0, 0, 0, time.UTC)
	for !cursor.After(end) {
		boundaries = append(boundaries, cursor)
		cursor = cursor.AddDate(0, 1, 0)
	}
	boundaries = append(boundaries, cursor)
	return boundaries
}

var germanMonthAbbrev = []string{"Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"}

func bucketLabel(periodStart time.Time, granularity string) string {
	if granularity == "week" {
		_, week := periodStart.ISOWeek()
		return fmt.Sprintf("KW %d", week)
	}
	return fmt.Sprintf("%s %d", germanMonthAbbrev[int(periodStart.Month())-1], periodStart.Year())
}

// computeBuckets aggregates readings into calendar-aligned buckets over
// [start, end]. The counter is interpolated at every bucket boundary, so a
// meter read mid-month splits that interval's usage across both months
// instead of booking all of it on the month the reading happens to fall
// in. The running period is measured up to the last reading (MeasuredUntil)
// and compared with the same days one year earlier.
func computeBuckets(readings []models.ConsumptionReading, start, end, granularity string) []models.ConsumptionBucket {
	return bucketsFor(newCounterSeries(readings, consumptionRegister), start, end, granularity, uniformWeight)
}

func bucketsFor(series counterSeries, start, end, granularity string, w weightFunc) []models.ConsumptionBucket {
	startDate, err1 := time.Parse(dateLayout, start)
	endDate, err2 := time.Parse(dateLayout, end)
	if err1 != nil || err2 != nil || !endDate.After(startDate) {
		return []models.ConsumptionBucket{}
	}

	boundaries := periodBoundaries(startDate, endDate, granularity)
	buckets := make([]models.ConsumptionBucket, 0, len(boundaries)-1)
	for i := 0; i < len(boundaries)-1; i++ {
		periodStart := boundaries[i]
		periodEnd := boundaries[i+1].AddDate(0, 0, -1)

		b := models.ConsumptionBucket{
			PeriodStart: fmtDay(periodStart),
			PeriodEnd:   fmtDay(periodEnd),
			Label:       bucketLabel(periodStart, granularity),
		}

		compareEnd := periodEnd
		if m, ok := series.usageOver(periodStart, periodEnd, w, false); ok {
			usage := m.usage
			b.Usage = &usage
			if m.until.Before(periodEnd) {
				until := fmtDay(m.until)
				b.MeasuredUntil = &until
				compareEnd = m.until
			}
		}

		prevStart, prevEnd := periodStart.AddDate(-1, 0, 0), compareEnd.AddDate(-1, 0, 0)
		if m, ok := series.usageOver(prevStart, prevEnd, w, false); ok && m.until.Equal(prevEnd) {
			usage := m.usage
			b.PreviousYearUsage = &usage
		}

		buckets = append(buckets, b)
	}
	return buckets
}

// GetMeterBreakdown returns per-period usage buckets for a meter over
// [start, end], for a "Verbrauch pro Monat/Woche" comparison chart.
func (r *ConsumptionRepository) GetMeterBreakdown(userID, meterID, start, end, granularity string) ([]models.ConsumptionBucket, error) {
	readings, err := r.GetReadings(userID, meterID)
	if err != nil {
		return nil, err
	}
	meter, err := r.GetMeterByID(userID, meterID)
	if err != nil || meter == nil {
		return nil, err
	}

	buckets := computeBuckets(readings, start, end, granularity)

	prices, _ := r.GetPricePeriods(userID, meterID)
	for i := range buckets {
		if buckets[i].Usage == nil {
			continue
		}
		if len(prices) > 0 {
			buckets[i].Cost = proratedCost(prices, buckets[i].PeriodStart, buckets[i].PeriodEnd, *buckets[i].Usage)
		} else if meter != nil && meter.PricePerUnit != nil {
			cost := *buckets[i].Usage * *meter.PricePerUnit
			buckets[i].Cost = &cost
		}
	}
	return buckets, nil
}

// GetLocationBreakdown sums GetMeterBreakdown across every meter of the
// given type at a location — the buckets line up index-for-index since
// they're all computed over the same [start, end, granularity].
func (r *ConsumptionRepository) GetLocationBreakdown(userID, locationID string, meterType models.MeterType, start, end, granularity string) ([]models.ConsumptionBucket, error) {
	meters, err := r.GetMeters(userID, false)
	if err != nil {
		return nil, err
	}

	var merged []models.ConsumptionBucket
	for _, m := range meters {
		if m.LocationID != locationID || m.MeterType != meterType {
			continue
		}
		buckets, err := r.GetMeterBreakdown(userID, m.ID, start, end, granularity)
		if err != nil {
			continue
		}
		if merged == nil {
			merged = buckets
			continue
		}
		for i := range merged {
			if i >= len(buckets) {
				break
			}
			merged[i] = mergeBucket(merged[i], buckets[i])
		}
	}
	if merged == nil {
		merged = []models.ConsumptionBucket{}
	}
	return merged, nil
}

func mergeBucket(a, b models.ConsumptionBucket) models.ConsumptionBucket {
	merged := models.ConsumptionBucket{PeriodStart: a.PeriodStart, PeriodEnd: a.PeriodEnd, Label: a.Label}
	if a.Usage != nil || b.Usage != nil {
		v := derefOr(a.Usage, 0) + derefOr(b.Usage, 0)
		merged.Usage = &v
	}
	if a.Cost != nil || b.Cost != nil {
		v := derefOr(a.Cost, 0) + derefOr(b.Cost, 0)
		merged.Cost = &v
	}
	if a.PreviousYearUsage != nil || b.PreviousYearUsage != nil {
		v := derefOr(a.PreviousYearUsage, 0) + derefOr(b.PreviousYearUsage, 0)
		merged.PreviousYearUsage = &v
	}
	merged.MeasuredUntil = a.MeasuredUntil
	if b.MeasuredUntil != nil && (merged.MeasuredUntil == nil || *b.MeasuredUntil < *merged.MeasuredUntil) {
		merged.MeasuredUntil = b.MeasuredUntil
	}
	return merged
}

// ============================================================================
// Reading reminders
// ============================================================================

// MeterReminderInfo is the subset of meter data needed to decide whether a
// "you haven't logged a reading in a while" push is due.
type MeterReminderInfo struct {
	ID              string
	Name            string
	LocationName    string
	LastReadingDate *string
	CreatedAt       time.Time
}

// GetMetersDueForReminder returns a user's non-archived meters that haven't
// been read in at least staleDays days (counting from the meter's creation
// date if it has no readings at all) and haven't had a reminder sent in the
// last cooldownDays days.
func (r *ConsumptionRepository) GetMetersDueForReminder(userID string, staleDays, cooldownDays int) ([]MeterReminderInfo, error) {
	meters, err := r.GetMeters(userID, false)
	if err != nil {
		return nil, err
	}

	var lastReminders []struct {
		ID                 string     `db:"id"`
		LastReminderSentAt *time.Time `db:"last_reminder_sent_at"`
	}
	if err := r.db.Select(&lastReminders, `SELECT id, last_reminder_sent_at FROM consumption_meters WHERE user_id = ?`, userID); err != nil {
		return nil, fmt.Errorf("failed to load reminder state: %w", err)
	}
	lastReminderByID := make(map[string]*time.Time, len(lastReminders))
	for _, lr := range lastReminders {
		lastReminderByID[lr.ID] = lr.LastReminderSentAt
	}

	now := time.Now()
	var due []MeterReminderInfo
	for _, m := range meters {
		var lastReadingAge time.Duration
		if m.LatestDate != nil {
			d, err := time.Parse(dateLayout, normalizeDate(*m.LatestDate))
			if err != nil {
				continue
			}
			lastReadingAge = now.Sub(d)
		} else {
			lastReadingAge = now.Sub(m.CreatedAt)
		}
		if lastReadingAge < time.Duration(staleDays)*24*time.Hour {
			continue
		}
		if lastSent := lastReminderByID[m.ID]; lastSent != nil && now.Sub(*lastSent) < time.Duration(cooldownDays)*24*time.Hour {
			continue
		}
		due = append(due, MeterReminderInfo{
			ID:              m.ID,
			Name:            m.Name,
			LocationName:    m.LocationName,
			LastReadingDate: m.LatestDate,
			CreatedAt:       m.CreatedAt,
		})
	}
	return due, nil
}

// MarkReminderSent stamps last_reminder_sent_at = now for the given meters.
func (r *ConsumptionRepository) MarkReminderSent(meterIDs []string) error {
	if len(meterIDs) == 0 {
		return nil
	}
	query, args, err := sqlx.In(`UPDATE consumption_meters SET last_reminder_sent_at = ? WHERE id IN (?)`,
		time.Now(), meterIDs)
	if err != nil {
		return err
	}
	_, err = r.db.Exec(r.db.Rebind(query), args...)
	return err
}
