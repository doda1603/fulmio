package repository

import (
	"crypto/sha256"
	"encoding/hex"
	"testing"
	"time"

	"fulmio/backend/internal/models"
)

func TestVisitorCountry(t *testing.T) {
	for header, want := range map[string]string{"DE": "DE", "AT": "AT", "": "XX", "XX": "XX", "T1": "XX", "de": "XX", "DEU": "XX", "<script>": "XX"} {
		if got := VisitorCountry(header); got != want {
			t.Errorf("%q: %s, want %s", header, got, want)
		}
	}
}

// Against the database of CREW_DB_ENV, see crewTest. It empties the statistics there.
func TestVisitorStats(t *testing.T) {
	f := crewTest(t, "anna")
	conn := f.repo.db
	exec := func(query string, args ...any) {
		t.Helper()
		_, err := conn.Exec(query, args...)
		f.must(err)
	}
	start := func() *AnalyticsRepository {
		r := NewAnalyticsRepository(conn)
		f.must(r.EnsureSchema())
		return r
	}
	count := func(query string, args ...any) (n int) {
		t.Helper()
		f.must(conn.Get(&n, query, args...))
		return n
	}
	r := start()
	exec(`DELETE FROM visitor_logs`)
	exec(`DELETE FROM visitor_salts`)
	exec(`DELETE FROM module_usage_logs`)
	now := time.Now()
	today, yesterday := analyticsDay(now), analyticsDay(now.AddDate(0, 0, -1))
	const ip = "203.0.113.7"
	plain := sha256.Sum256([]byte(ip))

	// From before: a plain hash, and the country by name
	exec(`INSERT INTO visitor_logs (ip_hash, country_code, country_name, visited_at) VALUES (?, 'DE', 'Germany', ?), (?, 'DE', 'Germany', ?)`,
		hex.EncodeToString(plain[:]), yesterday, hex.EncodeToString(plain[:]), analyticsDay(now.AddDate(0, 0, -100)))
	r = start()
	f.equal("plain hashes", count(`SELECT COUNT(*) FROM visitor_logs WHERE ip_hash = ?`, hex.EncodeToString(plain[:])), 0)
	f.equal("rows are still there", count(`SELECT COUNT(*) FROM visitor_logs`), 2)
	f.equal("two days, two hashes", count(`SELECT COUNT(DISTINCT ip_hash) FROM visitor_logs`), 2)

	// Once a day, also after a restart, and never the address
	for range 3 {
		r.TrackVisit(ip, "DE")
	}
	r.TrackVisit("2001:db8::1", "")
	r.TrackVisit("not an address", "DE")
	r = start()
	r.TrackVisit(ip, "DE")
	f.equal("today", count(`SELECT COUNT(*) FROM visitor_logs WHERE visited_at = ?`, today), 2)
	f.equal("plain or with the address", count(`SELECT COUNT(*) FROM visitor_logs WHERE ip_hash = ? OR ip_hash LIKE ?`, hex.EncodeToString(plain[:]), "%203.0%"), 0)

	stats, err := r.GetVisitorStats("today")
	f.must(err)
	f.equal("by country", *stats, models.VisitorStats{Period: "today", Total: 2, Countries: []models.CountryVisitors{{CountryCode: "DE", Count: 1}, {CountryCode: "XX", Count: 1}}})
	stats, err = r.GetVisitorStats("7days")
	f.must(err)
	f.equal("each day counts", []int{stats.Total, stats.Countries[0].Count}, []int{3, 2})
	stats, err = r.GetVisitorStats("yesterday")
	f.must(err)
	f.equal("yesterday", stats.Total, 1)

	// The next day has another salt, and nobody has the old one any more
	first, _, err := r.visitor(ip, today)
	f.must(err)
	tomorrow := analyticsDay(now.AddDate(0, 0, 1))
	second, fresh, err := r.visitor(ip, tomorrow)
	f.must(err)
	f.equal("another name", []bool{first != second, fresh}, []bool{true, true})
	f.equal("one salt", count(`SELECT COUNT(*) FROM visitor_salts WHERE day = ?`, tomorrow), 1)
	f.equal("no other", count(`SELECT COUNT(*) FROM visitor_salts`), 1)
	_, late, err := r.visitor(ip, today) // a request from just before midnight
	f.must(err)
	f.equal("late", []int{map[bool]int{false: 0, true: 1}[late], count(`SELECT COUNT(*) FROM visitor_salts WHERE day = ?`, tomorrow)}, []int{0, 1})

	// Ninety days
	exec(`INSERT INTO module_usage_logs (user_id, module, usage_date) VALUES (?, 'Wetter', ?), (?, 'Wetter', ?)`,
		f.users["anna"], analyticsDay(now.AddDate(0, 0, -AnalyticsKeepDays-1)), f.users["anna"], analyticsDay(now.AddDate(0, 0, -AnalyticsKeepDays)))
	f.must(r.Cleanup(now))
	f.equal("visits kept", count(`SELECT COUNT(*) FROM visitor_logs`), 3)
	f.equal("use kept", count(`SELECT COUNT(*) FROM module_usage_logs`), 1)
	exec(`DELETE FROM module_usage_logs`)
}
