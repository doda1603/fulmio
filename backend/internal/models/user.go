package models

import (
	"database/sql"
	"encoding/json"
	"time"
)

// NullTime wraps sql.NullTime for proper JSON marshaling
type NullTime struct {
	sql.NullTime
}

// MarshalJSON returns null or the time as ISO string
func (nt NullTime) MarshalJSON() ([]byte, error) {
	if !nt.Valid {
		return []byte("null"), nil
	}
	return json.Marshal(nt.Time.Format(time.RFC3339))
}

// UnmarshalJSON parses null or ISO time string
func (nt *NullTime) UnmarshalJSON(data []byte) error {
	if string(data) == "null" {
		nt.Valid = false
		return nil
	}
	var s string
	if err := json.Unmarshal(data, &s); err != nil {
		return err
	}
	t, err := time.Parse(time.RFC3339, s)
	if err != nil {
		return err
	}
	nt.Time = t
	nt.Valid = true
	return nil
}

// ModulePermissions defines which modules a user can access
type ModulePermissions struct {
	Weather            bool `json:"weather"`
	Courses            bool `json:"courses"`
	ShoppingList       bool `json:"shopping_list"`
	Forex              bool `json:"forex"`
	ConsumptionTracker bool `json:"consumption_tracker"`
	FinancePlan        bool `json:"finance_plan"`
	Crew               bool `json:"crew"`
}

// DefaultModulePermissions returns permissions with all modules enabled, except
// Crew. It also stands in for accounts without saved permissions, and those keep
// waiting for an admin to unlock Crew. Whoever registers gets it right away, see
// SelfRegisterPermissions.
func DefaultModulePermissions() ModulePermissions {
	return ModulePermissions{
		Weather:            true,
		Courses:            true,
		ShoppingList:       true,
		Forex:              true,
		ConsumptionTracker: true,
		FinancePlan:        true,
	}
}

// allModulesEnabled is the choice of a user who never made one.
func allModulesEnabled() ModulePermissions {
	all := DefaultModulePermissions()
	all.Crew = true
	return all
}

// User represents a user in the system
type User struct {
	ID                   string            `json:"id" db:"id"`
	Username             string            `json:"username" db:"username"`
	Password             string            `json:"-" db:"password"`      // Never expose password in JSON
	PasswordSalt         string            `json:"-" db:"password_salt"` // empty: from before December 30, 2026, see SignIn
	IsAdmin              bool              `json:"is_admin" db:"is_admin"`
	SharesDefaultList    bool              `json:"shares_default_list" db:"shares_default_list"`
	ThemePreference      string            `json:"theme_preference" db:"theme_preference"`
	Language             string            `json:"language" db:"language"`
	WeatherModel         string            `json:"weather_model" db:"weather_model"`
	WeatherViewMode      string            `json:"weather_view_mode" db:"weather_view_mode"`
	UseGpsDefault        bool              `json:"use_gps_default" db:"use_gps_default"`
	DashboardWidgetOrder string            `json:"dashboard_widget_order" db:"dashboard_widget_order"`
	ModulePermissions    ModulePermissions `json:"module_permissions" db:"-"`
	ModulePermissionsRaw sql.NullString    `json:"-" db:"module_permissions"`
	EnabledModules       ModulePermissions `json:"enabled_modules" db:"-"`
	EnabledModulesRaw    sql.NullString    `json:"-" db:"enabled_modules"`
	RecoveryCodeHash     string            `json:"-" db:"recovery_code_hash"`
	LastActivity         NullTime          `json:"last_activity" db:"last_activity"`
	TokenVersion         int               `json:"-" db:"token_version"`
	CreatedAt            time.Time         `json:"created_at" db:"created_at"`
	UpdatedAt            time.Time         `json:"updated_at" db:"updated_at"`
}

// ParseModulePermissions decodes the raw JSON into ModulePermissions struct
func (u *User) ParseModulePermissions() {
	if u.ModulePermissionsRaw.Valid && u.ModulePermissionsRaw.String != "" {
		// Saved before the Finanzplan existed: admins get it right away, everyone
		// else when an admin unlocks it. An explicit false in the JSON still wins.
		u.ModulePermissions = ModulePermissions{FinancePlan: u.IsAdmin}
		if err := json.Unmarshal([]byte(u.ModulePermissionsRaw.String), &u.ModulePermissions); err != nil {
			u.ModulePermissions = DefaultModulePermissions()
		}
	} else {
		u.ModulePermissions = DefaultModulePermissions()
	}
	if u.IsSuperadmin() {
		u.ModulePermissions.Crew = true
	}
	// Parse enabled_modules (user's own selection from allowed modules)
	if u.EnabledModulesRaw.Valid && u.EnabledModulesRaw.String != "" {
		// Not chosen against it, so it works as soon as an admin unlocks it.
		u.EnabledModules = ModulePermissions{FinancePlan: true, Crew: true}
		if err := json.Unmarshal([]byte(u.EnabledModulesRaw.String), &u.EnabledModules); err != nil {
			u.EnabledModules = allModulesEnabled()
		}
	} else {
		// Default: all modules enabled (user sees everything admin allows)
		u.EnabledModules = allModulesEnabled()
	}
}

