package repository

import (
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"

	"fulmio/backend/internal/models"
)

func (f *crewFixture) account(server string) string {
	f.Helper()
	own, sealed, err := f.repo.ServerAI(server)
	if err != nil {
		f.wants(err, ErrCrewNoAccount)
		return ""
	}
	for name, id := range f.users {
		if id == own.OwnerID {
			return name + " " + sealed + " " + own.KeyTail
		}
	}
	return "?"
}

func (f *crewFixture) aiOwner(who, server string) string {
	f.Helper()
	servers, err := f.repo.ServersFor(f.users[who])
	f.must(err)
	for _, s := range servers {
		if s.ID == server {
			return s.AIOwner
		}
	}
	return "?"
}

func TestCrewServerAccount(t *testing.T) {
	f := crewTest(t, "anna", "ben", "eva")
	anna, ben := f.users["anna"], f.users["ben"]
	server, _, err := f.repo.CreateServer(anna, "Familie", 5)
	f.must(err)
	link, err := f.repo.CreateInvite(server, anna)
	f.must(err)
	_, err = f.repo.JoinByInvite(link.Code, ben)
	f.must(err)

	f.wants(f.repo.ConnectServerAI(server, ben, "v1:b", "b"), ErrCrewForbidden)
	f.wants(f.repo.ConnectServerAI(server, f.users["eva"], "v1:e", "e"), ErrCrewNotFound)
	f.wants(f.repo.SaveServerLimits(server, anna, models.DefaultCrewServerLimits()), ErrCrewNoAccount)
	f.equal("none yet", []string{f.account(server), f.aiOwner("ben", server)}, []string{"", ""})

	f.must(f.repo.ConnectServerAI(server, anna, "v1:eins", "1111"))
	limits := models.CrewServerLimits{Preset: models.CrewPresetStrong, Paused: true, DailyTotalUSD: 3, DailyUserUSD: 1, AutoDaily: 4}
	f.wants(f.repo.SaveServerLimits(server, ben, limits), ErrCrewForbidden)
	f.must(f.repo.SaveServerLimits(server, anna, limits))
	f.must(f.repo.SaveServerLimits(server, anna, limits)) // the same again is no failure
	f.must(f.repo.ConnectServerAI(server, anna, "v1:zwei", "2222"))
	own, _, err := f.repo.ServerAI(server)
	f.must(err)
	f.equal("a new key keeps the limits", own.CrewServerLimits, limits)
	f.equal("the new key counts", f.account(server), "anna v1:zwei 2222")
	f.equal("everybody may know whose account it is", f.aiOwner("ben", server), "anna_"+anna[:8])
	f.wants(f.repo.DisconnectServerAI(server, ben), ErrCrewForbidden)
	f.must(f.repo.DisconnectServerAI(server, anna))
	f.equal("gone", f.account(server), "")

	// Every way in which a server changes hands takes the key along
	f.must(f.repo.ConnectServerAI(server, anna, "v1:drei", "3333"))
	f.must(f.repo.SetRole(server, anna, ben, models.CrewRoleMod))
	f.equal("a moderator changes nothing", f.account(server), "anna v1:drei 3333")
	f.must(f.repo.SetRole(server, anna, ben, models.CrewRoleOwner))
	f.equal("handed over", f.account(server), "")
	f.must(f.repo.ConnectServerAI(server, ben, "v1:vier", "4444"))
	_, err = f.repo.LeaveServer(server, anna)
	f.must(err)
	f.equal("somebody else leaves", f.account(server), "ben v1:vier 4444")
	link, err = f.repo.CreateInvite(server, ben)
	f.must(err)
	_, err = f.repo.JoinByInvite(link.Code, anna)
	f.must(err)
	_, err = f.repo.LeaveServer(server, ben)
	f.must(err)
	f.equal("the owner leaves", []string{f.account(server), f.in(server)["anna"]}, []string{"", "owner"})
	f.must(f.repo.ConnectServerAI(server, anna, "v1:fünf", "5555"))
	_, err = f.repo.DeleteServer(server, anna)
	f.must(err)
	var left int
	f.must(f.repo.db.Get(&left, `SELECT COUNT(*) FROM crew_server_ai WHERE server_id = ?`, server))
	f.equal("deleted with the server", left, 0)
}

// A row that was left behind by accident must not pay for somebody else's server.
func TestCrewServerAccountOnlyOfTheOwner(t *testing.T) {
	f := crewTest(t, "anna", "ben")
	server, _, err := f.repo.CreateServer(f.users["anna"], "Familie", 5)
	f.must(err)
	f.must(f.repo.ConnectServerAI(server, f.users["anna"], "v1:x", "xxxx"))
	_, err = f.repo.db.Exec(`UPDATE crew_server_ai SET owner_id = ? WHERE server_id = ?`, f.users["ben"], server)
	f.must(err)
	f.equal("not the owner", f.account(server), "")
}

