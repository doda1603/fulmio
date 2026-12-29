package repository

import (
	"database/sql"
	"fmt"
	"math"
	"time"

	"github.com/jmoiron/sqlx"

	"fulmio/backend/internal/models"
)

type ConsensusWeightsRepository struct {
	db *sqlx.DB
}

func NewConsensusWeightsRepository(db *sqlx.DB) *ConsensusWeightsRepository {
	return &ConsensusWeightsRepository{db: db}
}

// CoordKeys converts lat/lon to integer keys (rounded to 2 decimal places * 100).
func CoordKeys(lat, lon float64) (int, int) {
	return int(math.Round(lat * 100)), int(math.Round(lon * 100))
}

func (r *ConsensusWeightsRepository) EnsureSchema() error {
	schema := `
		CREATE TABLE IF NOT EXISTS weather_consensus_weights (
			user_id VARCHAR(64) NOT NULL,
			lat_key INT NOT NULL,
			lon_key INT NOT NULL,
			location_name VARCHAR(255) NOT NULL DEFAULT '',
			weight_auto TINYINT UNSIGNED NOT NULL,
			weight_ecmwf TINYINT UNSIGNED NOT NULL,
			weight_gfs TINYINT UNSIGNED NOT NULL,
			segments TEXT NULL,
			created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
			PRIMARY KEY (user_id, lat_key, lon_key)
		);
	`
	if _, err := r.db.Exec(schema); err != nil {
		return fmt.Errorf("failed to ensure weather_consensus_weights schema: %w", err)
	}

	if _, err := r.db.Exec(`ALTER TABLE weather_consensus_weights ADD COLUMN IF NOT EXISTS segments TEXT NULL`); err != nil {
		var cnt int
		q := `SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_NAME = 'weather_consensus_weights' AND COLUMN_NAME = 'segments'`
		if err2 := r.db.Get(&cnt, q); err2 == nil && cnt == 0 {
			if _, err3 := r.db.Exec(`ALTER TABLE weather_consensus_weights ADD COLUMN segments TEXT NULL`); err3 != nil {
				return fmt.Errorf("failed to add segments column: %w", err3)
			}
		}
	}
	return nil
}

func (r *ConsensusWeightsRepository) Get(userID string, latKey, lonKey int) (*models.ConsensusWeightsRow, error) {
	query := `
		SELECT user_id, lat_key, lon_key, location_name,
		       weight_auto, weight_ecmwf, weight_gfs, segments, created_at, updated_at
		FROM weather_consensus_weights
		WHERE user_id = ? AND lat_key = ? AND lon_key = ?
		LIMIT 1
	`
	var row models.ConsensusWeightsRow
	if err := r.db.Get(&row, query, userID, latKey, lonKey); err != nil {
		if err == sql.ErrNoRows {
			return nil, nil
		}
		return nil, fmt.Errorf("failed to get consensus weights: %w", err)
	}
	return &row, nil
}

func (r *ConsensusWeightsRepository) Upsert(userID string, latKey, lonKey int, locationName string, auto, ecmwf, gfs int, segmentsJSON string) error {
	query := `
		INSERT INTO weather_consensus_weights
			(user_id, lat_key, lon_key, location_name, weight_auto, weight_ecmwf, weight_gfs, segments, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON DUPLICATE KEY UPDATE
			location_name = VALUES(location_name),
			weight_auto = VALUES(weight_auto),
			weight_ecmwf = VALUES(weight_ecmwf),
			weight_gfs = VALUES(weight_gfs),
			segments = VALUES(segments),
			updated_at = VALUES(updated_at)
	`
	if _, err := r.db.Exec(query, userID, latKey, lonKey, locationName, auto, ecmwf, gfs, segmentsJSON, time.Now()); err != nil {
		return fmt.Errorf("failed to upsert consensus weights: %w", err)
	}
	return nil
}

func (r *ConsensusWeightsRepository) Delete(userID string, latKey, lonKey int) error {
	query := `
		DELETE FROM weather_consensus_weights
		WHERE user_id = ? AND lat_key = ? AND lon_key = ?
	`
	if _, err := r.db.Exec(query, userID, latKey, lonKey); err != nil {
		return fmt.Errorf("failed to delete consensus weights: %w", err)
	}
	return nil
}
