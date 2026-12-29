package repository

import (
	"fmt"
	"time"

	"github.com/jmoiron/sqlx"

	"fulmio/backend/internal/models"
)

// AIConsentRepository keeps who has agreed that something of theirs goes to an
// AI of another company. No row means no.
type AIConsentRepository struct{ db *sqlx.DB }

func NewAIConsentRepository(db *sqlx.DB) *AIConsentRepository { return &AIConsentRepository{db: db} }

func (r *AIConsentRepository) EnsureSchema() error { return ensureAIConsentSchema(r.db) }

// Crew needs the table as well, whoever starts first makes it.
func ensureAIConsentSchema(db *sqlx.DB) error {
	if _, err := db.Exec(`
		CREATE TABLE IF NOT EXISTS ai_consents (
			user_id CHAR(36) NOT NULL,
			service VARCHAR(16) NOT NULL,
			version INT NOT NULL,
			given_at DATETIME(3) NOT NULL,
			PRIMARY KEY (user_id, service)
		)` + crewOptions); err != nil {
		return fmt.Errorf("failed to ensure ai_consents: %w", err)
	}
	return nil
}

// Of lists what somebody has agreed to. Those to an older text do not count any more.
func (r *AIConsentRepository) Of(userID string) ([]models.AIConsent, error) {
	all, valid := []models.AIConsent{}, []models.AIConsent{}
	if err := r.db.Select(&all, `SELECT service, version, given_at FROM ai_consents WHERE user_id = ? ORDER BY service`, userID); err != nil {
		return nil, fmt.Errorf("ai consents: %w", err)
	}
	for _, consent := range all {
		if wanted := models.AIConsentVersion(consent.Service); wanted > 0 && consent.Version >= wanted {
			valid = append(valid, consent)
		}
	}
	return valid, nil
}

// Give stores a yes to the text with this version.
func (r *AIConsentRepository) Give(userID, service string, version int) error {
	if _, err := r.db.Exec(`INSERT INTO ai_consents (user_id, service, version, given_at) VALUES (?, ?, ?, ?)
		ON DUPLICATE KEY UPDATE version = VALUES(version), given_at = VALUES(given_at)`, userID, service, version, time.Now()); err != nil {
		return fmt.Errorf("give ai consent: %w", err)
	}
	return nil
}

func (r *AIConsentRepository) Withdraw(userID, service string) error {
	if _, err := r.db.Exec(`DELETE FROM ai_consents WHERE user_id = ? AND service = ?`, userID, service); err != nil {
		return fmt.Errorf("withdraw ai consent: %w", err)
	}
	return nil
}

func aiAgreed(db *sqlx.DB, service string, userIDs []string) (map[string]bool, error) {
	agreed := map[string]bool{}
	if len(userIDs) == 0 {
		return agreed, nil
	}
	query, args, err := sqlx.In(`SELECT user_id FROM ai_consents WHERE service = ? AND version >= ? AND user_id IN (?)`, service, models.AIConsentVersion(service), userIDs)
	ids := []string{}
	if err == nil {
		err = db.Select(&ids, query, args...)
	}
	if err != nil {
		return nil, fmt.Errorf("ai agreed: %w", err)
	}
	for _, id := range ids {
		agreed[id] = true
	}
	return agreed, nil
}

// AgreedToAgents says who of some people lets agents read what they write.
func (r *CrewRepository) AgreedToAgents(userIDs []string) (map[string]bool, error) {
	return aiAgreed(r.db, models.AIServiceCrew, userIDs)
}
