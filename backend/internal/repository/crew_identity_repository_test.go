package repository

import (
	"sync"
	"testing"
	"time"

	"fulmio/backend/internal/models"
)

func identityOf(version int, mark string) models.CrewIdentity {
	return models.CrewIdentity{CrewPublicIdentity: models.CrewPublicIdentity{Version: version, Public: "public " + mark}, Secret: models.CrewSealed{IV: "iv", CT: "secret " + mark},
		Recovery: models.CrewSlot{Type: models.CrewSlotRecovery, Iter: 600_000, Salt: "salt", IV: "iv", WK: mark}}
}

// forgets the keys again, deleting an account does it through accountColumns
func (f *crewFixture) forgetKeys() {
	f.Cleanup(func() {
		for _, id := range f.users {
			f.repo.db.Exec(`DELETE FROM crew_identities WHERE user_id = ?`, id)
			f.repo.db.Exec(`DELETE FROM crew_key_passes WHERE user_id = ?`, id)
		}
	})
}

func TestCrewIdentity(t *testing.T) {
	f := crewTest(t, "anna")
	f.forgetKeys()
	anna := f.users["anna"]
	none, err := f.repo.Identity(anna)
	f.must(err)
	f.equal("none yet", none == nil, true)

	first, second := identityOf(1, "a"), identityOf(2, "b")
	f.wants(f.repo.AddIdentity(anna, second), ErrCrewKeysMoved)
	f.must(f.repo.AddIdentity(anna, first))
	f.wants(f.repo.AddIdentity(anna, identityOf(1, "another device")), ErrCrewKeysMoved)
	got, err := f.repo.Identity(anna)
	f.must(err)
	f.equal("as it was sent", *got, first)

	slot := models.CrewSlot{Type: models.CrewSlotRecovery, Iter: 700_000, Salt: "neu", IV: "iv", WK: "neu"}
	f.must(f.repo.SetRecovery(anna, 1, slot))
	got, err = f.repo.Identity(anna)
	f.must(err)
	f.equal("the new code", got.Recovery, slot)
	f.equal("the keys stay", got.Public, first.Public)

	// Begins anew: a device with the old keys changes nothing any more
	f.must(f.repo.AddIdentity(anna, second))
	f.wants(f.repo.SetRecovery(anna, 1, slot), ErrCrewKeysMoved)
	got, err = f.repo.Identity(anna)
	f.must(err)
	f.equal("the newest", *got, second)
	var kept int
	f.must(f.repo.db.Get(&kept, `SELECT COUNT(*) FROM crew_identities WHERE user_id = ?`, anna))
	f.equal("the old public key is still there for old messages", kept, 2)
	var secrets int
	f.must(f.repo.db.Get(&secrets, `SELECT COUNT(*) FROM crew_identities WHERE user_id = ? AND CONCAT(secret, recovery) <> ''`, anna))
	f.equal("an old code opens nothing, not even with a copy of the database", secrets, 1)
}

func TestCrewIdentityOnlyOneIsFirst(t *testing.T) {
	f := crewTest(t, "anna")
	f.forgetKeys()
	var wg sync.WaitGroup
	results := make(chan error, 8)
	for range cap(results) {
		wg.Go(func() { results <- f.repo.AddIdentity(f.users["anna"], identityOf(1, "x")) })
	}
	wg.Wait()
	close(results)
	stored := 0
	for err := range results {
		if err == nil {
			stored++
		}
	}
	f.equal("stored", stored, 1)
}

func TestCrewIdentityManyAtOnce(t *testing.T) {
	names := []string{"a", "b", "c", "d", "e", "f", "g", "h"}
	f := crewTest(t, names...)
	f.forgetKeys()
	for version := range 3 {
		var wg sync.WaitGroup
		for _, name := range names {
			wg.Go(func() {
				id := f.users[name]
				if err := f.repo.AddIdentity(id, identityOf(version+1, name)); err != nil {
					t.Errorf("%s: %v", name, err)
				}
				slot := models.CrewSlot{Type: models.CrewSlotDevice, Iter: 600_000, Salt: "s", IV: "i", WK: "w"}
				if err := f.repo.KeepPass(id, version+1, slot, time.Now().Add(time.Minute)); err != nil {
					t.Errorf("%s pass: %v", name, err)
				}
			})
		}
		wg.Wait()
	}
}

