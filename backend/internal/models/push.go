package models

import (
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"fulmio/backend/internal/i18n"
)

// PushSubscription represents a Web Push subscription bound to a user
// It stores the endpoint and keys as provided by the PushManager API
// and preferences like timezone and enable flag for daily weather push.
type PushSubscription struct {
	ID         string     `json:"id" db:"id"`
	UserID     string     `json:"user_id" db:"user_id"`
	Endpoint   string     `json:"endpoint" db:"endpoint"`
	P256DH     string     `json:"p256dh" db:"p256dh"`
	Auth       string     `json:"auth" db:"auth"`
	Expiration *time.Time `json:"expiration" db:"expiration"`
	UserAgent  *string    `json:"user_agent" db:"user_agent"`
	TimeZone   string     `json:"time_zone" db:"time_zone"`
	Enabled    bool       `json:"enabled" db:"enabled"`
	LastSent   *time.Time `json:"last_sent" db:"last_sent"`
	CreatedAt  time.Time  `json:"created_at" db:"created_at"`
	UpdatedAt  time.Time  `json:"updated_at" db:"updated_at"`
	// Language of the account, what the messages are written in
	Language string `json:"-" db:"-"`
}

// SubscribeRequest is the payload from the frontend when subscribing
// It mirrors the PushSubscriptionOptions and adds the device timezone.
type SubscribeRequest struct {
	Endpoint   string  `json:"endpoint" binding:"required"`
	P256DH     string  `json:"p256dh" binding:"required"`
	Auth       string  `json:"auth" binding:"required"`
	Expiration *int64  `json:"expiration"`
	TimeZone   string  `json:"timeZone" binding:"required"`
	UserAgent  *string `json:"userAgent"`
	Enabled    *bool   `json:"enabled"`
}

// PushMaxDevices is how many devices of an account get messages. Whoever signs in
// on another one loses the one that has been quiet for longest.
const PushMaxDevices = 20

// Sizes far above what browsers send. Without them one account could fill the
// memory of the server, which reads all devices every minute.
const (
	PushMaxEndpoint  = 2048
	PushMaxKey       = 200
	PushMaxUserAgent = 500
)

// Fits reports whether the parts have a size a browser would send, and shortens
// the name of the browser, which is only there to be read.
func (r *SubscribeRequest) Fits() bool {
	if r.UserAgent != nil && len(*r.UserAgent) > PushMaxUserAgent {
		short := strings.ToValidUTF8((*r.UserAgent)[:PushMaxUserAgent], "")
		r.UserAgent = &short
	}
	return len(r.Endpoint) <= PushMaxEndpoint && len(r.P256DH) <= PushMaxKey && len(r.Auth) <= PushMaxKey && len(r.TimeZone) <= 64
}

// pushServiceHosts are the push services of the browsers we support. A
// subscription can only point there: the server POSTs to the endpoint on
// every tick, so any other address would let an account aim those requests
// at a server of its choice (or an internal one).
var pushServiceHosts = []string{
	"fcm.googleapis.com",                // Chrome, Edge, Samsung, Opera
	"android.googleapis.com",            // older Chrome subscriptions
	"updates.push.services.mozilla.com", // Firefox
	"web.push.apple.com",                // Safari, iOS home screen apps
}

// pushServiceSuffixes cover services that spread endpoints over subdomains.
var pushServiceSuffixes = []string{
	".push.apple.com",
	".push.services.mozilla.com",
	".notify.windows.com", // Windows push (WNS)
}

// appEndpoint begins the endpoint of the app for Android. It has no address of its
// own, only an ID at Firebase Cloud Messaging, and goes to a fixed address there.
const appEndpoint = "fcm:"

var appInstallation = regexp.MustCompile(`^[A-Za-z0-9_-]{16,64}$`)

// AppInstallation returns the ID of an installation of the app for Android, empty
// for a browser.
func AppInstallation(endpoint string) string {
	if id, ok := strings.CutPrefix(endpoint, appEndpoint); ok && appInstallation.MatchString(id) {
		return id
	}
	return ""
}

// AppleDevice is an iPhone or iPad with the app. Apple has two push services, the
// sandbox is for apps that come straight from Xcode.
type AppleDevice struct {
	Sandbox bool
	// Identifier of the app, there is also one for testing
	Topic string
	Token string
}

