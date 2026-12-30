package repository

import (
	"strings"
	"testing"

	"golang.org/x/crypto/bcrypt"

	"fulmio/backend/internal/models"
)

const testSecret = "ein Geheimnis nur für diese Tests, lang genug"

func testVault(t *testing.T, secret string) *PasswordVault {
	t.Helper()
	vault, err := NewPasswordVault(secret)
	if err != nil {
		t.Fatal(err)
	}
	return vault
}

func TestPasswordVault(t *testing.T) {
	if vault, err := NewPasswordVault(" "); vault != nil || err != nil {
		t.Error("no secret is no vault")
	}
	if _, err := NewPasswordVault("kurz"); err != ErrVaultWeak {
		t.Errorf("a short secret: %v", err)
	}
	none, vault := testVault(t, ""), testVault(t, testSecret)
	sealed, err := vault.Seal("anna", "password", "$2a$10$hash")
	if err != nil || !strings.HasPrefix(sealed, vaultForm) || strings.Contains(sealed, "hash") {
		t.Fatalf("%q %v", sealed, err)
	}
	if again, _ := vault.Seal("anna", "password", "$2a$10$hash"); again == sealed {
		t.Error("the same text looks the same twice")
	}
	if open, err := vault.Open("anna", "password", sealed); open != "$2a$10$hash" || err != nil {
		t.Errorf("%q %v", open, err)
	}
	for name, try := range map[string]func() (string, error){
		"for somebody else":   func() (string, error) { return vault.Open("ben", "password", sealed) },
		"as something else":   func() (string, error) { return vault.Open("anna", "slot", sealed) },
		"without the secret":  func() (string, error) { return none.Open("anna", "password", sealed) },
		"with another secret": func() (string, error) { return testVault(t, testSecret+"!").Open("anna", "password", sealed) },
		"cut off":             func() (string, error) { return vault.Open("anna", "password", sealed[:8]) },
	} {
		if open, err := try(); err != ErrVaultShut || open != "" {
			t.Errorf("%s: %q %v", name, open, err)
		}
	}
	// From before there was a secret, and nothing at all
	if open, err := vault.Open("anna", "password", "$2a$10$hash"); open != "$2a$10$hash" || err != nil {
		t.Errorf("%q %v", open, err)
	}
	if sealed, _ := vault.Seal("anna", "slot", ""); sealed != "" {
		t.Error("nothing has to stay nothing, that is how a missing slot looks")
	}
}

// oldAccount is somebody from before December 30, 2026, with a password that the server has seen
func (f *crewFixture) oldAccount(users *UserRepository, name, password string) (reload func() *models.User) {
	f.T.Helper()
	f.forgetKeys()
	f.must(NewPushRepository(f.repo.db).EnsureSchema()) // a new password also ends push
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.MinCost+6)
	f.must(err)
	_, err = f.repo.db.Exec(`UPDATE users SET password = ? WHERE id = ?`, string(hash), f.users[name])
	f.must(err)
	return func() *models.User {
		f.T.Helper()
		user, err := users.GetUserByID(f.users[name])
		f.must(err)
		return user
	}
}

func TestCrewAccountPasswords(t *testing.T) {
	for _, secret := range []string{"", testSecret} {
		t.Run("secret "+secret, func(t *testing.T) {
			f := crewTest(t, "anna")
			users := &UserRepository{db: f.repo.db}
			users.UseVault(testVault(t, secret))
			anna := f.oldAccount(users, "anna", "altes Passwort")
			f.must(users.EnsureSchema())
			f.must(users.EnsureSchema())
			f.equal("sealed", strings.HasPrefix(anna().Password, vaultForm), secret != "")
			knows := func(proof string) bool {
				t.Helper()
				ok, err := users.Knows(anna(), proof)
				f.must(err)
				return ok
			}
			typed := func(password string) bool {
				t.Helper()
				ok, err := users.KnowsPassword(anna(), password)
				f.must(err)
				return ok
			}

			// The device calculates the same hash with the salt, the password stays there
			salt, err := users.OldSalt(anna())
			f.must(err)
			hash, err := users.vault.Open(anna().ID, vaultPassword, anna().Password)
			f.must(err)
			f.equal("only the salt goes out", []any{len(salt), strings.HasPrefix(hash, salt)}, []any{29, true})
			f.equal("old account", []any{knows(hash), knows(salt), knows(""), typed("altes Passwort"), typed("falsch")}, []any{true, false, false, true, false})

			next := models.SignIn{Salt: "AAECAwQFBgcICQoLDA0ODw=="}
			next.Proof, err = models.SignInProof("altes Passwort", next.Salt)
			f.must(err)
			before := anna()
			f.must(users.Renew(before, next))
			f.equal("sessions go on", anna().TokenVersion, before.TokenVersion)
			f.equal("renewed", []any{knows(next.Proof), knows(hash), typed("altes Passwort"), typed("falsch")}, []any{true, false, true, false})
			salt, err = users.OldSalt(anna())
			f.must(err)
			f.equal("nothing old is left", salt, "")

			// Somebody was faster with a new password: what was read before does not overwrite it
			f.must(users.ReplacePassword(before.ID, models.SignIn{Salt: next.Salt, Proof: "neu"}, nil))
			f.must(users.Renew(before, next))
			f.equal("the new one stays", []any{knows("neu"), knows(next.Proof)}, []any{true, false})
		})
	}
}

