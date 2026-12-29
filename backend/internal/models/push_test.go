package models

import (
	"strings"
	"testing"
	"time"
	"unicode/utf8"
)

func localAt(hour, minute int) time.Time {
	return time.Date(2026, 10, 30, hour, minute, 0, 0, time.UTC)
}

func TestParseClock(t *testing.T) {
	cases := []struct {
		in   string
		want int
		ok   bool
	}{
		{"00:00", 0, true},
		{"08:30", 510, true},
		{"23:59", 1439, true},
		{"24:00", 0, false},
		{"08:60", 0, false},
		{"8:30", 0, false},
		{"", 0, false},
	}
	for _, c := range cases {
		got, ok := ParseClock(c.in)
		if ok != c.ok || got != c.want {
			t.Errorf("ParseClock(%q) = %d, %v; want %d, %v", c.in, got, ok, c.want, c.ok)
		}
	}
}

func TestInQuietHoursSpansMidnight(t *testing.T) {
	p := DefaultPushPreferences("u")
	p.QuietEnabled = true
	for _, c := range []struct {
		hour, minute int
		want         bool
	}{
		{21, 59, false},
		{22, 0, true},
		{3, 0, true},
		{6, 59, true},
		{7, 0, false},
		{12, 0, false},
	} {
		if got := p.InQuietHours(localAt(c.hour, c.minute)); got != c.want {
			t.Errorf("%02d:%02d quiet = %v, want %v", c.hour, c.minute, got, c.want)
		}
	}
}

func TestInQuietHoursSameDayAndDisabled(t *testing.T) {
	p := DefaultPushPreferences("u")
	p.QuietEnabled = true
	p.QuietStart, p.QuietEnd = "13:00", "15:00"
	if !p.InQuietHours(localAt(14, 0)) || p.InQuietHours(localAt(15, 0)) {
		t.Fatal("same-day window evaluated wrongly")
	}

	p.QuietEnd = "13:00"
	if p.InQuietHours(localAt(13, 0)) {
		t.Fatal("equal start and end must mean no quiet time")
	}

	p.QuietEnd, p.QuietEnabled = "15:00", false
	if p.InQuietHours(localAt(14, 0)) {
		t.Fatal("disabled quiet time must never apply")
	}
}

func TestIsReportDue(t *testing.T) {
	p := DefaultPushPreferences("u")
	p.ReportTime = "06:30"
	if p.IsReportDue(localAt(6, 29), 5*time.Minute) {
		t.Fatal("before the report time")
	}
	if !p.IsReportDue(localAt(6, 30), 5*time.Minute) || !p.IsReportDue(localAt(6, 34), 5*time.Minute) {
		t.Fatal("inside the window")
	}
	if p.IsReportDue(localAt(6, 35), 5*time.Minute) {
		t.Fatal("after the window")
	}
	p.ReportEnabled = false
	if p.IsReportDue(localAt(6, 30), 5*time.Minute) {
		t.Fatal("disabled report must never be due")
	}
}

func TestPushPreferencesValidate(t *testing.T) {
	ok := DefaultPushPreferences("u")
	ok.PollenTypes = "Birke,Graeser"
	if err := ok.Validate(); err != nil {
		t.Fatalf("defaults must validate: %v", err)
	}

	bad := []func(*PushPreferences){
		func(p *PushPreferences) { p.ReportTime = "25:00" },
		func(p *PushPreferences) { p.QuietStart = "" },
		func(p *PushPreferences) { p.WarningMinSeverity = "Unknown" },
		func(p *PushPreferences) { p.PollenTypes = "Birke,Kaktus" },
	}
	for i, mutate := range bad {
		p := DefaultPushPreferences("u")
		mutate(&p)
		if p.Validate() == nil {
			t.Errorf("case %d: expected a validation error", i)
		}
	}
}