var appleEndpoint = regexp.MustCompile(`^apns:(sandbox|production):([A-Za-z0-9.-]{3,80}):([0-9a-f]{64,200})$`)

// ParseAppleDevice reads the endpoint of the app on an iPhone or iPad.
func ParseAppleDevice(endpoint string) (AppleDevice, bool) {
	part := appleEndpoint.FindStringSubmatch(endpoint)
	if part == nil {
		return AppleDevice{}, false
	}
	return AppleDevice{Sandbox: part[1] == "sandbox", Topic: part[2], Token: part[3]}, true
}

// IsAllowedPushEndpoint reports whether endpoint is an https URL of a known
// browser push service, on the default port and without credentials, or an
// installation of one of the apps.
func IsAllowedPushEndpoint(endpoint string) bool {
	if _, apple := ParseAppleDevice(endpoint); apple || AppInstallation(endpoint) != "" {
		return true
	}
	u, err := url.Parse(strings.TrimSpace(endpoint))
	if err != nil || u.Scheme != "https" || u.User != nil || u.Opaque != "" {
		return false
	}
	if port := u.Port(); port != "" && port != "443" {
		return false
	}
	host := strings.ToLower(u.Hostname())
	for _, h := range pushServiceHosts {
		if host == h {
			return true
		}
	}
	for _, s := range pushServiceSuffixes {
		if strings.HasSuffix(host, s) && len(host) > len(s) {
			return true
		}
	}
	return false
}

// PublicKeyResponse contains the VAPID public key exposed to the client
type PublicKeyResponse struct {
	PublicKey string `json:"publicKey"`
}

// Severity ranks of CAP warnings (DWD levels 1–4). 0 means unknown.
const (
	SeverityMinor    = "Minor"
	SeverityModerate = "Moderate"
	SeveritySevere   = "Severe"
	SeverityExtreme  = "Extreme"
)

// SeverityRank orders CAP severities; unknown values rank lowest.
func SeverityRank(severity string) int {
	switch severity {
	case SeverityMinor:
		return 1
	case SeverityModerate:
		return 2
	case SeveritySevere:
		return 3
	case SeverityExtreme:
		return 4
	}
	return 0
}

// PushPreferences are a user's notification settings. A user without a row
// gets DefaultPushPreferences, so existing subscribers keep their behaviour.
type PushPreferences struct {
	UserID             string    `json:"-" db:"user_id"`
	ReportEnabled      bool      `json:"report_enabled" db:"report_enabled"`
	ReportTime         string    `json:"report_time" db:"report_time"` // HH:MM, device time zone
	RainEnabled        bool      `json:"rain_enabled" db:"rain_enabled"`
	StormEnabled       bool      `json:"storm_enabled" db:"storm_enabled"`
	WarningsEnabled    bool      `json:"warnings_enabled" db:"warnings_enabled"`
	WarningMinSeverity string    `json:"warning_min_severity" db:"warning_min_severity"`
	PollenEnabled      bool      `json:"pollen_enabled" db:"pollen_enabled"`
	PollenTypes        string    `json:"pollen_types" db:"pollen_types"` // comma-separated DWD keys
	QuietEnabled       bool      `json:"quiet_enabled" db:"quiet_enabled"`
	QuietStart         string    `json:"quiet_start" db:"quiet_start"` // HH:MM
	QuietEnd           string    `json:"quiet_end" db:"quiet_end"`     // HH:MM
	UpdatedAt          time.Time `json:"updated_at" db:"updated_at"`
	// Stored is false while these are only the defaults. Whoever switches push
	// on in another module then does not get the messages about the weather.
	Stored bool `json:"stored" db:"-"`
}

// QuietHours are the hours in which nothing rings, for all modules.
type QuietHours struct {
	Enabled bool   `json:"enabled"`
	Start   string `json:"start" binding:"required"` // HH:MM
	End     string `json:"end" binding:"required"`   // HH:MM
}

// Validate rejects times the scheduler could not work with.
func (q QuietHours) Validate() error {
	for _, clock := range []string{q.Start, q.End} {
		if _, ok := ParseClock(clock); !ok {
			return errors.New(i18n.Mark("Diese Uhrzeit gibt es nicht."))
		}
	}
	return nil
}

