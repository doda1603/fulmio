package repository

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"log"
	"net"
	"sync"
	"time"

	"github.com/jmoiron/sqlx"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/safe"
)

const (
	// AnalyticsKeepDays is how long visits and the use of modules are kept. The
	// privacy page names the same number.
	AnalyticsKeepDays = 90
	analyticsSweep    = 12 * time.Hour
	// Visitors of a day remembered in memory, beyond that the database finds the doubles
	analyticsSeenMax = 20000
)

// AnalyticsRepository counts visitors and the use of modules. It never stores an
// address, and nothing of it goes to anybody else.
type AnalyticsRepository struct {
	db *sqlx.DB

	mu   sync.Mutex
	day  string
	salt []byte
	seen map[string]bool // who has been counted today
}

func NewAnalyticsRepository(db *sqlx.DB) *AnalyticsRepository {
	return &AnalyticsRepository{db: db, seen: map[string]bool{}}
}

func analyticsDay(at time.Time) string { return at.Format(time.DateOnly) }

// EnsureSchema creates the analytics tables if they don't exist
func (r *AnalyticsRepository) EnsureSchema() error {
	for _, ddl := range []string{`
	CREATE TABLE IF NOT EXISTS visitor_logs (
		id BIGINT AUTO_INCREMENT PRIMARY KEY,
		ip_hash VARCHAR(64) NOT NULL,
		country_code VARCHAR(10) NOT NULL DEFAULT '',
		country_name VARCHAR(100) NOT NULL DEFAULT '',
		visited_at DATE NOT NULL,
		created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
		UNIQUE KEY uq_ip_date (ip_hash, visited_at),
		INDEX idx_visited_at (visited_at)
	) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
		`ALTER TABLE visitor_logs ADD COLUMN IF NOT EXISTS salted BOOLEAN NOT NULL DEFAULT FALSE`, `
	CREATE TABLE IF NOT EXISTS visitor_salts (
		day DATE PRIMARY KEY,
		salt CHAR(64) NOT NULL
	) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
	} {
		if _, err := r.db.Exec(ddl); err != nil {
			return err
		}
	}
	if err := r.forgetOldHashes(); err != nil {
		return err
	}

	moduleSchema := `
	CREATE TABLE IF NOT EXISTS module_usage_logs (
		id BIGINT AUTO_INCREMENT PRIMARY KEY,
		user_id VARCHAR(36) NOT NULL,
		module VARCHAR(50) NOT NULL,
		usage_date DATE NOT NULL,
		call_count INT NOT NULL DEFAULT 1,
		UNIQUE KEY uq_user_module_date (user_id, module, usage_date),
		INDEX idx_usage_date (usage_date),
		INDEX idx_user_id (user_id)
	) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`
	if _, err := r.db.Exec(moduleSchema); err != nil {
		return err
	}
	// fix collation for existing tables to match users table
	_, _ = r.db.Exec(`ALTER TABLE module_usage_logs CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
	return nil
}

// forgetOldHashes makes the hashes from before the salts worthless. There are
// only four billion addresses of the old kind, whoever tries all of them finds
// the one behind a plain hash. The value mixed in here is known to nobody.
func (r *AnalyticsRepository) forgetOldHashes() error {
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return err
	}
	_, err := r.db.Exec(`UPDATE visitor_logs SET ip_hash = SHA2(CONCAT(?, visited_at, ip_hash), 256), country_name = '', salted = TRUE WHERE salted = FALSE`, hex.EncodeToString(secret))
	return err
}

// saltOf returns the random value of a day, the same after a restart. Those of
// other days go: from then on nobody can tell whose visit a row was, or whether
// two days had the same visitor.
func (r *AnalyticsRepository) saltOf(day string) ([]byte, error) {
	fresh := make([]byte, 32)
	if _, err := rand.Read(fresh); err != nil {
		return nil, err
	}
	if _, err := r.db.Exec(`INSERT IGNORE INTO visitor_salts (day, salt) VALUES (?, ?)`, day, hex.EncodeToString(fresh)); err != nil {
		return nil, err
	}
	var salt string
	if err := r.db.Get(&salt, `SELECT salt FROM visitor_salts WHERE day = ?`, day); err != nil {
		return nil, err
	}
	if _, err := r.db.Exec(`DELETE FROM visitor_salts WHERE day <> ?`, day); err != nil {
		return nil, err
	}
	return []byte(salt), nil
}

// visitor names somebody for one day, without saying who it is. first is false
// if they have been counted already.
func (r *AnalyticsRepository) visitor(ip, day string) (name string, first bool, err error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if day < r.day {
		return "", false, nil // from just before midnight, its salt is gone
	}
	if r.day != day {
		salt, err := r.saltOf(day)
		if err != nil {
			return "", false, err
		}
		r.day, r.salt, r.seen = day, salt, map[string]bool{}
	}
	mac := hmac.New(sha256.New, r.salt)
	mac.Write([]byte(ip))
	name = hex.EncodeToString(mac.Sum(nil))
	if r.seen[name] {
		return name, false, nil
	}
	if len(r.seen) >= analyticsSeenMax {
		r.seen = map[string]bool{}
	}
	// A page start sends many requests at once
	r.seen[name] = true
	return name, true, nil
}

// TrackVisit counts a visitor once a day. country is what Cloudflare says, see
// VisitorCountry. It is safe to call from a goroutine.
func (r *AnalyticsRepository) TrackVisit(ip, country string) {
	if net.ParseIP(ip) == nil {
		return
	}
	day := analyticsDay(time.Now())
	name, first, err := r.visitor(ip, day)
	if err == nil && first {
		if _, err = r.db.Exec(`INSERT IGNORE INTO visitor_logs (ip_hash, country_code, visited_at, salted) VALUES (?, ?, ?, TRUE)`, name, VisitorCountry(country), day); err != nil {
			r.mu.Lock()
			delete(r.seen, name) // the next request tries again
			r.mu.Unlock()
		}
	}
	if err != nil {
		log.Printf("[analytics] visit: %v", err)
	}
}

// VisitorCountry reads the header CF-IPCountry. Without it, or for a network
// that hides where it is (T1 is Tor), the country stays unknown.
func VisitorCountry(header string) string {
	if len(header) != 2 || header[0] < 'A' || header[0] > 'Z' || header[1] < 'A' || header[1] > 'Z' {
		return "XX"
	}
	return header
}

// GetVisitorStats returns the visitors of a period by country. Over several days
// somebody counts once for each of them: that it was the same one is not known.
func (r *AnalyticsRepository) GetVisitorStats(period string) (*models.VisitorStats, error) {
	now := time.Now()
	from, to := now, now
	switch period {
	case "yesterday":
		from = now.AddDate(0, 0, -1)
		to = from
	case "7days":
		from = now.AddDate(0, 0, -6)
	default:
		period = "today"
	}
	stats := &models.VisitorStats{Period: period, Countries: []models.CountryVisitors{}}
	if err := r.db.Select(&stats.Countries, `SELECT IF(country_code = '', 'XX', country_code) AS country_code, COUNT(*) AS count FROM visitor_logs
		WHERE visited_at BETWEEN ? AND ? GROUP BY 1 ORDER BY count DESC, 1`, analyticsDay(from), analyticsDay(to)); err != nil {
		return nil, fmt.Errorf("visitor stats: %w", err)
	}
	for _, country := range stats.Countries {
		stats.Total += country.Count
	}
	return stats, nil
}

// TrackModuleUsage increments the call counter for a user+module+today.
// Safe to call from a goroutine.
func (r *AnalyticsRepository) TrackModuleUsage(userID, module string) {
	if userID == "" || module == "" {
		return
	}
	today := time.Now().Format("2006-01-02")
	_, err := r.db.Exec(
		`INSERT INTO module_usage_logs (user_id, module, usage_date, call_count)
		 VALUES (?, ?, ?, 1)
		 ON DUPLICATE KEY UPDATE call_count = call_count + 1`,
		userID, module, today,
	)
	if err != nil {
		log.Printf("[analytics] module usage insert error: %v", err)
	}
}

// GetModuleUsageStats returns module usage totals + per-user breakdown
func (r *AnalyticsRepository) GetModuleUsageStats(period string) (*models.ModuleUsageStats, error) {
	var dateCondition string
	switch period {
	case "yesterday":
		dateCondition = "m.usage_date = CURDATE() - INTERVAL 1 DAY"
	case "7days":
		dateCondition = "m.usage_date >= CURDATE() - INTERVAL 6 DAY"
	case "30days":
		dateCondition = "m.usage_date >= CURDATE() - INTERVAL 29 DAY"
	default:
		period = "today"
		dateCondition = "m.usage_date = CURDATE()"
	}

	// module totals
	var totals []models.ModuleTotalRow
	err := r.db.Select(&totals, fmt.Sprintf(
		`SELECT m.module, CAST(SUM(m.call_count) AS SIGNED) AS calls
		 FROM module_usage_logs m
		 WHERE %s
		 GROUP BY m.module
		 ORDER BY calls DESC`, dateCondition,
	))
	if err != nil {
		return nil, fmt.Errorf("module totals: %w", err)
	}

	// per user breakdown
	var perUser []models.ModuleUsageRow
	err = r.db.Select(&perUser, fmt.Sprintf(
		`SELECT m.user_id, u.username, m.module, CAST(SUM(m.call_count) AS SIGNED) AS calls
		 FROM module_usage_logs m
		 JOIN users u ON u.id = m.user_id
		 WHERE %s
		 GROUP BY m.user_id, u.username, m.module
		 ORDER BY u.username, calls DESC`, dateCondition,
	))
	if err != nil {
		return nil, fmt.Errorf("per user usage: %w", err)
	}

	return &models.ModuleUsageStats{
		Period:  period,
		Totals:  totals,
		PerUser: perUser,
	}, nil
}

// Cleanup removes what is older than AnalyticsKeepDays.
func (r *AnalyticsRepository) Cleanup(now time.Time) error {
	before := analyticsDay(now.AddDate(0, 0, -AnalyticsKeepDays))
	for _, query := range []string{`DELETE FROM visitor_logs WHERE visited_at < ?`, `DELETE FROM module_usage_logs WHERE usage_date < ?`} {
		if _, err := r.db.Exec(query, before); err != nil {
			return fmt.Errorf("analytics cleanup: %w", err)
		}
	}
	// On a day without a single visitor nobody else would do it
	if _, err := r.db.Exec(`DELETE FROM visitor_salts WHERE day < ?`, analyticsDay(now)); err != nil {
		return fmt.Errorf("analytics cleanup: %w", err)
	}
	return nil
}

// StartCleanup runs Cleanup twice a day.
func (r *AnalyticsRepository) StartCleanup(ctx context.Context) {
	safe.Go("analytics cleanup", func() {
		ticker := time.NewTicker(analyticsSweep)
		defer ticker.Stop()
		for {
			safe.Func("analytics cleanup", func() {
				if err := r.Cleanup(time.Now()); err != nil {
					log.Printf("[analytics] %v", err)
				}
			})
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
			}
		}
	})
}