func TestSeverityRankOrder(t *testing.T) {
	if !(SeverityRank(SeverityMinor) < SeverityRank(SeverityModerate) &&
		SeverityRank(SeverityModerate) < SeverityRank(SeveritySevere) &&
		SeverityRank(SeveritySevere) < SeverityRank(SeverityExtreme)) {
		t.Fatal("severities must rank in CAP order")
	}
	if SeverityRank("Unknown") != 0 {
		t.Fatal("unknown severities must rank lowest")
	}
}

func TestIsAllowedPushEndpoint(t *testing.T) {
	allowed := []string{
		"https://fcm.googleapis.com/fcm/send/abc:def",
		"https://fcm.googleapis.com/wp/abc",
		"fcm:cXyZ_0123456789-abcDEF",
		"apns:sandbox:app.fulmio.test:" + strings.Repeat("0a", 32),
		"apns:production:app.fulmio:" + strings.Repeat("0a", 80),
		"https://android.googleapis.com/gcm/send/abc",
		"https://updates.push.services.mozilla.com/wpush/v2/abc",
		"https://web.push.apple.com/QK1x",
		"https://wns2-by3p.notify.windows.com/w/?token=abc",
		"https://FCM.googleapis.com:443/fcm/send/abc",
	}
	for _, e := range allowed {
		if !IsAllowedPushEndpoint(e) {
			t.Errorf("%s should be allowed", e)
		}
	}
	blocked := []string{
		"",
		"not a url",
		"http://fcm.googleapis.com/fcm/send/abc", // no TLS
		"fcm:short",
		"apns:sandbox:app.fulmio:0a0a",
		"apns:elsewhere:app.fulmio:" + strings.Repeat("0a", 32),
		"apns:production:app.fulmio:" + strings.Repeat("/.", 32), // must not lead anywhere
		"apns:production:app/../x:" + strings.Repeat("0a", 32),
		"fcm:cXyZ_0123456789/../../other", // must not lead anywhere
		"FCM:cXyZ_0123456789-abcDEF",
		"https://fcm.googleapis.com:8443/fcm/send/abc",    // other port
		"https://user:pw@fcm.googleapis.com/fcm/send/abc", // credentials
		"https://fcm.googleapis.com.evil.example/send",    // look-alike
		"https://evilfcm.googleapis.com.example/send",     // look-alike
		"https://notify.windows.com/w/",                   // suffix only, no subdomain
		"https://xnotify.windows.com/w/",                  // not a subdomain
		"https://127.0.0.1/push",                          // internal
		"https://localhost/push",                          // internal
		"https://169.254.169.254/latest/meta-data",        // metadata service
		"https://example.com/push",                        // arbitrary host
		"javascript:alert(1)",
	}
	for _, e := range blocked {
		if IsAllowedPushEndpoint(e) {
			t.Errorf("%s should be blocked", e)
		}
	}
}

func TestSubscribeRequestFits(t *testing.T) {
	long := strings.Repeat("ä", PushMaxUserAgent)
	ok := SubscribeRequest{Endpoint: "https://fcm.googleapis.com/fcm/send/x", P256DH: strings.Repeat("k", 88), Auth: strings.Repeat("a", 24), TimeZone: "Europe/Berlin", UserAgent: &long}
	if !ok.Fits() || len(*ok.UserAgent) > PushMaxUserAgent || !utf8.ValidString(*ok.UserAgent) {
		t.Errorf("a device like browsers send it: user agent of %d bytes", len(*ok.UserAgent))
	}
	for name, change := range map[string]func(*SubscribeRequest){
		"endpoint": func(r *SubscribeRequest) { r.Endpoint += strings.Repeat("x", PushMaxEndpoint) }, "p256dh": func(r *SubscribeRequest) { r.P256DH = strings.Repeat("k", PushMaxKey+1) },
		"auth": func(r *SubscribeRequest) { r.Auth = strings.Repeat("k", PushMaxKey+1) }, "time zone": func(r *SubscribeRequest) { r.TimeZone = strings.Repeat("k", 65) },
	} {
		big := ok
		change(&big)
		if big.Fits() {
			t.Errorf("accepted with a huge %s", name)
		}
	}
}
