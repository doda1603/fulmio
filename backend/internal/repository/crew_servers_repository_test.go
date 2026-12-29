package repository

import (
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"fulmio/backend/internal/models"
)

func (f *crewFixture) in(server string) map[string]string {
	f.Helper()
	members, err := f.repo.ServerMembers(server)
	f.must(err)
	roles := map[string]string{}
	for _, m := range members {
		for name, id := range f.users {
			if id == m.UserID {
				roles[name] = m.Role
			}
		}
	}
	return roles
}

func (f *crewFixture) lines(channel string) []string {
	f.Helper()
	lines := []string{}
	f.must(f.repo.db.Select(&lines, `SELECT CONCAT(SUBSTRING_INDEX(u.username, '_', 1), ' ', m.body) FROM crew_messages m JOIN users u ON u.id = m.author_id
		WHERE m.channel_id = ? AND m.author_kind = 'system' ORDER BY m.id`, channel))
	return lines
}

func TestCrewServerBegins(t *testing.T) {
	f := crewTest(t, "anna", "ben")
	server, first, err := f.repo.CreateServer(f.users["anna"], "Familie", 1)
	f.must(err)
	_, _, err = f.repo.CreateServer(f.users["anna"], "Noch einer", 1)
	f.wants(err, ErrCrewTooManyServers)
	view := f.view(first, "anna")
	f.equal("begins with an open channel", []any{view.Name, view.IsPublic, view.Manages, view.ServerID, view.ServerName}, []any{"allgemein", true, true, server, "Familie"})
	servers, err := f.repo.ServersFor(f.users["anna"])
	f.must(err)
	f.equal("list", []any{len(servers), servers[0].Role, servers[0].MemberCount}, []any{1, "owner", 1})
	f.wants(f.repo.RenameServer(server, f.users["ben"], "x"), ErrCrewNotFound)
	_, err = f.repo.CreateChannel(server, f.users["ben"], models.CrewKindText, "x", "", true, 20)
	f.wants(err, ErrCrewNotFound)
	_, err = f.repo.CreateInvite(server, f.users["ben"])
	f.wants(err, ErrCrewNotFound)
}

