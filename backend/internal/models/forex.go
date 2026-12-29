package models

type ForexFavorite struct {
	ID        int64  `db:"id" json:"id"`
	UserID    int64  `db:"user_id" json:"user_id"`
	Base      string `db:"base" json:"base"`
	Quote     string `db:"quote" json:"quote"`
	CreatedAt string `db:"created_at" json:"created_at"`
}

type ForexSelection struct {
	UserID    int64  `db:"user_id" json:"user_id"`
	LastBase  string `db:"last_base" json:"last_base"`
	LastQuote string `db:"last_quote" json:"last_quote"`
	UpdatedAt string `db:"updated_at" json:"updated_at"`
}
