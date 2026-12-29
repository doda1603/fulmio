package repository

import (
	"reflect"
	"strings"
	"testing"

	"fulmio/backend/internal/models"
)

// schemaColumns extracts the column names from a CREATE TABLE statement,
// skipping index/key/constraint clauses.
func schemaColumns(ddl string) []string {
	var columns []string
	for _, line := range strings.Split(ddl, "\n") {
		line = strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(line), ","))
		if line == "" || strings.HasPrefix(strings.ToUpper(line), "CREATE") || strings.HasPrefix(line, ")") {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		switch strings.ToUpper(fields[0]) {
		case "INDEX", "KEY", "UNIQUE", "PRIMARY", "FOREIGN", "CONSTRAINT", "FULLTEXT", "SPATIAL":
			continue
		}
		columns = append(columns, fields[0])
	}
	return columns
}

// dbTags collects the `db` struct tags of a model, ignoring virtual fields.
func dbTags(model any) map[string]bool {
	tags := make(map[string]bool)
	t := reflect.TypeOf(model)
	for i := 0; i < t.NumField(); i++ {
		tag := t.Field(i).Tag.Get("db")
		if tag == "" || tag == "-" {
			continue
		}
		tags[tag] = true
	}
	return tags
}

// TestConsumptionMeterModelCoversSchema guards the invariant that broke the
// Verbrauchstracker once already: the meter queries select cm.*, and sqlx
// fails the whole scan when a returned column has no destination field. Any
// column added to the schema (in the DDL or as a migration) without a
// matching field on models.ConsumptionMeter breaks every meter and location
// request at runtime, so catch it here instead.
func TestConsumptionMeterModelCoversSchema(t *testing.T) {
	mapped := dbTags(models.ConsumptionMeter{})

	columns := tableColumns(t, "consumption_meters", consumptionMetersDDL)
	for _, column := range columns {
		if !mapped[column] {
			t.Errorf("column %q has no `db` field on models.ConsumptionMeter — SELECT cm.* will fail to scan", column)
		}
	}
}

// TestConsumptionReadingModelCoversSchema does the same for the readings
// table, which GetReadings reads with SELECT *.
func TestConsumptionReadingModelCoversSchema(t *testing.T) {
	mapped := dbTags(models.ConsumptionReading{})
	for _, column := range tableColumns(t, "consumption_readings", consumptionReadingsDDL) {
		if !mapped[column] {
			t.Errorf("column %q has no `db` field on models.ConsumptionReading — SELECT * will fail to scan", column)
		}
	}
}

// tableColumns is the DDL's columns plus every migration for that table.
func tableColumns(t *testing.T, table, ddl string) []string {
	columns := schemaColumns(ddl)
	if len(columns) == 0 {
		t.Fatalf("parsed no columns out of the %s DDL", table)
	}
	for _, m := range consumptionColumnMigrations {
		if m.table == table {
			columns = append(columns, m.column)
		}
	}
	return columns
}

// TestMeterPricePeriodModelCoversSchema does the same for the tariff-history
// table, which GetPricePeriods reads with SELECT *.
func TestMeterPricePeriodModelCoversSchema(t *testing.T) {
	mapped := dbTags(models.MeterPricePeriod{})

	for _, column := range []string{"id", "meter_id", "user_id", "valid_from", "price_per_unit", "base_fee_month", "note", "created_at"} {
		if !mapped[column] {
			t.Errorf("column %q has no `db` field on models.MeterPricePeriod — SELECT * will fail to scan", column)
		}
	}
}