// ModulePermissionsJSON returns the JSON string for database storage
func (u *User) ModulePermissionsJSON() string {
	b, _ := json.Marshal(u.ModulePermissions)
	return string(b)
}

// EnabledModulesJSON returns the JSON string for database storage
func (u *User) EnabledModulesJSON() string {
	b, _ := json.Marshal(u.EnabledModules)
	return string(b)
}

// EffectiveModules returns the intersection of admin-allowed and user-enabled modules
func (u *User) EffectiveModules() ModulePermissions {
	return ModulePermissions{
		Weather:            u.ModulePermissions.Weather && u.EnabledModules.Weather,
		Courses:            u.ModulePermissions.Courses && u.EnabledModules.Courses,
		ShoppingList:       u.ModulePermissions.ShoppingList && u.EnabledModules.ShoppingList,
		Forex:              u.ModulePermissions.Forex && u.EnabledModules.Forex,
		ConsumptionTracker: u.ModulePermissions.ConsumptionTracker && u.EnabledModules.ConsumptionTracker,
		FinancePlan:        u.ModulePermissions.FinancePlan && u.EnabledModules.FinancePlan,
		Crew:               u.ModulePermissions.Crew && u.EnabledModules.Crew,
	}
}

// SelfRegisterPermissions returns module permissions for self-registered users:
// every module, Crew included. What its agents may cost is capped per account and
// for everybody together (CrewSettings). An invite grants only its own modules.
func SelfRegisterPermissions() ModulePermissions {
	return allModulesEnabled()
}

// RegisterRequest represents the self-registration request payload
type RegisterRequest struct {
	Username string  `json:"username" binding:"required"`
	Login    *SignIn `json:"login"`
	// Code is what the device makes of the recovery code
	Code           string            `json:"code"`
	Key            *AccountKey       `json:"key"`
	EnabledModules ModulePermissions `json:"enabled_modules"`
	Challenge      string            `json:"challenge"`
	Nonce          int64             `json:"nonce"`
	InviteToken    string            `json:"invite_token"`
	// Language the app was in when the account was made
	Language string `json:"language"`
}

// RecoveryShown is somebody who has forgotten the password and has the code.
type RecoveryShown struct {
	Username string `json:"username" binding:"required"`
	Code     string `json:"code"`
	// RecoveryCode is one from before December 30, 2026. The server has made it, so it may see it.
	RecoveryCode string `json:"recovery_code"`
}

// RecoverRequest represents the password recovery request payload
type RecoverRequest struct {
	RecoveryShown
	Login   *SignIn     `json:"login"`
	NewCode string      `json:"new_code"`
	Key     *AccountKey `json:"key"`
}

// LoginRequest represents the login request payload
type LoginRequest struct {
	Username string `json:"username" binding:"required"`
	Proof    string `json:"proof"`
	// Next: how an account from before is recognised from now on
	Next *SignIn `json:"next"`
	// Password only comes from apps from before December 30, 2026
	Password string `json:"password"`
}

// LoginResponse represents the login response
type LoginResponse struct {
	Token string     `json:"token"`
	User  User       `json:"user"`
	Keys  KeysAnswer `json:"keys"`
}

// AuthUser represents the authenticated user info (without sensitive data)
type AuthUser struct {
	ID                   string            `json:"id"`
	Username             string            `json:"username"`
	IsAdmin              bool              `json:"is_admin"`
	SharesDefaultList    bool              `json:"shares_default_list"`
	ThemePreference      string            `json:"theme_preference"`
	Language             string            `json:"language"`
	WeatherModel         string            `json:"weather_model"`
	WeatherViewMode      string            `json:"weather_view_mode"`
	UseGpsDefault        bool              `json:"use_gps_default"`
	DashboardWidgetOrder string            `json:"dashboard_widget_order"`
	ModulePermissions    ModulePermissions `json:"module_permissions"`
	EnabledModules       ModulePermissions `json:"enabled_modules"`
	EffectiveModules     ModulePermissions `json:"effective_modules"`
	LastActivity         *time.Time        `json:"last_activity,omitempty"`
}
