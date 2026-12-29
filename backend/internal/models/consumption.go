package models

import "time"

// What an account can store, far above what a household has. The readings are
// loaded all at once for every chart: 30,000 are ten meters read every day for
// eight years.
const (
	MaxConsumptionLocations = 50
	MaxConsumptionMeters    = 100
	MaxConsumptionReadings  = 30_000
	// MaxConsumptionPrices per meter
	MaxConsumptionPrices = 200
)

// ============================================================================
// Locations ("Zuhause") — group meters together for combined statistics
// ============================================================================

// ConsumptionLocation represents a place (e.g. "Zuhause", "Ferienwohnung")
// that groups one or more meters for combined statistics.
type ConsumptionLocation struct {
	ID        string    `json:"id" db:"id"`
	UserID    string    `json:"user_id" db:"user_id"`
	Name      string    `json:"name" db:"name"`
	Icon      *string   `json:"icon,omitempty" db:"icon"`
	SortOrder int       `json:"sort_order" db:"sort_order"`
	CreatedAt time.Time `json:"created_at" db:"created_at"`
	UpdatedAt time.Time `json:"updated_at" db:"updated_at"`

	// Virtual — populated in Go, not a DB column
	Meters []ConsumptionMeter `json:"meters,omitempty" db:"-"`
}

// CreateLocationRequest is the payload for creating/updating a location
type CreateLocationRequest struct {
	Name string  `json:"name" binding:"required"`
	Icon *string `json:"icon,omitempty"`
}

// ============================================================================
// Meters ("Zähler")
// ============================================================================

// MeterType is the kind of consumption a meter tracks
type MeterType string

const (
	MeterTypeElectricity MeterType = "electricity"
	MeterTypeWater       MeterType = "water"
	MeterTypeGas         MeterType = "gas"
	MeterTypeHeat        MeterType = "heat"
	MeterTypeOther       MeterType = "other"
)

// ConsumptionMeter represents a single meter (e.g. "Zähler Keller")
type ConsumptionMeter struct {
	ID            string    `json:"id" db:"id"`
	UserID        string    `json:"user_id" db:"user_id"`
	LocationID    string    `json:"location_id" db:"location_id"`
	Name          string    `json:"name" db:"name"`
	MeterType     MeterType `json:"meter_type" db:"meter_type"`
	Unit          string    `json:"unit" db:"unit"` // e.g. "kWh", "m³", "l"
	MeterNumber   *string   `json:"meter_number,omitempty" db:"meter_number"`
	PricePerUnit  *float64  `json:"price_per_unit,omitempty" db:"price_per_unit"`   // currency per unit
	BaseFeeMonth  *float64  `json:"base_fee_month,omitempty" db:"base_fee_month"`   // fixed monthly fee
	TargetPerYear *float64  `json:"target_per_year,omitempty" db:"target_per_year"` // optional consumption goal
	SortOrder     int       `json:"sort_order" db:"sort_order"`
	Archived      bool      `json:"archived" db:"archived"`
	CreatedAt     time.Time `json:"created_at" db:"created_at"`
	UpdatedAt     time.Time `json:"updated_at" db:"updated_at"`

	// Solar ("Einspeisung"): an electricity meter with a second register
	// for the energy fed into the grid (Zweirichtungszähler, OBIS 2.8.0),
	// optionally plus the PV system's own production counter. Feed-in is
	// tracked strictly on its own — it never offsets the consumption,
	// cost or prediction numbers of the meter.
	FeedInEnabled     bool     `json:"feed_in_enabled" db:"feed_in_enabled"`
	FeedInTariff      *float64 `json:"feed_in_tariff,omitempty" db:"feed_in_tariff"` // Feed-in tariff €/kWh
	ProductionEnabled bool     `json:"production_enabled" db:"production_enabled"`
	PVPeakKW          *float64 `json:"pv_peak_kw,omitempty" db:"pv_peak_kw"` // installed PV power (kWp)
	// Where the modules face: S, SE, SW, E, W or EW (half east, half west).
	// Nil means not set — the sun forecast then assumes south.
	PVOrientation *string `json:"pv_orientation,omitempty" db:"pv_orientation"`
	PVTilt        *int    `json:"pv_tilt,omitempty" db:"pv_tilt"` // module tilt in degrees; nil = unknown

	// Bookkeeping for the "Ablese-Erinnerung" push. Must stay mapped even
	// though the API doesn't expose it: the meter queries select cm.*, and
	// sqlx fails the whole scan on any column without a destination field.
	LastReminderSentAt *time.Time `json:"-" db:"last_reminder_sent_at"`

	// Virtual — populated from JOINs / extra queries
	LocationName         string   `json:"location_name,omitempty" db:"location_name"`
	LatestValue          *float64 `json:"latest_value,omitempty" db:"-"`
	LatestDate           *string  `json:"latest_date,omitempty" db:"-"`
	LatestFeedIn         *float64 `json:"latest_feed_in,omitempty" db:"-"`
	LatestFeedInDate     *string  `json:"latest_feed_in_date,omitempty" db:"-"`
	LatestProduction     *float64 `json:"latest_production,omitempty" db:"-"`
	LatestProductionDate *string  `json:"latest_production_date,omitempty" db:"-"`
}

