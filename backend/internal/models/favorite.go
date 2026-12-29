package models

import (
	"time"
)

// Favorite represents a user's favorite location
type Favorite struct {
	ID          string    `json:"id" db:"id"`
	UserID      *string   `json:"user_id,omitempty" db:"user_id"`
	Name        string    `json:"name" db:"name"`
	Nickname    *string   `json:"nickname,omitempty" db:"nickname"`
	Latitude    float64   `json:"latitude" db:"latitude"`
	Longitude   float64   `json:"longitude" db:"longitude"`
	Elevation   int       `json:"elevation" db:"elevation"`
	CountryCode *string   `json:"country_code,omitempty" db:"country_code"`
	Country     *string   `json:"country,omitempty" db:"country"`
	Admin1      *string   `json:"admin1,omitempty" db:"admin1"`
	Admin1Name  *string   `json:"admin1_name,omitempty" db:"admin1_name"`
	Admin2      *string   `json:"admin2,omitempty" db:"admin2"`
	Admin2Name  *string   `json:"admin2_name,omitempty" db:"admin2_name"`
	Admin3      *string   `json:"admin3,omitempty" db:"admin3"`
	Admin3Name  *string   `json:"admin3_name,omitempty" db:"admin3_name"`
	Timezone    string    `json:"timezone" db:"timezone"`
	Population  *int      `json:"population,omitempty" db:"population"`
	FeatureCode *string   `json:"feature_code,omitempty" db:"feature_code"`
	IsDefault   bool      `json:"is_default" db:"is_default"`
	CreatedAt   time.Time `json:"created_at" db:"created_at"`
	UpdatedAt   time.Time `json:"updated_at" db:"updated_at"`
}

// CreateFavoriteRequest represents the request to create a new favorite
// MaxFavorites per account: the push messages read those of everybody.
const MaxFavorites = 100

type CreateFavoriteRequest struct {
	Location Location `json:"location"`
	Nickname *string  `json:"nickname,omitempty"`
}

// Location represents location data from geocoding API
type Location struct {
	ID          int      `json:"id"`
	Name        string   `json:"name"`
	Latitude    float64  `json:"latitude"`
	Longitude   float64  `json:"longitude"`
	Elevation   int      `json:"elevation"`
	FeatureCode string   `json:"feature_code"`
	CountryCode string   `json:"country_code"`
	Admin1      *string  `json:"admin1,omitempty"`
	Admin2      *string  `json:"admin2,omitempty"`
	Admin3      *string  `json:"admin3,omitempty"`
	Admin4      *string  `json:"admin4,omitempty"`
	Timezone    string   `json:"timezone"`
	Population  *int     `json:"population,omitempty"`
	Postcodes   []string `json:"postcodes,omitempty"`
	Country     string   `json:"country"`
	Admin1Name  *string  `json:"admin1_name,omitempty"`
	Admin2Name  *string  `json:"admin2_name,omitempty"`
	Admin3Name  *string  `json:"admin3_name,omitempty"`
	Admin4Name  *string  `json:"admin4_name,omitempty"`
}

// UpdateFavoriteRequest represents the request to update a favorite
type UpdateFavoriteRequest struct {
	Nickname  *string `json:"nickname,omitempty"`
	IsDefault *bool   `json:"is_default,omitempty"`
}

// FavoritesResponse represents the response containing favorites list
type FavoritesResponse struct {
	Favorites []Favorite `json:"favorites"`
	Count     int        `json:"count"`
}

// FavoriteSortSettings stores per-user sorting preferences for favorites
type FavoriteSortSettings struct {
	UserID      string    `json:"user_id" db:"user_id"`
	SortOption  string    `json:"sort_option" db:"sort_option"`
	ManualOrder *string   `json:"manual_order,omitempty" db:"manual_order"`
	UpdatedAt   time.Time `json:"updated_at" db:"updated_at"`
}

// UpdateFavoriteSortSettingsRequest represents the request body for updating favorites sort settings
type UpdateFavoriteSortSettingsRequest struct {
	SortOption  string    `json:"sort_option"`
	ManualOrder *[]string `json:"manual_order,omitempty"`
}

// UpdateFavoriteSortSettingsResponse is an alias for FavoritesResponse
type UpdateFavoriteSortSettingsResponse FavoritesResponse

// ToFavorite converts a Location to a Favorite model
func (l *Location) ToFavorite(userID *string, nickname *string) *Favorite {
	return &Favorite{
		UserID:      userID,
		Name:        l.Name,
		Nickname:    nickname,
		Latitude:    l.Latitude,
		Longitude:   l.Longitude,
		Elevation:   l.Elevation,
		CountryCode: &l.CountryCode,
		Country:     &l.Country,
		Admin1:      l.Admin1,
		Admin1Name:  l.Admin1Name,
		Admin2:      l.Admin2,
		Admin2Name:  l.Admin2Name,
		Admin3:      l.Admin3,
		Admin3Name:  l.Admin3Name,
		Timezone:    l.Timezone,
		Population:  l.Population,
		FeatureCode: &l.FeatureCode,
	}
}

// GetDisplayName returns the display name for the favorite (nickname or name)
func (f *Favorite) GetDisplayName() string {
	if f.Nickname != nil && *f.Nickname != "" {
		return *f.Nickname
	}
	return f.Name
}

// GetFullLocationName returns the full formatted location name
func (f *Favorite) GetFullLocationName() string {
	result := f.Name

	if f.Admin1Name != nil && *f.Admin1Name != f.Name {
		result += ", " + *f.Admin1Name
	}

	if f.Country != nil {
		result += ", " + *f.Country
	}

	return result
}