func TestCrewInvitesIntoAServer(t *testing.T) {
	f := crewTest(t, "anna", "ben", "eva", "max")
	server, first, err := f.repo.CreateServer(f.users["anna"], "Familie", 1)
	f.must(err)
	secret, err := f.repo.CreateChannel(server, f.users["anna"], models.CrewKindText, "geschenke", "", false, 20)
	f.must(err)
	f.send(first, "anna", "Willkommen")

	old, err := f.repo.CreateInvite(server, f.users["anna"])
	f.must(err)
	link, err := f.repo.CreateInvite(server, f.users["anna"])
	f.must(err)
	_, err = f.repo.JoinByInvite(old.Code, f.users["ben"])
	f.wants(err, ErrCrewNotFound)
	info, err := f.repo.InviteInfo(link.Code, f.users["ben"])
	f.must(err)
	f.equal("what the link tells", []any{info.Name, strings.HasPrefix(info.ByName, "anna_"), info.MemberCount, info.Member}, []any{"Familie", true, 1, false})
	arrival, err := f.repo.JoinByInvite(link.Code, f.users["ben"])
	f.must(err)
	f.equal("begins in the open channel", arrival, CrewArrival{ServerID: server, ChannelID: first, Fresh: true})
	arrival, err = f.repo.JoinByInvite(link.Code, f.users["ben"])
	f.must(err)
	f.equal("a second time", []any{arrival.ChannelID, arrival.Fresh}, []any{first, false})
	f.equal("Ben is told once", f.lines(first), []string{"ben joined"})
	f.equal("reads what was there, and none of it is new", []any{f.reads(first, "ben"), f.view(first, "ben").Unread}, []any{[]string{"Willkommen"}, 0})
	_, err = f.repo.Access(secret, f.users["ben"])
	f.wants(err, ErrCrewNotFound)

	// By name: only who leads asks, and nobody is in before they have agreed
	_, _, err = f.repo.Invite(server, f.users["ben"], f.users["eva"], "eva")
	f.wants(err, ErrCrewForbidden)
	fresh, member, err := f.repo.Invite(server, f.users["anna"], f.users["eva"], "eva")
	f.must(err)
	f.equal("asked", []bool{fresh, member}, []bool{true, false})
	fresh, _, err = f.repo.Invite(server, f.users["anna"], f.users["eva"], "eva")
	f.must(err)
	f.equal("asked twice", fresh, false)
	_, member, err = f.repo.Invite(server, f.users["anna"], f.users["ben"], "ben")
	f.must(err)
	f.equal("Ben is in already", member, true)
	_, err = f.repo.Access(first, f.users["eva"])
	f.wants(err, ErrCrewNotFound)
	open, err := f.repo.Invitations(f.users["eva"])
	f.must(err)
	f.equal("Eva sees it", []any{len(open), open[0].Name}, []any{1, "Familie"})
	_, err = f.repo.AnswerInvitation(server, f.users["max"], true)
	f.wants(err, ErrCrewNotFound)
	_, err = f.repo.AnswerInvitation(server, f.users["eva"], false)
	f.must(err)
	f.equal("Eva said no", f.in(server), map[string]string{"anna": "owner", "ben": "member"})

	// Nobody learns that she declined, or that there is no such account
	fresh, _, err = f.repo.Invite(server, f.users["anna"], "", "gibt_es_nicht")
	f.must(err)
	f.equal("asked nobody", fresh, true)
	fresh, _, err = f.repo.Invite(server, f.users["anna"], "", "Gibt_Es_Nicht")
	f.must(err)
	f.equal("asked nobody twice", fresh, false)
	invited, err := f.repo.Invited(server)
	f.must(err)
	f.equal("both wait", []string{invited[0].Username, invited[1].Username}, []string{"eva", "gibt_es_nicht"})
	for _, person := range invited {
		if slices.Contains([]string{f.users["eva"], ""}, person.UserID) || len(person.UserID) != 36 {
			t.Errorf("the id tells who exists: %+v", person)
		}
	}
	_, err = f.repo.Uninvite(server, f.users["ben"], invited[0].UserID)
	f.wants(err, ErrCrewForbidden)
	take := func() string {
		t.Helper()
		invited, err := f.repo.Invited(server)
		f.must(err)
		who, err := f.repo.Uninvite(server, f.users["anna"], invited[0].UserID)
		f.must(err)
		return who
	}
	take()
	_, _, err = f.repo.Invite(server, f.users["anna"], f.users["eva"], "eva")
	f.must(err)
	f.equal("Eva had it", take(), f.users["eva"])
	_, err = f.repo.AnswerInvitation(server, f.users["eva"], true)
	f.wants(err, ErrCrewNotFound)
	_, _, err = f.repo.Invite(server, f.users["anna"], f.users["eva"], "eva")
	f.must(err)
	_, err = f.repo.AnswerInvitation(server, f.users["eva"], true)
	f.must(err)
	f.equal("Eva said yes", f.reads(first, "eva"), []string{"Willkommen"})

	_, err = f.repo.db.Exec(`UPDATE crew_servers SET invite_expires_at = ? WHERE id = ?`, time.Now().Add(-time.Minute), server)
	f.must(err)
	_, err = f.repo.JoinByInvite(link.Code, f.users["max"])
	f.wants(err, ErrCrewNotFound)
	shown, err := f.repo.InviteLink(server, time.Now())
	f.must(err)
	f.equal("an old link is not shown", shown.Code, "")
	link, err = f.repo.CreateInvite(server, f.users["anna"])
	f.must(err)
	f.must(f.repo.RevokeInvite(server, f.users["anna"]))
	_, err = f.repo.JoinByInvite(link.Code, f.users["max"])
	f.wants(err, ErrCrewNotFound)
}

