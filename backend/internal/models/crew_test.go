package models

import (
	"database/sql"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestCrewIsLockedUntilUnlocked(t *testing.T) {
	SetSuperadmin("Chef")
	defer SetSuperadmin("")
	parse := func(u User) *User { u.ParseModulePermissions(); return &u }

	if parse(User{Username: "anna"}).EffectiveModules().Crew {
		t.Error("an account without saved permissions got Crew")
	}
	saved := sql.NullString{Valid: true, String: `{"weather":true}`}
	if parse(User{Username: "anna", IsAdmin: true, ModulePermissionsRaw: saved}).EffectiveModules().Crew {
		t.Error("an admin got Crew without anybody unlocking it")
	}
	unlocked := sql.NullString{Valid: true, String: `{"crew":true}`}
	if !parse(User{Username: "anna", ModulePermissionsRaw: unlocked, EnabledModulesRaw: saved}).EffectiveModules().Crew {
		t.Error("an unlocked account does not see Crew although it never chose against it")
	}
	if !parse(User{Username: "chef", IsAdmin: true, ModulePermissionsRaw: sql.NullString{Valid: true, String: `{"crew":false}`}}).EffectiveModules().Crew {
		t.Error("the superadmin has no Crew")
	}
}

func TestCrewAtRegistration(t *testing.T) {
	SetSuperadmin("")
	// What is saved at registration, read back as at the next request
	account := func(allowed, enabled ModulePermissions) *User {
		u := User{Username: "anna", ModulePermissions: allowed, EnabledModules: enabled}
		u.ModulePermissionsRaw = sql.NullString{Valid: true, String: u.ModulePermissionsJSON()}
		u.EnabledModulesRaw = sql.NullString{Valid: true, String: u.EnabledModulesJSON()}
		u.ParseModulePermissions()
		return &u
	}

	if !account(SelfRegisterPermissions(), ModulePermissions{Crew: true}).EffectiveModules().Crew {
		t.Error("whoever chose Crew does not have it")
	}
	without := account(SelfRegisterPermissions(), ModulePermissions{Weather: true})
	if without.EffectiveModules().Crew || !without.ModulePermissions.Crew {
		t.Error("whoever left Crew out has it, or cannot turn it on later")
	}

	invited := ModulePermissions{Weather: true, Crew: true}
	if !account(invited, InviteEnabledModules(invited, ModulePermissions{Crew: true})).EffectiveModules().Crew {
		t.Error("an invite with Crew does not bring it")
	}
	if account(invited, InviteEnabledModules(invited, ModulePermissions{Weather: true})).EffectiveModules().Crew {
		t.Error("whoever left Crew out of an invite has it")
	}
	narrow := ModulePermissions{Weather: true}
	if account(narrow, InviteEnabledModules(narrow, ModulePermissions{Weather: true, Crew: true})).EffectiveModules().Crew {
		t.Error("an invite without Crew brings it")
	}
}

func TestIsSuperadmin(t *testing.T) {
	defer SetSuperadmin("")
	chef := &User{Username: "Chef", IsAdmin: true}
	SetSuperadmin("")
	if chef.IsSuperadmin() || (&User{IsAdmin: true}).IsSuperadmin() {
		t.Error("without the setting somebody is superadmin")
	}
	SetSuperadmin(" chef ")
	if !chef.IsSuperadmin() {
		t.Error("the named admin is not superadmin")
	}
	if (&User{Username: "Chef"}).IsSuperadmin() {
		t.Error("the name alone is enough, a new account with it would read everything")
	}
	if (&User{Username: "Anna", IsAdmin: true}).IsSuperadmin() || (*User)(nil).IsSuperadmin() {
		t.Error("another account is superadmin")
	}
}

func TestCrewRoles(t *testing.T) {
	group, direct := CrewChannel{ID: "c", OwnerID: "ben"}, CrewChannel{ID: "d", Kind: CrewKindDirect}
	for role, want := range map[string]bool{CrewRoleOwner: true, CrewRoleMod: true, CrewRoleMember: false, "": false} {
		if got := CrewManages(group, "anna", role); got != want {
			t.Errorf("%q manages: %v", role, got)
		}
		if !CrewManages(group, "ben", role) {
			t.Errorf("%q: whoever has made the channel lost it", role)
		}
		if CrewManages(direct, "anna", role) || CrewManages(direct, "", role) {
			t.Error("somebody runs a conversation between two people")
		}
	}
	may := map[[2]string]bool{
		{CrewRoleOwner, CrewRoleMod}: true, {CrewRoleOwner, CrewRoleMember}: true, {CrewRoleMod, CrewRoleMember}: true,
	}
	roles := []string{CrewRoleOwner, CrewRoleMod, CrewRoleMember, ""}
	for _, actor := range roles {
		for _, target := range roles[:3] {
			if got := CrewMayRemove(actor, target); got != may[[2]string{actor, target}] {
				t.Errorf("%q removes %q: %v", actor, target, got)
			}
		}
	}
}

func TestCrewMentioned(t *testing.T) {
	members := []CrewMember{{UserID: "1", Username: "Anna"}, {UserID: "2", Username: "ben_93"}, {UserID: "3", Username: "Max"}}
	for body, want := range map[string][]string{
		"@anna schau mal":             {"1"},
		"Danke, @Anna. Und @ben_93!":  {"1", "2"},
		"@max @MAX @Max":              {"3"},
		"mail an kontakt@anna.de":     {},
		"@annabell ist jemand anders": {},
		"@ allein":                    {},
		"(@max)":                      {"3"},
		"@max_":                       {"3"},
	} {
		if got := CrewMentioned(body, members); !reflect.DeepEqual(got, want) {
			t.Errorf("%q: got %v, want %v", body, got, want)
		}
	}
}

func TestCleanCrewText(t *testing.T) {
	if line, ok := CleanCrewLine("  Haus \n und\tHof\x00 ", 20); !ok || line != "Haus und Hof" {
		t.Errorf("line %q %v", line, ok)
	}
	if _, ok := CleanCrewLine(strings.Repeat("ä", 61), CrewMaxName); ok {
		t.Error("a name that is too long passes")
	}
	if _, ok := CleanCrewLine(strings.Repeat("ä", 60), CrewMaxName); !ok {
		t.Error("letters are counted as bytes")
	}
	if body, ok := CleanCrewBody("\n  eins\r\n\n\tzwei\x07 \n"); !ok || body != "eins\n\n\tzwei" {
		t.Errorf("body %q %v", body, ok)
	}
	if _, ok := CleanCrewBody(strings.Repeat("x", CrewMaxBody+1)); ok {
		t.Error("a message that is too long passes")
	}
	if got := CrewPreview("eins\nzwei   drei", 9); got != "eins zwe…" {
		t.Errorf("preview %q", got)
	}
}

func TestCrewPairIsTheSameForBoth(t *testing.T) {
	if CrewPair("b", "a") != CrewPair("a", "b") || CrewPair("a", "b") == CrewPair("a", "c") {
		t.Error("two people would share no or a wrong conversation")
	}
}

func TestCrewTalks(t *testing.T) {
	if !CrewTalks(CrewKindDirect) || !CrewTalks(CrewKindVoice) || CrewTalks(CrewKindText) {
		t.Error("wrong channels for a call")
	}
}

func TestCleanCrewFileName(t *testing.T) {
	long := strings.Repeat("a", 200)
	for name, want := range map[string]string{
		"Rechnung März.pdf":          "Rechnung März.pdf",
		`C:\Users\anna\plan.docx`:    "plan.docx",
		"../../etc/passwd":           "passwd",
		"Rechnung\u202Efdp.exe":      "Rechnungfdp.exe", // shown as "Rechnungexe.pdf" before
		"a\r\nSet-Cookie: x.txt":     "aSet-Cookie: x.txt",
		"  viele   Leerzeichen .txt": "viele Leerzeichen .txt",
		"":                           "Datei",
		"/":                          "Datei",
		"...":                        "Datei",
		".env":                       ".env",
		long + ".pdf":                long[:115] + "….pdf",
	} {
		if got := CleanCrewFileName(name); got != want {
			t.Errorf("%q: %q, want %q", name, got, want)
		}
	}
	if n := len([]rune(CleanCrewFileName(long + ".pdf"))); n != CrewMaxFileName {
		t.Errorf("%d characters", n)
	}
}

func TestCrewFileMimeGoesByTheContent(t *testing.T) {
	for head, want := range map[string]string{
		"%PDF-1.7\n%":           CrewMimePDF,
		"<html><script>":        CrewMimeFile,
		"<svg xmlns=\"http://w": CrewMimeFile,
		"":                      CrewMimeFile,
		" %PDF-1.7":             CrewMimeFile,
	} {
		if got := CrewFileMime([]byte(head)); got != want {
			t.Errorf("%q: %s", head, got)
		}
	}
}

func TestCrewDigest(t *testing.T) {
	at := func(minute int) NullTime {
		return NullTime{sql.NullTime{Valid: true, Time: time.Date(2026, 12, 28, 12, minute, 0, 0, time.UTC)}}
	}
	digest := CrewDigestOf([]CrewChannelView{
		{ID: "news", Member: true, Notify: CrewNotifyMentions, Unread: 40, LastMessageAt: at(50)},
		{ID: "read", Member: true, Notify: CrewNotifyAll, LastMessageAt: at(59)},
		{ID: "anna", Kind: CrewKindDirect, Member: true, Notify: CrewNotifyAll, Unread: 1, LastMessageAt: at(1)},
		{ID: "called", Member: true, Notify: CrewNotifyAll, Unread: 3, Mentions: 1, LastMessageAt: at(2)},
		{ID: "muted", Member: true, Notify: CrewNotifyNone, Unread: 500, Mentions: 7, LastMessageAt: at(58)},
		{ID: "empty", Member: true, Notify: CrewNotifyAll},
		{ID: "closed", Kind: CrewKindDirect, Member: true, Closed: true, Notify: CrewNotifyAll, LastMessageAt: at(57)},
		{ID: "others", Unread: 9, LastMessageAt: at(56)},
	}, 5)
	ids := []string{}
	for _, chat := range digest.Chats {
		ids = append(ids, chat.ID)
	}
	if want := []string{"called", "anna", "news", "read", "muted"}; !reflect.DeepEqual(ids, want) {
		t.Errorf("chats %v, want %v", ids, want)
	}
	if digest.Unread != 44 || digest.Mentions != 1 || digest.Busy != 3 || digest.Member != 6 {
		t.Errorf("%+v", digest)
	}
	if none := CrewDigestOf(nil, 3); none.Chats == nil || none.Talks == nil || none.Member != 0 {
		t.Errorf("an account without channels: %+v", none)
	}
}