// CreateMeterRequest is the payload for creating a meter
type CreateMeterRequest struct {
	LocationID        string    `json:"location_id" binding:"required"`
	Name              string    `json:"name" binding:"required"`
	MeterType         MeterType `json:"meter_type" binding:"required"`
	Unit              string    `json:"unit" binding:"required"`
	MeterNumber       *string   `json:"meter_number,omitempty"`
	PricePerUnit      *float64  `json:"price_per_unit,omitempty"`
	BaseFeeMonth      *float64  `json:"base_fee_month,omitempty"`
	TargetPerYear     *float64  `json:"target_per_year,omitempty"`
	FeedInEnabled     bool      `json:"feed_in_enabled"`
	FeedInTariff      *float64  `json:"feed_in_tariff,omitempty"`
	ProductionEnabled bool      `json:"production_enabled"`
	PVPeakKW          *float64  `json:"pv_peak_kw,omitempty"`
	PVOrientation     *string   `json:"pv_orientation,omitempty" binding:"omitempty,oneof=S SE SW E W EW"`
	PVTilt            *int      `json:"pv_tilt,omitempty" binding:"omitempty,min=0,max=90"`
}

// UpdateMeterRequest is the payload for updating a meter
type UpdateMeterRequest struct {
	LocationID        string    `json:"location_id" binding:"required"`
	Name              string    `json:"name" binding:"required"`
	MeterType         MeterType `json:"meter_type" binding:"required"`
	Unit              string    `json:"unit" binding:"required"`
	MeterNumber       *string   `json:"meter_number,omitempty"`
	PricePerUnit      *float64  `json:"price_per_unit,omitempty"`
	BaseFeeMonth      *float64  `json:"base_fee_month,omitempty"`
	TargetPerYear     *float64  `json:"target_per_year,omitempty"`
	FeedInEnabled     bool      `json:"feed_in_enabled"`
	FeedInTariff      *float64  `json:"feed_in_tariff,omitempty"`
	ProductionEnabled bool      `json:"production_enabled"`
	PVPeakKW          *float64  `json:"pv_peak_kw,omitempty"`
	PVOrientation     *string   `json:"pv_orientation,omitempty" binding:"omitempty,oneof=S SE SW E W EW"`
	PVTilt            *int      `json:"pv_tilt,omitempty" binding:"omitempty,min=0,max=90"`
	Archived          bool      `json:"archived"`
}

// ============================================================================
// Readings ("Zählerstände / Ablesungen")
// ============================================================================

// ConsumptionReading is a single meter reading on a given date
type ConsumptionReading struct {
	ID          string  `json:"id" db:"id"`
	MeterID     string  `json:"meter_id" db:"meter_id"`
	UserID      string  `json:"user_id" db:"user_id"`
	ReadingDate string  `json:"reading_date" db:"reading_date"` // YYYY-MM-DD
	Value       float64 `json:"value" db:"value"`
	Note        *string `json:"note,omitempty" db:"note"`
	// Optional solar registers, only for meters with FeedInEnabled.
	FeedInValue     *float64  `json:"feed_in_value,omitempty" db:"feed_in_value"`
	ProductionValue *float64  `json:"production_value,omitempty" db:"production_value"`
	CreatedAt       time.Time `json:"created_at" db:"created_at"`
	UpdatedAt       time.Time `json:"updated_at" db:"updated_at"`
}

// CreateReadingRequest is the payload for logging a reading. Value is a
// pointer so a counter standing at exactly 0 (a brand-new meter) still
// passes the "required" check.
type CreateReadingRequest struct {
	ReadingDate     string   `json:"reading_date" binding:"required"`
	Value           *float64 `json:"value" binding:"required,gte=0"`
	Note            *string  `json:"note,omitempty"`
	FeedInValue     *float64 `json:"feed_in_value,omitempty" binding:"omitempty,gte=0"`
	ProductionValue *float64 `json:"production_value,omitempty" binding:"omitempty,gte=0"`
}

// UpdateReadingRequest is the payload for updating a reading
type UpdateReadingRequest = CreateReadingRequest

// ============================================================================
// Statistics & Prediction
// ============================================================================

// ConsumptionPoint is one (date, cumulative value) sample used for charts
type ConsumptionPoint struct {
	Date  string  `json:"date"`
	Value float64 `json:"value"`
}