func TestCrewRolesInAServer(t *testing.T) {
	f := crewTest(t, "anna", "ben", "eva", "max")
	server := f.home("anna")
	anna, ben, eva, max := f.users["anna"], f.users["ben"], f.users["eva"], f.users["max"]
	f.wants(f.repo.SetRole(server, ben, eva, models.CrewRoleMod), ErrCrewForbidden)
	f.wants(f.repo.SetRole(server, anna, anna, models.CrewRoleMember), ErrCrewSelf)
	_, err := f.repo.CreateChannel(server, ben, models.CrewKindText, "x", "", true, 20)
	f.wants(err, ErrCrewForbidden)
	f.must(f.repo.SetRole(server, anna, ben, models.CrewRoleMod))

	// A moderator makes channels and runs the open ones, not the private ones of others
	plan, err := f.repo.CreateChannel(server, ben, models.CrewKindText, "plan", "", true, 20)
	f.must(err)
	mine, err := f.repo.CreateChannel(server, anna, models.CrewKindText, "geheim", "", false, 20)
	f.must(err)
	bens, err := f.repo.CreateChannel(server, ben, models.CrewKindText, "bens", "", false, 20)
	f.must(err)
	said := f.send(plan, "eva", "Hallo")
	f.must(f.repo.RenameChannel(plan, anna, "Plan", ""))
	_, err = f.repo.Delete(said.Message.ID, max)
	f.wants(err, ErrCrewForbidden)
	_, err = f.repo.Delete(said.Message.ID, ben)
	f.must(err)
	f.wants(f.repo.RenameChannel(mine, ben, "x", ""), ErrCrewNotFound)
	f.wants(f.repo.RenameChannel(bens, anna, "x", ""), ErrCrewNotFound)
	_, err = f.repo.Access(bens, anna)
	f.wants(err, ErrCrewNotFound)
	f.wants(f.repo.RenameServer(server, ben, "x"), ErrCrewForbidden)

	// Nobody is taken out of an open channel, and in a private one the owner of the server stays
	f.wants(f.repo.RemoveMember(plan, ben, eva), ErrCrewOpenChannel)
	_, err = f.repo.Leave(plan, eva)
	f.wants(err, ErrCrewOpenChannel)
	for _, user := range []string{anna, eva} {
		_, err = f.repo.AddMember(bens, ben, user)
		f.must(err)
	}
	f.wants(f.repo.RemoveMember(bens, ben, anna), ErrCrewForbidden)
	f.wants(f.repo.RemoveMember(bens, eva, max), ErrCrewForbidden)
	f.must(f.repo.RemoveMember(bens, ben, eva))
	_, err = f.repo.Access(bens, eva)
	f.wants(err, ErrCrewNotFound)

	// No longer a moderator: the open channel goes to the owner, the private one stays
	f.must(f.repo.SetRole(server, anna, ben, models.CrewRoleMember))
	f.equal("who runs what", []bool{f.view(plan, "ben").Manages, f.view(bens, "ben").Manages, f.view(plan, "anna").OwnerID == anna}, []bool{false, true, true})

	// Handing it over
	f.must(f.repo.SetRole(server, anna, eva, models.CrewRoleOwner))
	f.equal("roles", f.in(server), map[string]string{"anna": "mod", "ben": "member", "eva": "owner", "max": "member"})
	f.wants(f.repo.SetRole(server, anna, ben, models.CrewRoleMod), ErrCrewForbidden)
	_, err = f.repo.RemoveFromServer(server, anna, eva)
	f.wants(err, ErrCrewForbidden)
	_, err = f.repo.RemoveFromServer(server, ben, max)
	f.wants(err, ErrCrewForbidden)
}

