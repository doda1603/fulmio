package services

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"fulmio/backend/internal/models"
)

const (
	coinLoreTickersURL = "https://api.coinlore.net/api/tickers/"
	coinLoreTickerURL  = "https://api.coinlore.net/api/ticker/"
)

// CoursesService fetches cryptocurrency courses from the CoinLore API
// and provides a simple in-memory cache to reduce external requests.
type CoursesService struct {
	client      *http.Client
	cacheMu     sync.Mutex
	cache       []models.CoinCourse
	cacheExpiry time.Time
}

func NewCoursesService() *CoursesService {
	return &CoursesService{
		client: &http.Client{Timeout: 10 * time.Second},
	}
}

var fallbackCourses = []models.CoinCourse{
	{
		ID:               "90",
		Symbol:           "BTC",
		Name:             "Bitcoin",
		Rank:             1,
		PriceUSD:         60000,
		PercentChange1H:  -0.5,
		PercentChange24H: 1.2,
		PercentChange7D:  4.8,
		MarketCapUSD:     1_180_000_000_000,
		Volume24HUSD:     38_000_000_000,
		Supply:           19_500_000,
	},
	{
		ID:               "80",
		Symbol:           "ETH",
		Name:             "Ethereum",
		Rank:             2,
		PriceUSD:         3200,
		PercentChange1H:  0.3,
		PercentChange24H: 2.1,
		PercentChange7D:  6.5,
		MarketCapUSD:     380_000_000_000,
		Volume24HUSD:     18_000_000_000,
		Supply:           120_000_000,
	},
	{
		ID:               "1",
		Symbol:           "USDT",
		Name:             "Tether",
		Rank:             3,
		PriceUSD:         1,
		PercentChange1H:  0.0,
		PercentChange24H: 0.0,
		PercentChange7D:  0.0,
		MarketCapUSD:     112_000_000_000,
		Volume24HUSD:     45_000_000_000,
		Supply:           112_000_000_000,
	},
	{
		ID:               "2",
		Symbol:           "BNB",
		Name:             "BNB",
		Rank:             4,
		PriceUSD:         410,
		PercentChange1H:  -0.1,
		PercentChange24H: 0.6,
		PercentChange7D:  3.2,
		MarketCapUSD:     63_000_000_000,
		Volume24HUSD:     1_200_000_000,
		Supply:           153_000_000,
	},
	{
		ID:               "8",
		Symbol:           "XRP",
		Name:             "XRP",
		Rank:             5,
		PriceUSD:         0.62,
		PercentChange1H:  0.4,
		PercentChange24H: 1.8,
		PercentChange7D:  5.1,
		MarketCapUSD:     34_000_000_000,
		Volume24HUSD:     3_200_000_000,
		Supply:           54_000_000_000,
	},
}

type coinLoreTickerResponse struct {
	Data []coinLoreTicker `json:"data"`
}

type coinLoreTicker struct {
	ID              string       `json:"id"`
	Symbol          string       `json:"symbol"`
	Name            string       `json:"name"`
	Rank            stringNumber `json:"rank"`
	PriceUSD        stringNumber `json:"price_usd"`
	PercentChange1H stringNumber `json:"percent_change_1h"`
	PercentChange24 stringNumber `json:"percent_change_24h"`
	PercentChange7D stringNumber `json:"percent_change_7d"`
	MarketCapUSD    stringNumber `json:"market_cap_usd"`
	Volume24USD     stringNumber `json:"volume24"`
	CSupply         stringNumber `json:"csupply"`
}

type coinLoreSingleResponse []coinLoreTicker

type stringNumber string

func (n *stringNumber) UnmarshalJSON(data []byte) error {
	if len(data) == 0 {
		*n = ""
		return nil
	}
	if data[0] == '"' {
		var s string
		if err := json.Unmarshal(data, &s); err != nil {
			return err
		}
		*n = stringNumber(strings.TrimSpace(s))
		return nil
	}
	var num json.Number
	if err := json.Unmarshal(data, &num); err != nil {
		return err
	}
	*n = stringNumber(num.String())
	return nil
}

func (s *CoursesService) fetchTickers(limit int) ([]models.CoinCourse, error) {
	if limit <= 0 {
		limit = 100
	}
	if limit > 100 {
		limit = 100
	}
	req, err := http.NewRequestWithContext(context.Background(), http.MethodGet, fmt.Sprintf("%s?start=0&limit=%d", coinLoreTickersURL, limit), nil)
	if err != nil {
		return nil, err
	}

	resp, err := s.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("coinlore tickers returned status %d", resp.StatusCode)
	}

	var payload coinLoreTickerResponse
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return nil, err
	}

	courses := make([]models.CoinCourse, 0, len(payload.Data))
	for _, t := range payload.Data {
		courses = append(courses, convertCoinLoreTicker(t))
	}

	return courses, nil
}