// PushAlertSent remembers one pushed alert until it expires. SeverityRank is
// 0 for alerts without a level, such as the daily pollen note.
type PushAlertSent struct {
	UserID       string    `db:"user_id"`
	AlertKey     string    `db:"alert_key"`
	SeverityRank int       `db:"severity_rank"`
	ExpiresAt    time.Time `db:"expires_at"`
	SentAt       time.Time `db:"sent_at"`
}

// DefaultPushPreferences matches the behaviour before preferences existed,
// plus official warnings from level 2 (Moderate) upwards.
func DefaultPushPreferences(userID string) PushPreferences {
	return PushPreferences{
		UserID:             userID,
		ReportEnabled:      true,
		ReportTime:         "08:00",
		RainEnabled:        true,
		StormEnabled:       true,
		WarningsEnabled:    true,
		WarningMinSeverity: SeverityModerate,
		QuietStart:         "22:00",
		QuietEnd:           "07:00",
	}
}

// ParseClock parses "HH:MM" into minutes since midnight.
func ParseClock(s string) (int, bool) {
	if len(s) != 5 || s[2] != ':' {
		return 0, false
	}
	hour, err := strconv.Atoi(s[:2])
	if err != nil || hour < 0 || hour > 23 {
		return 0, false
	}
	minute, err := strconv.Atoi(s[3:])
	if err != nil || minute < 0 || minute > 59 {
		return 0, false
	}
	return hour*60 + minute, true
}

// pollenKeys are the plant keys of the DWD pollen forecast.
var pollenKeys = map[string]bool{
	"Hasel": true, "Erle": true, "Esche": true, "Birke": true,
	"Graeser": true, "Roggen": true, "Beifuss": true, "Ambrosia": true,
}

// PollenTypeList returns the selected DWD pollen keys.
func (p PushPreferences) PollenTypeList() []string {
	if strings.TrimSpace(p.PollenTypes) == "" {
		return nil
	}
	return strings.Split(p.PollenTypes, ",")
}

// Validate rejects values the scheduler could not work with.
func (p PushPreferences) Validate() error {
	for _, clock := range []string{p.ReportTime, p.QuietStart, p.QuietEnd} {
		if _, ok := ParseClock(clock); !ok {
			return fmt.Errorf("invalid time %q", clock)
		}
	}
	if SeverityRank(p.WarningMinSeverity) == 0 {
		return fmt.Errorf("invalid severity %q", p.WarningMinSeverity)
	}
	for _, key := range p.PollenTypeList() {
		if !pollenKeys[key] {
			return fmt.Errorf("invalid pollen type %q", key)
		}
	}
	return nil
}

// InQuietHours reports whether the local time falls into the quiet window,
// which may span midnight. Equal start and end means no quiet time.
func (p PushPreferences) InQuietHours(local time.Time) bool {
	if !p.QuietEnabled {
		return false
	}
	start, okStart := ParseClock(p.QuietStart)
	end, okEnd := ParseClock(p.QuietEnd)
	if !okStart || !okEnd || start == end {
		return false
	}
	now := local.Hour()*60 + local.Minute()
	if start < end {
		return now >= start && now < end
	}
	return now >= start || now < end
}

// IsReportDue reports whether the morning report should go out now.
func (p PushPreferences) IsReportDue(local time.Time, window time.Duration) bool {
	return p.ReportEnabled && p.IsReportTime(local, window)
}

// IsReportTime reports whether the local time lies in the window after the
// report time. The window survives a skipped scheduler tick.
func (p PushPreferences) IsReportTime(local time.Time, window time.Duration) bool {
	target, ok := ParseClock(p.ReportTime)
	if !ok {
		return false
	}
	now := local.Hour()*60 + local.Minute()
	return now >= target && now < target+int(window.Minutes())
}

// WidgetToken lets a homescreen widget read the user's weather. Only the hash
// is stored, the token itself is shown once.
type WidgetToken struct {
	UserID    string    `db:"user_id"`
	TokenHash string    `db:"token_hash"`
	CreatedAt time.Time `db:"created_at"`
}