// ConsumptionStats holds aggregated usage numbers for a meter (or a whole
// location, when meter readings of the same type are summed together)
// over a time range.
type ConsumptionStats struct {
	StartDate     string   `json:"start_date"`
	EndDate       string   `json:"end_date"`
	FirstValue    *float64 `json:"first_value,omitempty"`
	LastValue     *float64 `json:"last_value,omitempty"`
	TotalUsage    *float64 `json:"total_usage,omitempty"`   // last - first in range
	DailyAverage  *float64 `json:"daily_average,omitempty"` // usage per day
	ReadingCount  int      `json:"reading_count"`
	EstimatedCost *float64 `json:"estimated_cost,omitempty"` // usage * price
}

// ConsumptionPrediction is a statistical forecast derived from the recent
// consumption trend (simple linear regression over daily usage rate).
type ConsumptionPrediction struct {
	DailyRate             *float64 `json:"daily_rate,omitempty"`            // avg. units per day, recent trend
	ProjectedMonth        *float64 `json:"projected_month,omitempty"`       // rate * 30
	ProjectedYear         *float64 `json:"projected_year,omitempty"`        // rate * 365
	EstimatedYearlyCost   *float64 `json:"estimated_yearly_cost,omitempty"` // projected year * price + 12*base fee
	PreviousYearUsage     *float64 `json:"previous_year_usage,omitempty"`   // usage in the matching period one year ago
	YearOverYearChangePct *float64 `json:"year_over_year_change_pct,omitempty"`
	Confidence            float64  `json:"confidence"` // 0..1, based on amount/spread of data

	// Anomaly detection: flags when the recent daily rate is far above the
	// meter's own historical baseline (possible leak / unusually high use).
	AnomalyDetected bool `json:"anomaly_detected"`
	// How far above its usual level a meter runs, and at a location which meters do.
	// The app writes the sentence in its own language, the message is for older versions of it.
	AnomalyPercent *float64 `json:"anomaly_percent,omitempty"`
	AnomalyMeters  []string `json:"anomaly_meters,omitempty"`
	AnomalyMessage *string  `json:"anomaly_message,omitempty"`
}

// ConsumptionBucket is one aggregated period (week/month) of usage, used
// for period-comparison bar charts with an optional year-over-year overlay.
type ConsumptionBucket struct {
	PeriodStart       string   `json:"period_start"`
	PeriodEnd         string   `json:"period_end"`
	Label             string   `json:"label"`
	Usage             *float64 `json:"usage,omitempty"`
	Cost              *float64 `json:"cost,omitempty"`
	PreviousYearUsage *float64 `json:"previous_year_usage,omitempty"`
	// Set when the readings only cover the period up to this day (the
	// running month); PreviousYearUsage then covers the same days.
	MeasuredUntil *string `json:"measured_until,omitempty"`
}

// ============================================================================
// Tariff history ("Tarifwechsel-Historie")
// ============================================================================

// MeterPricePeriod is one entry in a meter's tariff history: the price that
// applies from ValidFrom onward, until superseded by the next entry (or
// "now", for the most recent one).
type MeterPricePeriod struct {
	ID           string    `json:"id" db:"id"`
	MeterID      string    `json:"meter_id" db:"meter_id"`
	UserID       string    `json:"user_id" db:"user_id"`
	ValidFrom    string    `json:"valid_from" db:"valid_from"`
	PricePerUnit *float64  `json:"price_per_unit,omitempty" db:"price_per_unit"`
	BaseFeeMonth *float64  `json:"base_fee_month,omitempty" db:"base_fee_month"`
	Note         *string   `json:"note,omitempty" db:"note"`
	CreatedAt    time.Time `json:"created_at" db:"created_at"`
}

// CreatePricePeriodRequest is the payload for adding a tariff change.
type CreatePricePeriodRequest struct {
	ValidFrom    string   `json:"valid_from" binding:"required"`
	PricePerUnit *float64 `json:"price_per_unit,omitempty"`
	BaseFeeMonth *float64 `json:"base_fee_month,omitempty"`
	Note         *string  `json:"note,omitempty"`
}

// ============================================================================
// Solar feed-in ("Einspeisung")
// ============================================================================

// SolarBucket is one calendar period of the solar balance: what was fed
// into the grid next to what was bought from it in that same period.
type SolarBucket struct {
	PeriodStart        string   `json:"period_start"`
	PeriodEnd          string   `json:"period_end"`
	Label              string   `json:"label"`
	FeedIn             *float64 `json:"feed_in,omitempty"`          // measured
	FeedInForecast     *float64 `json:"feed_in_forecast,omitempty"` // expected, not yet measured part of the period
	PreviousYearFeedIn *float64 `json:"previous_year_feed_in,omitempty"`
	GridImport         *float64 `json:"grid_import,omitempty"`
	Production         *float64 `json:"production,omitempty"`
	SelfConsumption    *float64 `json:"self_consumption,omitempty"` // production − feed-in
	// Energy that was both exported and bought back within the period —
	// the upper bound of what better timing (or a battery) could have kept.
	ShiftPotential *float64 `json:"shift_potential,omitempty"`
}