func (s *CoursesService) fetchTickerByID(id string) (*models.CoinCourse, error) {
	if id == "" {
		return nil, errors.New("empty coin id")
	}
	req, err := http.NewRequestWithContext(context.Background(), http.MethodGet, fmt.Sprintf("%s?id=%s", coinLoreTickerURL, id), nil)
	if err != nil {
		return nil, err
	}

	resp, err := s.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("coinlore ticker returned status %d", resp.StatusCode)
	}

	var payload coinLoreSingleResponse
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return nil, err
	}

	if len(payload) == 0 {
		return nil, nil
	}
	course := convertCoinLoreTicker(payload[0])
	return &course, nil
}

// ListCourses returns a cached list of courses. Cache duration is 2 minutes.
func (s *CoursesService) ListCourses(limit int) ([]models.CoinCourse, error) {
	s.cacheMu.Lock()
	defer s.cacheMu.Unlock()

	if time.Now().Before(s.cacheExpiry) && len(s.cache) > 0 {
		if limit <= 0 || limit >= len(s.cache) {
			return append([]models.CoinCourse(nil), s.cache...), nil
		}
		return append([]models.CoinCourse(nil), s.cache[:limit]...), nil
	}

	courses, err := s.fetchTickers(limit)
	if err != nil {
		log.Printf("courses: fallback to cached/embedded data: %v", err)
		if len(s.cache) > 0 {
			if limit <= 0 || limit >= len(s.cache) {
				return append([]models.CoinCourse(nil), s.cache...), nil
			}
			return append([]models.CoinCourse(nil), s.cache[:limit]...), nil
		}
		fallback := fallbackCourses
		if limit > 0 && limit < len(fallback) {
			fallback = fallback[:limit]
		}
		s.cache = append([]models.CoinCourse(nil), fallbackCourses...)
		s.cacheExpiry = time.Now().Add(2 * time.Minute)
		return append([]models.CoinCourse(nil), fallback...), nil
	}

	s.cache = courses
	s.cacheExpiry = time.Now().Add(2 * time.Minute)

	if limit > 0 && limit < len(courses) {
		courses = courses[:limit]
	}

	return courses, nil
}

// GetCourseByID returns a single course, using cache when possible.
func (s *CoursesService) GetCourseByID(id string) (*models.CoinCourse, error) {
	if id == "" {
		return nil, errors.New("coin id is required")
	}

	s.cacheMu.Lock()
	if time.Now().Before(s.cacheExpiry) {
		for _, course := range s.cache {
			if course.ID == id {
				cpy := course
				s.cacheMu.Unlock()
				return &cpy, nil
			}
		}
	}
	s.cacheMu.Unlock()

	// fetch fresh list to refresh cache
	courses, err := s.ListCourses(0)
	if err == nil {
		for _, course := range courses {
			if course.ID == id {
				cpy := course
				return &cpy, nil
			}
		}
	}

	// fallback to single ticker fetch
	return s.fetchTickerByID(id)
}

func convertCoinLoreTicker(t coinLoreTicker) models.CoinCourse {
	rank, _ := strconv.Atoi(stringsSafe(string(t.Rank)))
	price, _ := strconv.ParseFloat(stringsSafe(string(t.PriceUSD)), 64)
	change1h, _ := strconv.ParseFloat(stringsSafe(string(t.PercentChange1H)), 64)
	change24h, _ := strconv.ParseFloat(stringsSafe(string(t.PercentChange24)), 64)
	change7d, _ := strconv.ParseFloat(stringsSafe(string(t.PercentChange7D)), 64)
	marketCap, _ := strconv.ParseFloat(stringsSafe(string(t.MarketCapUSD)), 64)
	volume24, _ := strconv.ParseFloat(stringsSafe(string(t.Volume24USD)), 64)
	supply, _ := strconv.ParseFloat(stringsSafe(string(t.CSupply)), 64)

	return models.CoinCourse{
		ID:               t.ID,
		Symbol:           t.Symbol,
		Name:             t.Name,
		Rank:             rank,
		PriceUSD:         price,
		PercentChange1H:  change1h,
		PercentChange24H: change24h,
		PercentChange7D:  change7d,
		MarketCapUSD:     marketCap,
		Volume24HUSD:     volume24,
		Supply:           supply,
	}
}

func stringsSafe(s string) string {
	return strings.TrimSpace(s)
}
