package api

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
)

type cacheEntry struct {
	data      []byte
	expiresAt time.Time
}

type ForexHandler struct {
	client *http.Client
	mu     sync.Mutex
	cache  map[string]cacheEntry
	ttl    time.Duration
}

// forexMaxPairs and forexCacheMax bound one request and the cache.
const (
	forexMaxPairs = 20
	forexCacheMax = 256
)

// normalizeForexPairs returns the distinct pairs of six letters, upper case,
// in their order, at most forexMaxPairs.
func normalizeForexPairs(raw string) []string {
	seen := map[string]bool{}
	var out []string
	for _, p := range strings.Split(raw, ",") {
		p = strings.ToUpper(strings.TrimSpace(p))
		if len(p) != 6 || seen[p] || strings.IndexFunc(p, func(r rune) bool { return r < 'A' || r > 'Z' }) >= 0 {
			continue
		}
		seen[p] = true
		out = append(out, p)
		if len(out) == forexMaxPairs {
			break
		}
	}
	return out
}

func NewForexHandler() *ForexHandler {
	return &ForexHandler{
		client: &http.Client{Timeout: 10 * time.Second},
		cache:  make(map[string]cacheEntry),
		ttl:    24 * time.Hour, // Frankfurter API updates only once daily
	}
}

// noRate says that nobody has a rate for the pair. The route knows no account, the app has the
// sentence in other languages and goes by the 404.
func noRate(c *gin.Context) {
	fail(c, http.StatusNotFound, "Für dieses Währungspaar gibt es keinen Kurs.")
}

// GET /api/forex/live?pairs=EURUSD,USDJPY
func (h *ForexHandler) GetLive(c *gin.Context) {
	pairs := c.Query("pairs")
	if pairs == "" {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}

	// The route is public: the cache key is the cleaned list of pairs, not the
	// raw query, otherwise every spelling stayed in memory for a day.
	validPairs := normalizeForexPairs(pairs)
	if len(validPairs) == 0 {
		fail(c, http.StatusBadRequest, "Ungültige Anfrage")
		return
	}
	pairs = strings.Join(validPairs, ",")

	now := time.Now()
	h.mu.Lock()
	if entry, ok := h.cache[pairs]; ok && now.Before(entry.expiresAt) {
		h.mu.Unlock()
		c.Header("X-Forex-From-Cache", "true")
		c.Data(http.StatusOK, "application/json; charset=utf-8", entry.data)
		return
	}
	h.mu.Unlock()

	// Parse requested pairs and group by base (first 3 chars)
	rawPairs := validPairs
	type pair struct{ base, quote string }
	var requested []pair
	byBase := map[string]map[string]struct{}{}
	for _, p := range rawPairs {
		p = strings.TrimSpace(strings.ToUpper(p))
		if len(p) != 6 {
			continue
		}
		base := p[0:3]
		quote := p[3:6]
		requested = append(requested, pair{base: base, quote: quote})
		if _, ok := byBase[base]; !ok {
			byBase[base] = map[string]struct{}{}
		}
		byBase[base][quote] = struct{}{}
	}

	// Query Frankfurter per base: https://api.frankfurter.app/latest?from=BASE&to=Q1,Q2
	type frResp struct {
		Amount float64            `json:"amount"`
		Base   string             `json:"base"`
		Date   string             `json:"date"`
		Rates  map[string]float64 `json:"rates"`
	}

	out := struct {
		Code  int                       `json:"code"`
		Rates map[string]map[string]any `json:"rates"`
	}{Code: 200, Rates: map[string]map[string]any{}}

	for base, qs := range byBase {
		// build to list
		toList := make([]string, 0, len(qs))
		for q := range qs {
			toList = append(toList, q)
		}
		u, _ := url.Parse("https://api.frankfurter.app/latest")
		q := u.Query()
		q.Set("from", base)
		q.Set("to", strings.Join(toList, ","))
		u.RawQuery = q.Encode()

		req, err := http.NewRequestWithContext(c.Request.Context(), http.MethodGet, u.String(), nil)
		if err != nil {
			internalError(c, err, "")
			return
		}
		req.Header.Set("User-Agent", "Fulmio/1.0 (exchange rates)")
		req.Header.Set("Accept", "application/json")

		resp, err := h.client.Do(req)
		if err != nil {
			c.Header("X-Forex-From-Cache", "false")
			upstreamError(c, err, "Die Wechselkurse sind gerade nicht zu bekommen. Bitte später noch einmal.")
			return
		}
		b, err := io.ReadAll(resp.Body)
		resp.Body.Close()
		if err != nil {
			c.Header("X-Forex-From-Cache", "false")
			upstreamError(c, err, "Die Wechselkurse sind gerade nicht zu bekommen. Bitte später noch einmal.")
			return
		}
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			c.Header("X-Forex-From-Cache", "false")
			// What Frankfurter says is English and for programs. It does not know every currency
			if resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusUnprocessableEntity {
				noRate(c)
				return
			}
			upstreamError(c, fmt.Errorf("frankfurter answered %d", resp.StatusCode), "Die Wechselkurse sind gerade nicht zu bekommen. Bitte später noch einmal.")
			return
		}
		var parsed frResp
		if err := json.Unmarshal(b, &parsed); err != nil {
			c.Header("X-Forex-From-Cache", "false")
			upstreamError(c, err, "Die Wechselkurse sind gerade nicht zu bekommen. Bitte später noch einmal.")
			return
		}
		// Use current time as timestamp
		ts := time.Now().Unix()
		for qsym, rate := range parsed.Rates {
			key := base + strings.ToUpper(qsym)
			out.Rates[key] = map[string]any{"rate": rate, "timestamp": ts}
		}
	}

	if len(out.Rates) == 0 {
		c.Header("X-Forex-From-Cache", "false")
		noRate(c)
		return
	}

	// Encode output and cache
	body, err := json.Marshal(out)
	if err != nil {
		c.Header("X-Forex-From-Cache", "false")
		internalError(c, err, "")
		return
	}

	h.mu.Lock()
	if len(h.cache) >= forexCacheMax {
		for k, e := range h.cache {
			if !now.Before(e.expiresAt) {
				delete(h.cache, k)
			}
		}
		if len(h.cache) >= forexCacheMax {
			h.cache = make(map[string]cacheEntry)
		}
	}
	h.cache[pairs] = cacheEntry{data: body, expiresAt: now.Add(h.ttl)}
	h.mu.Unlock()

	c.Header("X-Forex-From-Cache", "false")
	c.Data(http.StatusOK, "application/json; charset=utf-8", body)
}