func TestCrewRemovedFromAServer(t *testing.T) {
	f := crewTest(t, "anna", "ben", "eva")
	server := f.home("anna")
	open, closed := f.channel("anna", true), f.channel("anna", false)
	_, err := f.repo.AddMember(closed, f.users["anna"], f.users["ben"])
	f.must(err)
	link, err := f.repo.CreateInvite(server, f.users["anna"])
	f.must(err)
	mine := f.agent("ben")
	f.role(server, "ben", "mod")
	f.must(f.join(open, "ben", mine))
	f.role(server, "ben", "member")

	parting, err := f.repo.RemoveFromServer(server, f.users["anna"], f.users["ben"])
	f.must(err)
	f.equal("lost", []any{len(parting.Lost), len(parting.Removed)}, []any{3, 0})
	for _, id := range parting.Lost {
		_, err := f.repo.Access(id, f.users["ben"])
		f.wants(err, ErrCrewNotFound)
	}
	f.equal("the few in the private channel are told", f.lines(closed), []string{"ben joined", "ben removed"})
	here, err := f.repo.ChannelAgents(open)
	f.must(err)
	f.equal("his agent goes with him", len(here), 0)
	_, err = f.repo.JoinByInvite(link.Code, f.users["ben"])
	f.wants(err, ErrCrewNotFound)
}

func TestCrewLeavingAServer(t *testing.T) {
	f := crewTest(t, "anna", "ben", "eva")
	server := f.home("anna")
	f.role(server, "eva", "mod")
	open, closed, alone := f.channel("anna", true), f.channel("anna", false), f.channel("anna", false)
	_, err := f.repo.AddMember(closed, f.users["anna"], f.users["ben"])
	f.must(err)
	parting, err := f.repo.LeaveServer(server, f.users["anna"])
	f.must(err)
	f.equal("a channel nobody else is in goes", parting.Removed, []string{alone})
	f.equal("the moderator takes over", f.in(server), map[string]string{"ben": "member", "eva": "owner"})
	f.equal("open ones go to the server, private ones to who is left", []string{f.view(open, "eva").OwnerID, f.view(closed, "ben").OwnerID}, []string{f.users["eva"], f.users["ben"]})
	f.equal("Eva still does not see the private one", f.view(closed, "eva").ID, "")

	_, err = f.repo.LeaveServer(server, f.users["eva"])
	f.must(err)
	parting, err = f.repo.LeaveServer(server, f.users["ben"])
	f.must(err)
	f.equal("the last one takes it along", len(parting.Removed) >= 3, true)
	for _, id := range []string{open, closed} {
		_, err = f.repo.Whole(id)
		f.wants(err, ErrCrewNotFound)
	}
	role, err := f.repo.ServerRole(server, f.users["ben"])
	f.must(err)
	f.equal("gone", role, "")
	delete(f.homes, "anna")
}

// People come and go while channels open, close and are written in. Nobody may
// wait for each other in a circle, and in the end everybody is where they belong.
func TestCrewServerAllAtOnce(t *testing.T) {
	names := []string{"anna", "ben", "eva", "max", "tom", "ida"}
	f := crewTest(t, names...)
	server := f.home("anna")
	channels := []string{f.channel("anna", true), f.channel("anna", false), f.channel("anna", true)}
	var wait sync.WaitGroup
	for _, who := range names[1:] {
		wait.Go(func() {
			for range 6 {
				if _, err := f.repo.LeaveServer(server, f.users[who]); err != nil {
					t.Errorf("%s leaves: %v", who, err)
				}
				link, err := f.repo.InviteLink(server, time.Now())
				if err == nil {
					_, err = f.repo.JoinByInvite(link.Code, f.users[who])
				}
				if err != nil {
					t.Errorf("%s joins: %v", who, err)
				}
			}
		})
	}
	for i, id := range channels {
		wait.Go(func() {
			for n := range 12 {
				if err := f.repo.SetVisibility(id, f.users["anna"], (n+i)%2 == 0, false); err != nil {
					t.Errorf("visibility: %v", err)
				}
				if _, err := f.repo.Send(CrewDraft{ChannelID: id, AuthorID: f.users["anna"], ClientID: uuid.New().String(), Body: "x"}); err != nil {
					t.Errorf("send: %v", err)
				}
			}
		})
	}
	wait.Wait()
	for _, id := range channels {
		f.must(f.repo.SetVisibility(id, f.users["anna"], true, false))
		members, err := f.repo.MemberIDs(id)
		f.must(err)
		f.equal("everybody is in the open channel", len(members), len(names))
	}
}

