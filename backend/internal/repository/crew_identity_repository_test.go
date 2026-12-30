package repository

import (
	"encoding/hex"
	"errors"
	"sync"
	"testing"

	"fulmio/backend/internal/models"
)

func identityOf(version int, mark string) models.CrewIdentity {
	return models.CrewIdentity{CrewPublicIdentity: models.CrewPublicIdentity{Version: version, Public: "public " + mark}, Secret: models.CrewSealed{IV: "iv " + mark, CT: "secret " + mark}, KeyID: testKey("").ID}
}

// testKey is an account key as a device sends it, another one for every mark.
func testKey(mark string) *models.AccountKey {
	id := hex.EncodeToString([]byte((mark + "0123456789abcdef")[:16]))
	return &models.AccountKey{KeyShown: models.KeyShown{ID: id, Proof: "proof " + mark}, Password: &models.KeySlot{IV: "iv", WK: "password " + mark}, Recovery: &models.KeySlot{IV: "iv", WK: "recovery " + mark}}
}

// addIdentity comes from a device that has the account key, and makes one if there is none.
func (f *crewFixture) addIdentity(userID string, identity models.CrewIdentity) error {
	f.T.Helper()
	key := testKey("")
	if err := (&UserRepository{db: f.repo.db}).PutKey(userID, "", key, ""); err != nil && !errors.Is(err, ErrKeysMoved) {
		f.Fatal(err)
	}
	return f.repo.AddIdentity(userID, identity, key.Proof)
}

// forgets the keys again, deleting an account does it through accountColumns
func (f *crewFixture) forgetKeys() {
	f.Cleanup(func() {
		for _, id := range f.users {
			f.repo.db.Exec(`DELETE FROM crew_identities WHERE user_id = ?`, id)
			f.repo.db.Exec(`DELETE FROM account_keys WHERE user_id = ?`, id)
		}
	})
}

func TestCrewIdentity(t *testing.T) {
	f := crewTest(t, "anna")
	f.forgetKeys()
	anna := f.users["anna"]
	users := &UserRepository{db: f.repo.db}
	none, account, err := f.repo.Identity(anna)
	f.must(err)
	f.equal("none yet", []any{none == nil, account}, []any{true, ""})

	first, second := identityOf(1, "a"), identityOf(2, "b")
	f.wants(f.repo.AddIdentity(anna, first, "proof "), ErrCrewKeysMoved)
	f.wants(f.addIdentity(anna, second), ErrCrewKeysMoved)
	f.must(f.addIdentity(anna, first))
	f.wants(f.addIdentity(anna, identityOf(1, "another device")), ErrCrewKeysMoved)
	got, account, err := f.repo.Identity(anna)
	f.must(err)
	f.equal("as it was sent", []any{got.CrewPublicIdentity, got.Secret, got.KeyID, account}, []any{first.CrewPublicIdentity, first.Secret, testKey("").ID, testKey("").ID})

	// A stolen session knows all of this but not the key
	f.wants(f.repo.AddIdentity(anna, second, "geraten"), ErrCrewKeysMoved)

	// A device knew earlier ones. Of two that find out at the same time one has to look again.
	more := first
	more.Secret = models.CrewSealed{IV: "iv neu", CT: "mehr"}
	f.wants(f.repo.SetSecret(anna, more, first.Secret.IV, "geraten"), ErrCrewKeysMoved)
	f.must(f.repo.SetSecret(anna, more, first.Secret.IV, "proof "))
	f.wants(f.repo.SetSecret(anna, more, first.Secret.IV, "proof "), ErrCrewKeysMoved)
	other := more
	other.Public = "public untergeschoben"
	f.wants(f.repo.SetSecret(anna, other, more.Secret.IV, "proof "), ErrCrewKeysMoved)
	got, _, err = f.repo.Identity(anna)
	f.must(err)
	f.equal("the new secret of the same keys", []any{got.Secret, got.Public}, []any{more.Secret, first.Public})

	// Another account key: a device with the one from before changes nothing any more
	f.must(users.PutKey(anna, testKey("").ID, testKey("neu"), ""))
	f.wants(f.repo.AddIdentity(anna, second, "proof "), ErrCrewKeysMoved)
	second.KeyID = testKey("neu").ID
	f.must(f.repo.AddIdentity(anna, second, "proof neu"))
	var kept int
	f.must(f.repo.db.Get(&kept, `SELECT COUNT(*) FROM crew_identities WHERE user_id = ?`, anna))
	f.equal("the old public key is still there for old messages", kept, 2)
	var secrets int
	f.must(f.repo.db.Get(&secrets, `SELECT COUNT(*) FROM crew_identities WHERE user_id = ? AND CONCAT(secret, recovery) <> ''`, anna))
	f.equal("an old key opens nothing, not even with a copy of the database", secrets, 1)
}

func TestCrewIdentityOnlyOneIsFirst(t *testing.T) {
	f := crewTest(t, "anna")
	f.forgetKeys()
	var wg sync.WaitGroup
	results := make(chan error, 8)
	for range cap(results) {
		wg.Go(func() { results <- f.addIdentity(f.users["anna"], identityOf(1, "x")) })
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
				if err := f.addIdentity(id, identityOf(version+1, name)); err != nil {
					t.Errorf("%s: %v", name, err)
				}
			})
		}
		wg.Wait()
	}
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
	f.must(f.addIdentity(ben, identityOf(1, "ben")))
	f.must(f.addIdentity(ben, identityOf(2, "ben again")))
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