func TestCrewAccountOtherSecret(t *testing.T) {
	f := crewTest(t, "anna")
	users := &UserRepository{db: f.repo.db}
	users.UseVault(testVault(t, testSecret))
	anna := f.oldAccount(users, "anna", "altes Passwort")
	id := anna().ID
	f.must(users.EnsureSchema())
	f.must(users.PutKey(id, "", testKey(""), "code"))

	// The server says that something is wrong instead of telling everybody that their password is
	users.UseVault(testVault(t, "ein anderes Geheimnis, auch lang genug"))
	f.must(users.EnsureSchema())
	_, err := users.Knows(anna(), "x")
	f.wants(err, ErrVaultShut)
	_, err = users.OldSalt(anna())
	f.wants(err, ErrVaultShut)
	keys, err := users.Keys(id)
	f.must(err)
	f.equal("the code still opens it", []any{keys.Key.Password == nil, *keys.Key.Recovery}, []any{true, *testKey("").Recovery})
	next := models.SignIn{Salt: "salt", Proof: "neu"}
	f.must(users.ResetPassword(id, next, anna().RecoveryCodeHash, "neuer code", testKey("")))
	ok, err := users.Knows(anna(), "neu")
	f.must(err)
	f.equal("and brings the account back", ok, true)
}

func TestCrewAccountKey(t *testing.T) {
	f := crewTest(t, "anna", "ben")
	users := &UserRepository{db: f.repo.db}
	users.UseVault(testVault(t, testSecret))
	f.must(users.EnsureSchema())
	anna := f.oldAccount(users, "anna", "x")
	id := anna().ID
	kept := func() models.KeysAnswer {
		t.Helper()
		keys, err := users.Keys(id)
		f.must(err)
		return keys
	}
	// What is there of the slots: password, code
	has := func() [2]bool { return [2]bool{kept().Key.Password != nil, kept().Key.Recovery != nil} }
	opens := func(code string) bool {
		return bcrypt.CompareHashAndPassword([]byte(anna().RecoveryCodeHash), []byte(code)) == nil
	}
	f.equal("nothing yet", kept(), models.KeysAnswer{})

	// Keys of Crew from before must not be forgotten over a new account key
	old := identityOf(1, "alt")
	_, err := f.repo.db.Exec(`INSERT INTO crew_identities (user_id, version, public_key, secret, recovery, created_at) VALUES (?, 1, ?, '{}', '{}', NOW())`, id, old.Public)
	f.must(err)
	f.equal("only in Crew", kept(), models.KeysAnswer{CrewOnly: true})

	first := testKey("")
	first.Recovery = nil
	f.must(users.PutKey(id, "", first, ""))
	f.wants(users.PutKey(id, "", testKey("anderes Gerät"), "code"), ErrKeysMoved)
	f.equal("the first one", []any{*kept().Key.Password, has(), anna().RecoveryCodeHash}, []any{*first.Password, [2]bool{true, false}, ""})
	var stored string
	f.must(f.repo.db.Get(&stored, `SELECT CONCAT(password_slot, proof_hash) FROM account_keys WHERE user_id = ?`, id))
	f.equal("a copy of the database shows neither", strings.Contains(stored, "password ") || strings.Contains(stored, first.Proof), false)

	// A code for account and messages
	shown := first.KeyShown
	f.wants(users.SetCode(id, "code", &models.KeyShown{ID: shown.ID, Proof: "geraten"}, testKey("").Recovery), ErrKeysMoved)
	f.equal("nothing half done", opens("code"), false)
	f.must(users.SetCode(id, "code", &shown, testKey("").Recovery))
	f.equal("both", []any{opens("code"), has()}, []any{true, [2]bool{true, true}})
	f.must(users.SetCode(id, "nur Konto", nil, nil))
	f.equal("the one before opens nothing any more", []any{opens("nur Konto"), opens("code"), has()}, []any{true, false, [2]bool{true, false}})
	f.must(users.SetCode(id, "code", &shown, testKey("").Recovery))

	// An admin sets a password: a device that has the key brings it back
	next := models.SignIn{Salt: "salt", Proof: "neu"}
	f.must(users.ReplacePassword(id, next, nil))
	f.equal("only the code", has(), [2]bool{false, true})
	f.wants(users.Rewrap(id, models.KeyShown{ID: shown.ID, Proof: "geraten"}, first.Password), ErrKeysMoved)
	f.must(users.Rewrap(id, shown, first.Password))
	f.equal("back", has(), [2]bool{true, true})

	// A new password with the key in hand
	version := anna().TokenVersion
	f.wants(users.ReplacePassword(id, next, testKey("fremd")), ErrKeysMoved)
	f.equal("nothing half done", anna().TokenVersion, version)
	f.must(users.ReplacePassword(id, next, first))
	f.equal("all at once", []any{anna().TokenVersion, has()}, []any{version + 1, [2]bool{true, true}})

	// Forgotten: with the code, and twice at the same time only once
	hash := anna().RecoveryCodeHash
	f.must(users.ResetPassword(id, next, hash, "zweiter", testKey("")))
	f.wants(users.ResetPassword(id, next, hash, "dritter", testKey("")), ErrCodeUsed)
	f.equal("the next code", []any{opens("zweiter"), has()}, []any{true, [2]bool{true, true}})
	f.wants(users.ResetPassword(id, next, anna().RecoveryCodeHash, "dritter", testKey("fremd")), ErrKeysMoved)
	f.equal("the code still counts", opens("zweiter"), true)
	f.must(users.ResetPassword(id, next, anna().RecoveryCodeHash, "dritter", nil))
	f.equal("the key waits for a device", has(), [2]bool{false, false})

	// Begins anew
	f.wants(users.PutKey(id, "", testKey("neu"), "vierter"), ErrKeysMoved)
	f.must(users.PutKey(id, shown.ID, testKey("neu"), "vierter"))
	f.equal("another key", []any{kept().Key.ID, opens("vierter"), has()}, []any{testKey("neu").ID, true, [2]bool{true, true}})

	// Without a key before, a reset brings the first one
	ben := f.users["ben"]
	f.must(users.ResetPassword(ben, next, "", "code", testKey("ben")))
	keys, err := users.Keys(ben)
	f.must(err)
	f.equal("Ben", keys.Key.ID, testKey("ben").ID)
}

func TestCrewAccountRegister(t *testing.T) {
	f := crewTest(t, "anna")
	users := NewUserRepository(f.repo.db)
	name := "neu_" + f.users["anna"][:8]
	register := func() (*models.User, error) {
		return users.CreateUserSelfRegister(name, models.SignIn{Salt: "salt", Proof: "proof"}, "code", testKey(""), "de", models.ModulePermissions{}, models.ModulePermissions{})
	}
	user, err := register()
	f.must(err)
	t.Cleanup(func() {
		for _, query := range []string{`DELETE FROM account_keys WHERE user_id = ?`, `DELETE FROM users WHERE id = ?`} {
			f.repo.db.Exec(query, user.ID)
		}
	})
	keys, err := users.Keys(user.ID)
	f.must(err)
	stored, err := users.GetUserByUsername(name)
	f.must(err)
	ok, err := users.Knows(stored, "proof")
	f.must(err)
	f.equal("signs in, opens, and has a code", []any{ok, keys.Key.ID, bcrypt.CompareHashAndPassword([]byte(stored.RecoveryCodeHash), []byte("code")) == nil}, []any{true, testKey("").ID, true})
	_, err = register()
	f.wants(err, ErrUsernameTaken)
}