// SolarProjection forecasts feed-in from the meter's own history,
// normalised with the typical seasonal yield curve of a PV system so a
// few summer weeks don't get extrapolated to a whole year.
type SolarProjection struct {
	Method               string        `json:"method"` // "measured" (≥ ~1 year of data), "seasonal" or "none"
	AnnualEstimate       *float64      `json:"annual_estimate,omitempty"`
	YearToDate           *float64      `json:"year_to_date,omitempty"`
	YearToDateSince      *string       `json:"year_to_date_since,omitempty"`
	YearToDateRevenue    *float64      `json:"year_to_date_revenue,omitempty"`
	ProjectedYear        *float64      `json:"projected_year,omitempty"` // current calendar year: measured + expected rest
	ProjectedYearRevenue *float64      `json:"projected_year_revenue,omitempty"`
	Next30Days           *float64      `json:"next_30_days,omitempty"`
	PreviousYearTotal    *float64      `json:"previous_year_total,omitempty"` // last calendar year, if fully measured
	BasisDays            int           `json:"basis_days"`
	Coverage             float64       `json:"coverage"` // share of a typical year's yield the basis covers, 0..1
	Confidence           float64       `json:"confidence"`
	MonthlyOutlook       []SolarBucket `json:"monthly_outlook,omitempty"` // Jan–Dec of the current year
}

// SolarAnalysis is the solar tab of a meter: feed-in statistics for a
// range, the import/export balance per period, and the projection.
// Consumption figures appear here only as a comparison — they're never
// netted against the feed-in.
type SolarAnalysis struct {
	StartDate           string          `json:"start_date"`
	EndDate             string          `json:"end_date"`
	FeedInTotal         *float64        `json:"feed_in_total,omitempty"`
	FeedInDailyAverage  *float64        `json:"feed_in_daily_average,omitempty"`
	FeedInRevenue       *float64        `json:"feed_in_revenue,omitempty"`
	PreviousYearFeedIn  *float64        `json:"previous_year_feed_in,omitempty"` // same range one year earlier
	GridImportTotal     *float64        `json:"grid_import_total,omitempty"`
	ProductionTotal     *float64        `json:"production_total,omitempty"`
	SelfConsumption     *float64        `json:"self_consumption,omitempty"`
	SelfConsumptionRate *float64        `json:"self_consumption_rate,omitempty"` // 0..1
	AutarkyRate         *float64        `json:"autarky_rate,omitempty"`          // 0..1
	ShiftPotential      *float64        `json:"shift_potential,omitempty"`
	ShiftPotentialValue *float64        `json:"shift_potential_value,omitempty"` // € if self-used instead of exported+bought
	FeedInTariff        *float64        `json:"feed_in_tariff,omitempty"`
	ImportPrice         *float64        `json:"import_price,omitempty"` // current grid price per kWh
	ReadingCount        int             `json:"reading_count"`
	Buckets             []SolarBucket   `json:"buckets"`
	Trailing12          []SolarBucket   `json:"trailing_12"` // last 12 calendar months, independent of the range
	Projection          SolarProjection `json:"projection"`
}

// MeterOverview bundles a meter with its prediction, a 12-month usage
// trend and (for solar meters) the feed-in projection — everything the
// overview cards need in one request.
type MeterOverview struct {
	Meter      ConsumptionMeter       `json:"meter"`
	Prediction *ConsumptionPrediction `json:"prediction,omitempty"`
	Trend      []ConsumptionBucket    `json:"trend"`
	Solar      *SolarProjection       `json:"solar,omitempty"`
}

// LocationSummary aggregates all meters of a location, grouped by meter
// type, for a combined "whole house" statistic.
type LocationSummary struct {
	Location   ConsumptionLocation                 `json:"location"`
	ByType     map[MeterType]ConsumptionStats      `json:"by_type"`
	Prediction map[MeterType]ConsumptionPrediction `json:"prediction,omitempty"`
}

// ConsumptionDashboard is a compact summary for the dashboard widget
type ConsumptionDashboard struct {
	MeterCount           int      `json:"meter_count"`
	LocationCount        int      `json:"location_count"`
	LatestReadingAt      *string  `json:"latest_reading_at,omitempty"`
	DaysSinceLast        *int     `json:"days_since_last,omitempty"`
	MonthlyEstimatedCost *float64 `json:"monthly_estimated_cost,omitempty"`
}