func TestCrewServerNotify(t *testing.T) {
	f := crewTest(t, "anna", "ben")
	server, open := f.home("anna"), f.channel("anna", true)
	f.equal("loud at first", f.view(open, "ben").Notify, "all")
	f.must(f.repo.SetServerNotify(server, f.users["ben"], "none"))
	later := f.channel("anna", true)
	f.equal("also for what comes later, and only for Ben", []string{f.view(open, "ben").Notify, f.view(later, "ben").Notify, f.view(open, "anna").Notify}, []string{"none", "none", "all"})
}

// Channels from before there were servers.
func TestCrewMovesIntoServers(t *testing.T) {
	f := crewTest(t, "anna", "ben", "eva", "max")
	put := func(owner string, public bool, publicFrom int64, members ...string) string {
		t.Helper()
		id := uuid.New().String()
		_, err := f.repo.db.Exec(`INSERT INTO crew_channels (id, kind, name, is_public, public_from, owner_id, invite_code, invite_expires_at, last_message_id, created_at) VALUES (?, 'text', 'Alt', ?, ?, ?, ?, ?, 90, ?)`,
			id, public, publicFrom, f.users[owner], id[:30], time.Now().Add(time.Hour), time.Now())
		f.must(err)
		for i, who := range append([]string{owner}, members...) {
			_, err := f.repo.db.Exec(`INSERT INTO crew_members (channel_id, user_id, notify, last_read_id, joined_at) VALUES (?, ?, 'none', 5, ?)`, id, f.users[who], time.Now().Add(time.Duration(i)*time.Second))
			f.must(err)
		}
		return id
	}
	open, closed, bens := put("anna", true, 40, "ben"), put("anna", false, 0, "eva"), put("ben", false, 0, "max")
	direct, err := f.repo.OpenDirect(f.users["anna"], f.users["max"])
	f.must(err)
	f.must(f.repo.EnsureSchema())
	f.must(f.repo.EnsureSchema()) // the next start changes nothing any more

	annas := f.view(open, "anna")
	f.equal("one server for the channels of one owner", []any{annas.ServerID == f.view(closed, "anna").ServerID, annas.ServerID == f.view(bens, "ben").ServerID, annas.ServerID != ""}, []any{true, false, true})
	f.equal("its name", strings.HasPrefix(annas.ServerName, "Server von anna_"), true)
	f.equal("who is in it", f.in(annas.ServerID), map[string]string{"anna": "owner", "ben": "member", "eva": "member"})
	f.equal("Ben's", f.in(f.view(bens, "ben").ServerID), map[string]string{"ben": "owner", "max": "member"})
	f.equal("private ones stay closed", []string{f.view(closed, "ben").ID, f.view(bens, "anna").ID, f.view(open, "max").ID}, []string{"", "", ""})
	eva := f.view(open, "eva")
	f.equal("Eva finds the open one, quietly and from where it was open", []any{eva.ID, eva.Notify, eva.Unread, eva.HistoryHidden}, []any{open, "mentions", 0, true})
	access, err := f.repo.Access(open, f.users["eva"])
	f.must(err)
	f.equal("Eva sees from", access.VisibleFrom, int64(40))
	f.equal("nothing changes for who was there", []any{f.view(open, "ben").Notify, f.view(open, "ben").LastReadID}, []any{"none", int64(5)})
	f.equal("direct ones belong nowhere", f.view(direct, "anna").ServerID, "")
	servers, err := f.repo.ServersFor(f.users["anna"])
	f.must(err)
	f.equal("Anna has one server", len(servers), 1)
	f.equal("old links are gone", slices.Contains(f.codes(), open[:30]), false)
}

func (f *crewFixture) codes() []string {
	f.Helper()
	codes := []string{}
	f.must(f.repo.db.Select(&codes, `SELECT invite_code FROM crew_channels WHERE invite_code IS NOT NULL`))
	return codes
}
