package models

import "time"

// CoinCourse represents cryptocurrency data returned from CoinLore API
// and normalized for frontend usage.
type CoinCourse struct {
	ID               string  `json:"id"`
	Symbol           string  `json:"symbol"`
	Name             string  `json:"name"`
	Rank             int     `json:"rank"`
	PriceUSD         float64 `json:"price_usd"`
	PercentChange1H  float64 `json:"percent_change_1h"`
	PercentChange24H float64 `json:"percent_change_24h"`
	PercentChange7D  float64 `json:"percent_change_7d"`
	MarketCapUSD     float64 `json:"market_cap_usd"`
	Volume24HUSD     float64 `json:"volume24_usd"`
	Supply           float64 `json:"supply"`
}

// UserCourseSelection represents a cryptocurrency selected by a user.
type UserCourseSelection struct {
	ID         string    `json:"id" db:"id"`
	UserID     string    `json:"user_id" db:"user_id"`
	CoinID     string    `json:"coin_id" db:"coin_id"`
	CoinSymbol string    `json:"coin_symbol" db:"coin_symbol"`
	CoinName   string    `json:"coin_name" db:"coin_name"`
	CreatedAt  time.Time `json:"created_at" db:"created_at"`
}

// AddCourseRequest represents the payload to add a course for a user.
type AddCourseRequest struct {
	CoinID string `json:"coin_id" binding:"required"`
}

// RemoveCourseRequest represents the payload to remove a course for a user.
type RemoveCourseRequest struct {
	CoinID string `json:"coin_id" binding:"required"`
}
