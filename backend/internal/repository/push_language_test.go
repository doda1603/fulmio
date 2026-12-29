package repository

import (
	"testing"

	"fulmio/backend/internal/models"
)

// Messages are written in the language of the account, so every device has to come with it, also where the
// tables have different collations. Opt-in like the other tests with a database, see crewTest.
func TestCrewPushDevicesKnowTheirLanguage(t *testing.T) {
	f := crewTest(t, "anna", "ben")
	push := NewPushRepository(f.repo.db)
	f.must(push.EnsureSchema())
	f.must(NewUserRepository(f.repo.db).SetLanguage(f.users["anna"], "en"))
	for _, name := range []string{"anna", "ben"} {
		sub := &models.PushSubscription{UserID: f.users[name], Endpoint: "https://fcm.googleapis.com/" + f.users[name], P256DH: "a", Auth: "b", TimeZone: "Europe/Berlin", Enabled: true}
		f.must(push.Upsert(sub))
		t.Cleanup(func() { _ = push.DeleteGone(sub.Endpoint) })
	}

	one, err := push.GetByUser(f.users["anna"])
	f.must(err)
	f.equal("one account", []any{len(one), one[0].Language}, []any{1, "en"})

	all, err := push.GetEnabled()
	f.must(err)
	spoken := map[string]string{}
	for _, sub := range all {
		spoken[sub.UserID] = sub.Language
	}
	f.equal("all devices", []any{spoken[f.users["anna"]], spoken[f.users["ben"]]}, []any{"en", "de"})
}