func TestCrewConsentToTheKey(t *testing.T) {
	f := crewTest(t, "anna", "ben", "eva")
	anna, ben, eva := f.users["anna"], f.users["ben"], f.users["eva"]
	server, open, err := f.repo.CreateServer(anna, "Familie", 5)
	f.must(err)
	for _, id := range []string{ben, eva} {
		link, err := f.repo.CreateInvite(server, anna)
		f.must(err)
		_, err = f.repo.JoinByInvite(link.Code, id)
		f.must(err)
	}
	f.must(f.repo.SetRole(server, anna, ben, models.CrewRoleMod))
	secret, err := f.repo.CreateChannel(server, ben, models.CrewKindText, "geschenke", "", false, 20)
	f.must(err)
	may := func(channel, owner string) bool {
		t.Helper()
		ok, err := f.repo.KeyMayRead(channel, owner)
		f.must(err)
		return ok
	}
	f.equal("open for all, closed for her, open for whoever made it", []bool{may(open, anna), may(secret, anna), may(secret, ben)}, []bool{true, false, true})
	f.equal("no account, nothing to ask", f.view(secret, "ben").OwnKey, "")
	f.wants(f.repo.AllowOwnKey(secret, ben, true), ErrCrewNoAccount)
	f.must(f.repo.ConnectServerAI(server, anna, "v1:x", "xxxx"))
	f.wants(f.repo.AllowOwnKey(secret, anna, true), ErrCrewNotFound)
	f.wants(f.repo.AllowOwnKey(secret, eva, true), ErrCrewNotFound)
	f.equal("waits for somebody", []string{f.view(secret, "ben").OwnKey, f.view(open, "ben").OwnKey, f.view(open, "anna").OwnKey}, []string{"ask", "", ""})
	f.must(f.repo.AllowOwnKey(secret, ben, true))
	f.must(f.repo.AllowOwnKey(secret, ben, true))
	f.equal("everybody there can see that", f.view(secret, "ben").OwnKey, "yes")
	f.equal("agreed, and everybody there can see it", []any{may(secret, anna), f.lines(secret)}, []any{true, []string{"ben own_key"}})

	// It was meant for her, not for whoever owns the server next
	f.must(f.repo.SetRole(server, anna, eva, models.CrewRoleOwner))
	f.must(f.repo.ConnectServerAI(server, eva, "v1:y", "yyyy"))
	f.equal("another person", []any{may(secret, eva), f.view(secret, "ben").OwnKey}, []any{false, "ask"})
	f.must(f.repo.AllowOwnKey(secret, ben, true))
	f.must(f.repo.AllowOwnKey(secret, ben, false))
	f.equal("taken back", []any{may(secret, eva), f.lines(secret)}, []any{false, []string{"ben own_key", "ben own_key", "ben no_key"}})

	// Added without the history: agents would show her what was said before
	_, err = f.repo.db.Exec(`INSERT INTO crew_members (channel_id, user_id, visible_from, joined_at) VALUES (?, ?, 1000000000, ?)`, secret, eva, time.Now())
	f.must(err)
	f.equal("in it, but not from the start", may(secret, eva), false)
	f.wants(f.repo.AllowOwnKey(secret, eva, true), ErrCrewOwnConsent)
	_, err = f.repo.db.Exec(`UPDATE crew_members SET visible_from = 0 WHERE channel_id = ? AND user_id = ?`, secret, eva)
	f.must(err)
	f.equal("she reads all of it anyway", []any{may(secret, eva), f.view(secret, "eva").OwnKey}, []any{true, ""})
}

