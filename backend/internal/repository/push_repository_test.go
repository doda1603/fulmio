package repository

import (
	"testing"

	"fulmio/backend/internal/models"
)

// TestPushPreferencesModelCoversSchema guards GetPreferences, which reads
// with SELECT *: a column without a `db` field would fail to scan.
func TestPushPreferencesModelCoversSchema(t *testing.T) {
	mapped := dbTags(models.PushPreferences{})
	for _, column := range schemaColumns(pushPreferencesDDL) {
		if !mapped[column] {
			t.Errorf("column %q has no `db` field on models.PushPreferences", column)
		}
	}
}

// TestPushAlertSentModelCoversSchema does the same for GetAlertsSent.
func TestPushAlertSentModelCoversSchema(t *testing.T) {
	mapped := dbTags(models.PushAlertSent{})
	for _, column := range schemaColumns(pushAlertsSentDDL) {
		if !mapped[column] {
			t.Errorf("column %q has no `db` field on models.PushAlertSent", column)
		}
	}
}

// TestWidgetTokenModelMatchesSchema keeps the model next to its table.
func TestWidgetTokenModelMatchesSchema(t *testing.T) {
	mapped := dbTags(models.WidgetToken{})
	for _, column := range schemaColumns(widgetTokensDDL) {
		if !mapped[column] {
			t.Errorf("column %q has no `db` field on models.WidgetToken", column)
		}
	}
}
