package repository

import (
	"database/sql"
	"errors"
	"slices"
	"strconv"
	"strings"
	"testing"

	"fulmio/backend/internal/models"
)

// TestPushDevices writes accounts and devices and therefore needs a database
// of its own, like the tests of Crew:
//
//	CREW_DB_ENV=/path/to/test.env go test ./internal/repository -run TestPushDevices -v
func TestPushDevices(t *testing.T) {
	f := crewTest(t, "anna", "ben")
	conn := f.repo.db
	push, users := NewPushRepository(conn), NewUserRepository(conn)
	f.must(push.EnsureSchema())
	anna, ben := f.users["anna"], f.users["ben"]
	t.Cleanup(func() {
		for _, id := range []string{anna, ben} {
			conn.Exec(`DELETE FROM push_subscriptions WHERE user_id = ?`, id)
			conn.Exec(`DELETE FROM push_preferences WHERE user_id = ?`, id)
		}
	})
	device := func(user, endpoint string) {
		t.Helper()
		f.must(push.Upsert(&models.PushSubscription{UserID: user, Endpoint: endpoint, P256DH: "k", Auth: "a", TimeZone: "Europe/Berlin", Enabled: true}))
	}
	of := func(user string) map[string]bool {
		t.Helper()
		subs, err := push.GetByUser(user)
		f.must(err)
		out := map[string]bool{}
		for _, sub := range subs {
			out[sub.Endpoint] = sub.Enabled
		}
		return out
	}
	phone, mac := "https://web.push.apple.com/"+anna, "https://fcm.googleapis.com/fcm/send/"+anna

	device(anna, phone)
	device(anna, mac)
	device(ben, phone)
	if got := of(anna); len(got) != 1 || !got[mac] {
		t.Errorf("anna still gets messages on the phone ben has now: %v", got)
	}
	if got := of(ben); !got[phone] {
		t.Errorf("ben: %v", got)
	}

	subs, err := push.GetByUser(anna)
	f.must(err)
	if err := push.SwitchOff(ben, subs[0].ID); !errors.Is(err, sql.ErrNoRows) {
		t.Errorf("ben switches off a device of anna: %v", err)
	}
	f.must(push.SwitchOff(anna, subs[0].ID))
	if on, known := of(anna)[mac]; on || !known {
		t.Errorf("switched off: on=%v known=%v", on, known)
	}
	device(anna, mac)
	if !of(anna)[mac] {
		t.Error("the device itself may switch on again")
	}

	prefs, err := push.GetPreferences(anna)
	f.must(err)
	if prefs.Stored {
		t.Error("only defaults so far")
	}
	f.must(push.SaveQuietHours(anna, true, "23:00", "06:30"))
	prefs, err = push.GetPreferences(anna)
	f.must(err)
	if !prefs.Stored || !prefs.QuietEnabled || prefs.QuietStart != "23:00" || !prefs.RainEnabled {
		t.Errorf("first quiet hours: %+v", prefs)
	}
	prefs.RainEnabled = false
	f.must(push.SavePreferences(&prefs))
	f.must(push.SaveQuietHours(anna, false, "22:00", "07:00"))
	if prefs, err = push.GetPreferences(anna); err != nil || prefs.QuietEnabled || prefs.RainEnabled {
		t.Errorf("quiet hours changed something else: %+v, %v", prefs, err)
	}

	widget := func(user string) bool {
		t.Helper()
		known, err := push.HasWidgetToken(user)
		f.must(err)
		return known
	}
	t.Cleanup(func() { conn.Exec(`DELETE FROM weather_widget_tokens WHERE user_id IN (?, ?)`, anna, ben) })
	f.must(push.SaveWidgetToken(anna, strings.Repeat("a", 64)))
	f.must(push.SaveWidgetToken(ben, strings.Repeat("b", 64)))
	f.must(users.ReplacePassword(anna, "ein neues Passwort"))
	if got := of(anna); len(got) != 0 || widget(anna) {
		t.Errorf("after a new password: %v, widget still open: %v", got, widget(anna))
	}
	if !widget(ben) {
		t.Error("the widget of ben is none of its business")
	}
	if err := users.ReplacePassword("nobody", "ein neues Passwort"); err == nil {
		t.Error("an account that does not exist has a new password")
	}

	// The recovery code does the same, but only while it is still the stored one
	f.must(push.SaveWidgetToken(anna, strings.Repeat("a", 64)))
	_, err = conn.Exec(`UPDATE users SET recovery_code_hash = 'alt' WHERE id = ?`, anna)
	f.must(err)
	if ok, err := users.ResetPasswordWithCode(anna, "noch ein Passwort", "falsch", "neu"); ok || err != nil || !widget(anna) {
		t.Errorf("a wrong code changed something: %v, %v", ok, err)
	}
	if ok, err := users.ResetPasswordWithCode(anna, "noch ein Passwort", "alt", "neu"); !ok || err != nil || widget(anna) {
		t.Errorf("after the reset: %v, %v, widget still open: %v", ok, err, widget(anna))
	}
	if got := of(ben); len(got) != 1 {
		t.Errorf("and of others: %v", got)
	}
}

// One account could sign up devices without end, and the server reads all of
// them every minute.
func TestPushDeviceLimit(t *testing.T) {
	f := crewTest(t, "anna", "ben")
	push := NewPushRepository(f.repo.db)
	f.must(push.EnsureSchema())
	anna, ben := f.users["anna"], f.users["ben"]
	t.Cleanup(func() { f.repo.db.Exec(`DELETE FROM push_subscriptions WHERE user_id IN (?, ?)`, anna, ben) })
	device := func(user string, n int) string {
		t.Helper()
		endpoint := "https://fcm.googleapis.com/fcm/send/" + user + strconv.Itoa(n)
		f.must(push.Upsert(&models.PushSubscription{UserID: user, Endpoint: endpoint, P256DH: "k", Auth: "a", TimeZone: "Europe/Berlin", Enabled: true}))
		return endpoint
	}
	device(ben, 0)
	for n := range models.PushMaxDevices + 5 {
		last := device(anna, n)
		subs, err := push.GetByUser(anna)
		f.must(err)
		if len(subs) != min(n+1, models.PushMaxDevices) || !slices.ContainsFunc(subs, func(s models.PushSubscription) bool { return s.Endpoint == last }) {
			t.Fatalf("after device %d: %d are signed up, the new one has to be among them", n+1, len(subs))
		}
	}
	if subs, _ := push.GetByUser(ben); len(subs) != 1 {
		t.Error("the devices of others are none of its business")
	}
}
