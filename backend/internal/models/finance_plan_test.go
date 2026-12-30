package models

import (
	"database/sql"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestValidateFinanceEnvelope(t *testing.T) {
	good := `{"v":1,"kdf":"PBKDF2-SHA256","iter":600000,"salt":"c2FsdA==","iv":"aXY=","ct":"Y3Q=","z":"gzip"}`
	if err := ValidateFinanceEnvelope(good); err != nil {
		t.Fatalf("envelope from the app rejected: %v", err)
	}
	bad := map[string]string{
		"empty":           ``,
		"plain plan":      `{"app":"Finanzplan","version":1,"szenarien":[]}`,
		"daten.js":        `window.FINANZPLAN_DATEN = {"szenarien":[]};`,
		"wrong version":   `{"v":2,"kdf":"PBKDF2-SHA256","iter":600000,"salt":"s","iv":"i","ct":"c"}`,
		"weak kdf":        `{"v":1,"kdf":"PBKDF2-SHA256","iter":1000,"salt":"s","iv":"i","ct":"c"}`,
		"no ciphertext":   `{"v":1,"kdf":"PBKDF2-SHA256","iter":600000,"salt":"s","iv":"i"}`,
		"other algorithm": `{"v":1,"kdf":"none","iter":600000,"salt":"s","iv":"i","ct":"c"}`,
		"too large":       `{"v":1,"kdf":"PBKDF2-SHA256","iter":600000,"salt":"s","iv":"i","ct":"` + strings.Repeat("A", FinancePlanMaxData) + `"}`,
	}
	for name, data := range bad {
		if err := ValidateFinanceEnvelope(data); err != ErrFinancePlanBadData {
			t.Errorf("%s: got %v, want ErrFinancePlanBadData", name, err)
		}
	}
}

func TestValidateFinanceEnvelopeV2(t *testing.T) {
	slot := func(typ string, iter int) string {
		return `{"type":"` + typ + `","iter":` + strconv.Itoa(iter) + `,"salt":"c2FsdA==","iv":"aXY=","wk":"d2s="}`
	}
	env := func(keys ...string) string {
		return `{"v":2,"kdf":"PBKDF2-SHA256","keys":[` + strings.Join(keys, ",") + `],"iv":"aXY=","ct":"Y3Q=","z":"gzip"}`
	}
	good := map[string]string{
		"password only":         env(slot("password", 600000)),
		"password and recovery": env(slot("password", 600000), slot("recovery", 600000)),
		// Every member has the data key wrapped with their account key
		"no keys":            env(),
		"a code from before": env(slot("recovery", 600000)),
	}
	for name, data := range good {
		if err := ValidateFinanceEnvelope(data); err != nil {
			t.Errorf("%s rejected: %v", name, err)
		}
	}
	bad := map[string]string{
		"unknown key type":  env(slot("password", 600000), slot("admin", 600000)),
		"weak key":          env(slot("password", 1000)),
		"too many keys":     env(slot("password", 600000), slot("password", 600000), slot("password", 600000), slot("recovery", 600000), slot("recovery", 600000)),
		"key without wk":    env(`{"type":"password","iter":600000,"salt":"s","iv":"i"}`),
		"no ciphertext":     `{"v":2,"kdf":"PBKDF2-SHA256","keys":[` + slot("password", 600000) + `],"iv":"aXY="}`,
		"plain plan as v2":  `{"v":2,"kdf":"PBKDF2-SHA256","keys":[` + slot("password", 600000) + `],"szenarien":[]}`,
		"unknown version 3": `{"v":3,"kdf":"PBKDF2-SHA256","keys":[` + slot("password", 600000) + `],"iv":"aXY=","ct":"Y3Q="}`,
	}
	for name, data := range bad {
		if err := ValidateFinanceEnvelope(data); err != ErrFinancePlanBadData {
			t.Errorf("%s: got %v, want ErrFinancePlanBadData", name, err)
		}
	}
}

// What only opens with a FinanceKey must not be stored without one.
func TestFinanceEnvelopeOpens(t *testing.T) {
	for data, want := range map[string]bool{
		`{"v":1,"kdf":"PBKDF2-SHA256","iter":600000,"salt":"s","iv":"i","ct":"c"}`:   true,
		`{"v":2,"keys":[{"type":"recovery"},{"type":"password"}],"iv":"i","ct":"c"}`: true,
		`{"v":2,"keys":[{"type":"recovery"}],"iv":"i","ct":"c"}`:                     false,
		`{"v":2,"keys":[],"iv":"i","ct":"c"}`:                                        false,
		`nothing`:                                                                    false,
	} {
		if got := FinanceEnvelopeOpens(data); got != want {
			t.Errorf("%s: %v", data, got)
		}
	}
}

func TestFinanceKeyValid(t *testing.T) {
	id := strings.Repeat("0a", 16)
	key, pass := FinanceKey{KeyID: id, DataID: id, IV: bytesOf(12), WK: bytesOf(48)}, FinancePass{Iter: 600_000, Salt: bytesOf(16), IV: bytesOf(12), WK: bytesOf(48)}
	if !key.Valid() || !pass.Valid() || (*FinanceKey)(nil).Valid() || (*FinancePass)(nil).Valid() {
		t.Error("refuses what the app sends, or takes nothing at all")
	}
	for name, spoil := range map[string]func(k *FinanceKey, p *FinancePass){
		"IDs":        func(k *FinanceKey, p *FinancePass) { k.KeyID, p.Salt = "x", "" },
		"wrapped":    func(k *FinanceKey, p *FinancePass) { k.WK, p.WK = bytesOf(32), bytesOf(32) },
		"few rounds": func(k *FinanceKey, p *FinancePass) { k.DataID, p.Iter = "", 1000 },
		"for ages":   func(k *FinanceKey, p *FinancePass) { k.IV, p.Iter = "", 1<<30 },
	} {
		k, p := key, pass
		if spoil(&k, &p); k.Valid() || p.Valid() {
			t.Error(name)
		}
	}
}

// Accounts saved before the Finanzplan existed: only admins get it right away.
func TestFinancePlanPermissionForExistingAccounts(t *testing.T) {
	saved := sql.NullString{String: `{"weather":true,"courses":true}`, Valid: true}
	enabled := sql.NullString{String: `{"weather":true}`, Valid: true}

	admin := User{IsAdmin: true, ModulePermissionsRaw: saved, EnabledModulesRaw: enabled}
	admin.ParseModulePermissions()
	if !admin.EffectiveModules().FinancePlan {
		t.Error("admin should have the Finanzplan without an explicit grant")
	}

	member := User{ModulePermissionsRaw: saved, EnabledModulesRaw: enabled}
	member.ParseModulePermissions()
	if member.EffectiveModules().FinancePlan {
		t.Error("other accounts need an admin to unlock the Finanzplan")
	}
	member.ModulePermissions.FinancePlan = true
	if !member.EffectiveModules().FinancePlan {
		t.Error("once unlocked it must work without the user choosing it again")
	}

	off := User{IsAdmin: true, ModulePermissionsRaw: sql.NullString{String: `{"finance_plan":false}`, Valid: true}}
	off.ParseModulePermissions()
	if off.ModulePermissions.FinancePlan {
		t.Error("an explicit false must win")
	}
}

func TestKeepFinanceVersion(t *testing.T) {
	now := time.Date(2026, 12, 16, 10, 0, 0, 0, time.UTC)
	at := func(d time.Duration) *time.Time { x := now.Add(-d); return &x }
	anna, ben := "anna", "ben"
	cases := []struct {
		name       string
		prevBy     *string
		prevAt     *time.Time
		lastKept   *time.Time
		checkpoint bool
		want       bool
	}{
		{"first save of a plan", nil, nil, nil, false, true},
		{"someone else saved before", &ben, at(time.Minute), at(time.Minute), false, true},
		{"same session", &anna, at(5 * time.Minute), at(20 * time.Minute), false, false},
		{"new session after a pause", &anna, at(FinancePlanSessionGap), at(2 * time.Hour), false, true},
		{"long session, one state an hour", &anna, at(5 * time.Minute), at(FinancePlanCheckpointEvery), false, true},
		{"nothing kept yet", &anna, at(time.Minute), nil, false, true},
		{"restore, import or reset", &anna, at(time.Minute), at(time.Minute), true, true},
		{"older save without author", nil, at(time.Minute), at(time.Minute), false, true},
	}
	for _, tc := range cases {
		if got := KeepFinanceVersion(tc.prevBy, tc.prevAt, anna, tc.lastKept, now, tc.checkpoint); got != tc.want {
			t.Errorf("%s: got %v, want %v", tc.name, got, tc.want)
		}
	}
}

func TestFinanceReminderDue(t *testing.T) {
	berlin, _ := time.LoadLocation("Europe/Berlin")
	at := func(day, hour, minute int) time.Time { return time.Date(2027, 1, day, hour, minute, 0, 0, berlin) }
	r := FinanceReminder{Enabled: true, Day: 1, At: "09:00"}
	cases := []struct {
		name string
		r    FinanceReminder
		now  time.Time
		want bool
	}{
		{"at its minute", r, at(1, 9, 0), true},
		{"made up after a restart", r, at(1, 11, 30), true},
		{"not before its time", r, at(1, 8, 59), false},
		{"not hours later", r, at(1, 12, 0), false},
		{"only on its day", r, at(2, 9, 0), false},
		{"once a month", FinanceReminder{Enabled: true, Day: 1, At: "09:00", SentMonth: "2027-01"}, at(1, 9, 5), false},
		{"again next month", FinanceReminder{Enabled: true, Day: 1, At: "09:00", SentMonth: "2026-12"}, at(1, 9, 5), true},
		{"switched off", FinanceReminder{Day: 1, At: "09:00"}, at(1, 9, 0), false},
	}
	for _, c := range cases {
		if got := c.r.Due(c.now); got != c.want {
			t.Errorf("%s: Due = %v, want %v", c.name, got, c.want)
		}
	}
}

func TestFinanceReminderValidate(t *testing.T) {
	if err := DefaultFinanceReminder("u").Validate(); err != nil {
		t.Fatalf("default: %v", err)
	}
	for _, r := range []FinanceReminder{{Day: 0, At: "09:00"}, {Day: 29, At: "09:00"}, {Day: 1, At: "9:00"}, {Day: 1, At: "24:00"}} {
		if r.Validate() == nil {
			t.Errorf("%+v passed", r)
		}
	}
}