func TestCrewKeyPass(t *testing.T) {
	f := crewTest(t, "anna", "ben")
	f.forgetKeys()
	anna, now := f.users["anna"], time.Now()
	slot := models.CrewSlot{Type: models.CrewSlotDevice, Iter: 600_000, Salt: "s", IV: "i", WK: "w"}
	f.wants(f.repo.KeepPass(anna, 1, slot, now.Add(time.Minute)), ErrCrewKeysMoved)
	f.must(f.repo.AddIdentity(anna, identityOf(1, "a")))
	claim := func(who string, at time.Time) *models.CrewSlot {
		t.Helper()
		got, err := f.repo.ClaimPass(f.users[who], at)
		f.must(err)
		return got
	}
	f.equal("nothing there", claim("anna", now) == nil, true)
	f.must(f.repo.KeepPass(anna, 1, slot, now.Add(time.Minute)))
	until, err := f.repo.PassUntil(anna, now)
	f.must(err)
	f.equal("valid", until != nil, true)
	f.equal("not for somebody else", claim("ben", now) == nil, true)
	f.equal("too late", claim("anna", now.Add(2*time.Minute)) == nil, true)
	f.equal("once", *claim("anna", now), slot)
	f.equal("not twice", claim("anna", now) == nil, true)

	// New keys, a new password and time end it as well
	f.must(f.repo.KeepPass(anna, 1, slot, now.Add(time.Minute)))
	f.must(f.repo.AddIdentity(anna, identityOf(2, "b")))
	f.equal("it belonged to the old keys", claim("anna", now) == nil, true)
	f.must(f.repo.KeepPass(anna, 2, slot, now.Add(time.Minute)))
	f.must((&UserRepository{db: f.repo.db}).ReplacePassword(anna, "ein neues Passwort"))
	f.equal("new password", claim("anna", now) == nil, true)
	f.must(f.repo.KeepPass(anna, 2, slot, now.Add(time.Minute)))
	f.must(f.repo.SweepPasses(now.Add(2 * time.Minute)))
	var left int
	f.must(f.repo.db.Get(&left, `SELECT COUNT(*) FROM crew_key_passes WHERE user_id = ?`, anna))
	f.equal("swept", left, 0)
}

func TestCrewPeerIdentity(t *testing.T) {
	f := crewTest(t, "anna", "ben", "eva")
	f.forgetKeys()
	anna, ben := f.users["anna"], f.users["ben"]
	direct, err := f.repo.OpenDirect(anna, ben)
	f.must(err)
	peer, identities, err := f.repo.PeerIdentities(direct, anna)
	f.must(err)
	f.equal("Ben has none", []any{peer, len(identities)}, []any{ben, 0})
	f.must(f.repo.AddIdentity(ben, identityOf(1, "ben")))
	f.must(f.repo.AddIdentity(ben, identityOf(2, "ben again")))
	_, identities, err = f.repo.PeerIdentities(direct, anna)
	f.must(err)
	f.equal("only the public parts, the newest first", identities, []models.CrewPublicIdentity{{Version: 2, Public: "public ben again"}, {Version: 1, Public: "public ben"}})
	_, _, err = f.repo.PeerIdentities(direct, f.users["eva"])
	f.wants(err, ErrCrewNotFound)
	_, _, err = f.repo.PeerIdentities(f.channel("anna", true), anna)
	f.wants(err, ErrCrewNotFound)
	has := func(id string) bool {
		t.Helper()
		has, err := f.repo.HasKeys(id)
		f.must(err)
		return has
	}
	f.equal("has keys", []bool{has(ben), has(anna)}, []bool{true, false})

	partners := func() []string {
		t.Helper()
		ids, err := f.repo.KeyPartners(ben)
		f.must(err)
		return ids
	}
	f.equal("nobody has written yet, so Anna's empty channel stays her secret", partners(), []string{})
	f.send(direct, "anna", "Hallo")
	f.equal("now", partners(), []string{anna})
}