func TestCrewServerSpend(t *testing.T) {
	f := crewTest(t, "anna", "ben")
	anna, ben := f.users["anna"], f.users["ben"]
	server, open, err := f.repo.CreateServer(anna, "Familie", 5)
	f.must(err)
	link, err := f.repo.CreateInvite(server, anna)
	f.must(err)
	_, err = f.repo.JoinByInvite(link.Code, ben)
	f.must(err)
	f.must(f.repo.SetRole(server, anna, ben, models.CrewRoleMod))
	f.must(f.repo.ConnectServerAI(server, anna, "v1:x", "xxxx"))
	agent := uuid.New().String()
	_, err = f.repo.db.Exec(`INSERT INTO crew_agents (id, name, role, model_id, persona_text, owner_id, created_at) VALUES (?, ?, 'x', 'x', '', ?, ?)`, agent, "Bens_"+ben[:6], ben, time.Now())
	f.must(err)
	t.Cleanup(func() {
		f.repo.db.Exec(`DELETE FROM crew_agents WHERE id = ?`, agent)
		f.repo.db.Exec(`DELETE FROM crew_runs WHERE payer IN (?, ?)`, anna, ben)
	})
	for i, name := range []string{"geschenk für anna", "party für anna"} {
		id, err := f.repo.CreateChannel(server, ben, models.CrewKindText, name, "", false, 20)
		f.must(err)
		f.paid(id, agent, ben, server, 0.1*float64(i+1))
	}
	f.paid(open, agent, anna, server, 0.05)
	f.paid(open, agent, anna, "", 7)

	today := models.CrewDay(time.Now())
	channels, err := f.repo.ServerSpend(server, anna, "channel", today)
	f.must(err)
	f.equal("two lines", len(channels), 2)
	f.equal("no names of private channels", []any{channels[0].Key, channels[0].Label, channels[0].Runs, channels[1].Label}, []any{"hidden", "Private Kanäle ohne dich", 2, "allgemein · Familie"})
	if cost := channels[0].Cost; cost < 0.299 || cost > 0.301 {
		t.Errorf("cost %f", cost)
	}
	agents, err := f.repo.ServerSpend(server, anna, "agent", today)
	f.must(err)
	f.equal("nor of agents of others", []any{len(agents), agents[0].Label}, []any{1, "Eigene Agenten von Mitgliedern"})
	people, err := f.repo.ServerSpend(server, anna, "payer", today)
	f.must(err)
	f.equal("who has asked", len(people), 2)
	private := ""
	f.must(f.repo.db.Get(&private, `SELECT id FROM crew_channels WHERE server_id = ? AND is_public = FALSE LIMIT 1`, server))
	f.paid(private, agent, ben, "", 3)
	mine, err := f.repo.Spend(anna, "channel", today)
	f.must(err)
	f.equal("nor for the superadmin", []bool{slices.ContainsFunc(mine, func(s CrewSpend) bool { return s.Key == private }), slices.ContainsFunc(mine, func(s CrewSpend) bool { return s.Key == "hidden" && s.Cost >= 3 })}, []bool{false, true})
	for _, line := range mine {
		if line.Key == open && line.Cost != 7 {
			t.Errorf("the superadmin sees costs of others: %+v", line)
		}
		if line.Cost > 0.09 && line.Cost < 0.21 {
			t.Errorf("not paid by the superadmin: %+v", line)
		}
	}
}

func (f *crewFixture) paid(channel, agent, payer, keyServer string, cost float64) {
	f.Helper()
	run := models.CrewRun{ID: uuid.New().String(), ChannelID: channel, AgentID: agent, Payer: payer, Trigger: models.CrewTriggerMention, KeyServer: keyServer}
	settings := models.DefaultCrewSettings()
	settings.DailyTotalUSD = 1e9
	f.must(f.repo.QueueRun(run, CrewRunLimits{Settings: settings, PayerExempt: true}, time.Now()))
	f.must(f.repo.FinishRun(run.ID, CrewRunResult{Status: models.CrewRunDone, Cost: cost, ReplyID: 1}))
}

// The superadmin sets limits everywhere, but learns no names of private channels.
func TestCrewLimitsWithoutPrivateNames(t *testing.T) {
	f := crewTest(t, "anna", "chef")
	server, _, err := f.repo.CreateServer(f.users["anna"], "Familie", 1)
	f.must(err)
	agent := f.agent("")
	name := func(id string) string {
		t.Helper()
		rows, err := f.repo.LimitRows(f.users["chef"], time.Now())
		f.must(err)
		for _, row := range rows {
			if row.ChannelID == id {
				return row.ChannelName
			}
		}
		return ""
	}
	made := map[string]string{}
	for _, channel := range []string{"offen", "geheim"} {
		made[channel], err = f.repo.CreateChannel(server, f.users["anna"], models.CrewKindText, channel, "", channel == "offen", 20)
		f.must(err)
		f.must(f.join(made[channel], "anna", agent))
	}
	f.equal("from outside", []string{name(made["offen"]), name(made["geheim"])}, []string{"offen · Familie", "Privater Kanal · Familie"})
	link, err := f.repo.CreateInvite(server, f.users["anna"])
	f.must(err)
	_, err = f.repo.JoinByInvite(link.Code, f.users["chef"])
	f.must(err)
	_, err = f.repo.AddMember(made["geheim"], f.users["anna"], f.users["chef"])
	f.must(err)
	f.equal("as a member", name(made["geheim"]), "geheim · Familie")
}
