package models

// CountryVisitors holds the aggregated visitor count per country
type CountryVisitors struct {
	CountryCode string `json:"country_code" db:"country_code"`
	Count       int    `json:"count" db:"count"`
}

// VisitorStats is the API response for visitor analytics
type VisitorStats struct {
	Period    string            `json:"period"`
	Total     int               `json:"total"`
	Countries []CountryVisitors `json:"countries"`
}

// ModuleUsageRow represents one user+module aggregated call count
type ModuleUsageRow struct {
	UserID   string `json:"user_id" db:"user_id"`
	Username string `json:"username" db:"username"`
	Module   string `json:"module" db:"module"`
	Calls    int    `json:"calls" db:"calls"`
}

// ModuleTotalRow holds the total call count for a module across all users
type ModuleTotalRow struct {
	Module string `json:"module" db:"module"`
	Calls  int    `json:"calls" db:"calls"`
}

// ModuleUsageStats is the full API response for the admin panel
type ModuleUsageStats struct {
	Period  string           `json:"period"`
	Totals  []ModuleTotalRow `json:"totals"`
	PerUser []ModuleUsageRow `json:"per_user"`
}
