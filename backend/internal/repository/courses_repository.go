package repository

import (
	"database/sql"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jmoiron/sqlx"

	"fulmio/backend/internal/models"
)

type CoursesRepository struct {
	db *sqlx.DB
}

func NewCoursesRepository(db *sqlx.DB) *CoursesRepository {
	return &CoursesRepository{db: db}
}

func (r *CoursesRepository) EnsureSchema() error {
	createTable := `CREATE TABLE IF NOT EXISTS user_courses (
        id CHAR(36) PRIMARY KEY,
        user_id CHAR(36) NOT NULL,
        coin_id VARCHAR(32) NOT NULL,
        coin_symbol VARCHAR(32) NOT NULL,
        coin_name VARCHAR(128) NOT NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uq_user_course (user_id, coin_id)
    )`
	if _, err := r.db.Exec(createTable); err != nil {
		return fmt.Errorf("failed to ensure user_courses schema: %w", err)
	}

	if _, err := r.db.Exec(`CREATE INDEX IF NOT EXISTS idx_user_courses_user_id ON user_courses (user_id)`); err != nil {
		lower := strings.ToLower(err.Error())
		if !strings.Contains(lower, "exists") && !strings.Contains(lower, "duplicate") {
			return fmt.Errorf("failed to create user_courses user_id index: %w", err)
		}
	}

	if _, err := r.db.Exec(`CREATE INDEX IF NOT EXISTS idx_user_courses_coin_id ON user_courses (coin_id)`); err != nil {
		lower := strings.ToLower(err.Error())
		if !strings.Contains(lower, "exists") && !strings.Contains(lower, "duplicate") {
			return fmt.Errorf("failed to create user_courses coin_id index: %w", err)
		}
	}

	return nil
}

func (r *CoursesRepository) ListSelections(userID string) ([]models.UserCourseSelection, error) {
	var selections []models.UserCourseSelection
	query := `SELECT id, user_id, coin_id, coin_symbol, coin_name, created_at FROM user_courses WHERE user_id = ? ORDER BY created_at ASC`
	if err := r.db.Select(&selections, query, userID); err != nil {
		return nil, fmt.Errorf("failed to list user courses: %w", err)
	}
	return selections, nil
}

func (r *CoursesRepository) GetSelection(userID, coinID string) (*models.UserCourseSelection, error) {
	var selection models.UserCourseSelection
	query := `SELECT id, user_id, coin_id, coin_symbol, coin_name, created_at FROM user_courses WHERE user_id = ? AND coin_id = ?`
	if err := r.db.Get(&selection, query, userID, coinID); err != nil {
		if err == sql.ErrNoRows {
			return nil, nil
		}
		return nil, fmt.Errorf("failed to get user course selection: %w", err)
	}
	return &selection, nil
}

func (r *CoursesRepository) CreateSelection(userID string, coin *models.CoinCourse) (*models.UserCourseSelection, error) {
	existing, err := r.GetSelection(userID, coin.ID)
	if err != nil {
		return nil, err
	}
	if existing != nil {
		return existing, nil
	}

	selection := &models.UserCourseSelection{
		ID:         uuid.New().String(),
		UserID:     userID,
		CoinID:     coin.ID,
		CoinSymbol: coin.Symbol,
		CoinName:   coin.Name,
		CreatedAt:  time.Now(),
	}

	insert := `INSERT INTO user_courses (id, user_id, coin_id, coin_symbol, coin_name, created_at)
        VALUES (:id, :user_id, :coin_id, :coin_symbol, :coin_name, :created_at)`
	if _, err := r.db.NamedExec(insert, selection); err != nil {
		return nil, fmt.Errorf("failed to create user course selection: %w", err)
	}

	return selection, nil
}

func (r *CoursesRepository) DeleteSelection(userID, coinID string) error {
	res, err := r.db.Exec(`DELETE FROM user_courses WHERE user_id = ? AND coin_id = ?`, userID, coinID)
	if err != nil {
		return fmt.Errorf("failed to delete user course selection: %w", err)
	}
	if rows, err := res.RowsAffected(); err != nil {
		return fmt.Errorf("failed to determine affected rows: %w", err)
	} else if rows == 0 {
		return sql.ErrNoRows
	}
	return nil
}
