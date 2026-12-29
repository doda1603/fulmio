package repository

import (
	"slices"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"fulmio/backend/internal/models"
)

// furnished is a server of Anna's with Ben as a moderator, and what the
// superadmin offers: two agents, one of them in a channel with a task, and a skill.
type furnished struct {
	*crewFixture
	server, open, tag string
	ours              map[string]string
}

func furnishedTest(t *testing.T, names ...string) *furnished {
	f := &furnished{crewFixture: crewTest(t, append([]string{"anna", "ben"}, names...)...), tag: uuid.New().String()[:6], ours: map[string]string{}}
	var err error
	f.server, f.open, err = f.repo.CreateServer(f.users["anna"], "Verein", 5)
	f.must(err)
	link, err := f.repo.CreateInvite(f.server, f.users["anna"])
	f.must(err)
	for _, name := range append([]string{"ben"}, names...) {
		_, err = f.repo.JoinByInvite(link.Code, f.users[name])
		f.must(err)
	}
	f.must(f.repo.SetRole(f.server, f.users["anna"], f.users["ben"], models.CrewRoleMod))
	before, err := f.repo.Models()
	f.must(err)
	f.must(f.repo.SaveModels(append(slices.Clone(before), models.CrewModel{ID: "test/" + f.tag, Name: "Test", UserChoice: true}, models.CrewModel{ID: "still/" + f.tag, Name: "Still"})))
	for _, name := range []string{"Alfa", "Bravo"} {
		id, err := f.repo.SaveAgent(models.CrewAgent{Name: name + "_" + f.tag, Role: "Aufgabe von " + name, ModelID: "test/" + f.tag, MaxTokens: 200, AutoDaily: 3, Active: true, PersonaText: "ruhig"})
		f.must(err)
		f.ours[name] = id
	}
	_, err = f.repo.PutChannelAgent(f.users["anna"], models.CrewChannelAgent{ChannelID: f.open, AgentID: f.ours["Alfa"], Mode: models.CrewModeListen, ModelID: "test/" + f.tag, PersonaName: "Käpt'n"})
	f.must(err)
	var due models.NullTime
	due.Time, due.Valid = time.Now().Add(-time.Minute), true
	_, err = f.repo.SaveJob(f.users["anna"], models.CrewJob{ChannelID: f.open, AgentID: f.ours["Alfa"], Prompt: "Wochenplan", Days: 127, RunTime: "08:00", Active: true, NextRun: due})
	f.must(err)
	_, err = f.repo.SaveGlobalSkill(f.users["anna"], models.CrewSkill{Name: "Skill " + f.tag, Note: "n", Body: "b"})
	f.must(err)
	t.Cleanup(func() {
		for _, id := range f.ours {
			f.repo.DeleteAgent(id)
		}
		f.repo.db.Exec(`DELETE FROM crew_skills WHERE channel_id = '' AND name LIKE ?`, "%"+f.tag)
		f.repo.SaveModels(before)
	})
	return f
}

func (f *furnished) connect() {
	f.Helper()
	f.must(f.repo.ConnectServerAI(f.server, f.users["anna"], "v1:x", "xxxx"))
}

// at names the agents of this test that work on a server, with "*" for its own.
func (f *furnished) at(server string) string {
	f.Helper()
	agents, err := f.repo.Agents(server)
	f.must(err)
	names := []string{}
	for _, a := range agents {
		if name, mine := strings.CutSuffix(a.Name, "_"+f.tag); mine {
			if a.ServerID != "" {
				name += "*"
			}
			if a.OwnerID != "" {
				name += "?"
			}
			names = append(names, name)
		}
	}
	sort.Strings(names)
	return strings.Join(names, " ")
}

func (f *furnished) agent(server, name string) models.CrewAgent {
	f.Helper()
	agents, err := f.repo.Agents(server)
	f.must(err)
	for _, a := range agents {
		if a.Name == name+"_"+f.tag {
			return a
		}
	}
	f.Fatalf("no %s", name)
	return models.CrewAgent{}
}

// here names the agents that belong to a channel.
func (f *furnished) here(channel string) string {
	f.Helper()
	list, err := f.repo.ChannelAgents(channel)
	f.must(err)
	names := []string{}
	for _, own := range list {
		agent, err := f.repo.Agent(own.AgentID)
		f.must(err)
		name := strings.TrimSuffix(agent.Name, "_"+f.tag)
		if agent.ServerID != "" {
			name += "*"
		}
		names = append(names, name+" "+own.Mode+" "+own.PersonaName)
	}
	sort.Strings(names)
	return strings.Join(names, ", ")
}

func (f *furnished) jobs(channel string) []string {
	f.Helper()
	list, err := f.repo.Jobs(channel)
	f.must(err)
	due, err := f.repo.DueJobs(time.Now())
	f.must(err)
	agents := []string{}
	for _, job := range list {
		if !slices.ContainsFunc(due, func(d models.CrewJob) bool { return d.ID == job.ID }) {
			f.Errorf("%s is not due", job.Prompt)
		}
		agents = append(agents, job.AgentID)
	}
	for _, d := range due {
		if d.ChannelID == channel && !slices.ContainsFunc(list, func(j models.CrewJob) bool { return j.ID == d.ID }) {
			f.Errorf("a job runs that nobody can see")
		}
	}
	return agents
}

func TestCrewServerBeginsWithCopies(t *testing.T) {
	f := furnishedTest(t)
	other, _, err := f.repo.CreateServer(f.users["anna"], "Anderer", 5)
	f.must(err)
	f.equal("what the superadmin offers", []string{f.at(f.server), f.at(""), f.here(f.open)}, []string{"Alfa Bravo", "Alfa Bravo", "Alfa listen Käpt'n"})
	f.connect()
	f.equal("the server has its own, nobody else notices", []string{f.at(f.server), f.at(""), f.at(other), f.here(f.open)},
		[]string{"Alfa* Bravo*", "Alfa Bravo", "Alfa Bravo", "Alfa* listen Käpt'n"})
	copied := f.agent(f.server, "Alfa")
	f.equal("the same task and manner, the model follows the preset", []any{copied.Role, copied.PersonaText, copied.AutoDaily, copied.ModelID, copied.OwnerID}, []any{"Aufgabe von Alfa", "ruhig", 3, "", ""})
	f.equal("its tasks go on, once", f.jobs(f.open), []string{copied.ID})
	skills, err := f.repo.Skills(f.server)
	f.must(err)
	f.equal("skills", slices.ContainsFunc(skills, func(s models.CrewSkill) bool { return s.Name == "Skill "+f.tag }), true)
	list, err := f.repo.ServerModels(f.server)
	f.must(err)
	ours, err := f.repo.Models()
	f.must(err)
	f.equal("models", len(list), len(ours))

	// What the owner changes stays on the server
	copied.Role = "Ganz anders"
	_, err = f.repo.SaveServerAgent(f.server, f.users["anna"], copied)
	f.must(err)
	mine, err := f.repo.Agent(f.ours["Alfa"])
	f.must(err)
	f.equal("the one of the superadmin", mine.Role, "Aufgabe von Alfa")

	// Back, and everything is as it was. Again, and so is what the server had.
	f.must(f.repo.DisconnectServerAI(f.server, f.users["anna"]))
	f.equal("back", []any{f.at(f.server), f.here(f.open), f.jobs(f.open)}, []any{"Alfa Bravo", "Alfa listen Käpt'n", []string{f.ours["Alfa"]}})
	f.connect()
	f.equal("its own again, not a second time", []any{f.at(f.server), f.agent(f.server, "Alfa").Role, f.jobs(f.open)}, []any{"Alfa* Bravo*", "Ganz anders", []string{copied.ID}})

	_, err = f.repo.DeleteServer(f.server, f.users["anna"])
	f.must(err)
	var left int
	f.must(f.repo.db.Get(&left, `SELECT (SELECT COUNT(*) FROM crew_agents WHERE server_id = ?) + (SELECT COUNT(*) FROM crew_server_models WHERE server_id = ?) + (SELECT COUNT(*) FROM crew_skills WHERE channel_id = ?)`, f.server, f.server, f.server))
	f.equal("goes with the server", left, 0)
}

// Step 2 let servers have an account without anything of their own.
func TestCrewServerFromBeforeIsFurnished(t *testing.T) {
	f := furnishedTest(t)
	f.connect()
	for _, query := range []string{`DELETE x FROM crew_channel_agents x JOIN crew_agents a ON a.id = x.agent_id WHERE a.server_id = ?`, `DELETE j FROM crew_jobs j JOIN crew_agents a ON a.id = j.agent_id WHERE a.server_id = ?`,
		`DELETE FROM crew_agents WHERE server_id = ?`, `DELETE FROM crew_server_models WHERE server_id = ?`, `DELETE FROM crew_skills WHERE channel_id = ?`} {
		_, err := f.repo.db.Exec(query, f.server)
		f.must(err)
	}
	f.equal("bare", f.at(f.server), "")
	f.must(f.repo.EnsureSchema())
	f.must(f.repo.EnsureSchema())
	f.equal("furnished with the next start, once", []string{f.at(f.server), f.here(f.open)}, []string{"Alfa* Bravo*", "Alfa* listen Käpt'n"})
}

func TestCrewServerAgentsAreForTheOwner(t *testing.T) {
	f := furnishedTest(t)
	anna, ben := f.users["anna"], f.users["ben"]
	fresh := models.CrewAgent{Name: "Koch_" + f.tag, Role: "x", MaxTokens: 200, Active: true}
	_, err := f.repo.SaveServerAgent(f.server, anna, fresh)
	f.wants(err, ErrCrewNoAccount)
	f.connect()
	_, err = f.repo.SaveServerAgent(f.server, ben, fresh)
	f.wants(err, ErrCrewForbidden)
	id, err := f.repo.SaveServerAgent(f.server, anna, fresh)
	f.must(err)
	_, err = f.repo.SaveServerAgent(f.server, anna, fresh)
	f.wants(err, ErrCrewNameTaken)
	taken := fresh
	taken.Name = "ben_" + ben[:8]
	_, err = f.repo.SaveServerAgent(f.server, anna, taken)
	f.wants(err, ErrCrewNameTaken)

	// Another server may use the same names, and does not reach over
	other, elsewhere, err := f.repo.CreateServer(ben, "Bens", 5)
	f.must(err)
	f.must(f.repo.ConnectServerAI(other, ben, "v1:y", "yyyy"))
	_, err = f.repo.SaveServerAgent(other, ben, fresh)
	f.must(err)
	grab := f.agent(f.server, "Koch")
	_, err = f.repo.SaveServerAgent(other, ben, grab)
	f.wants(err, ErrCrewNotFound)
	_, err = f.repo.DeleteServerAgent(other, ben, id)
	f.wants(err, ErrCrewNotFound)
	_, err = f.repo.DeleteServerAgent(other, ben, f.ours["Alfa"])
	f.wants(err, ErrCrewNotFound)
	for name, agent := range map[string]string{"one of another server": id, "one of the superadmin": f.ours["Bravo"]} {
		if _, err := f.repo.PutChannelAgent(ben, models.CrewChannelAgent{ChannelID: elsewhere, AgentID: agent, Mode: models.CrewModeMention}); err == nil {
			t.Errorf("%s works here", name)
		}
	}
	_, err = f.repo.PutChannelAgent(ben, models.CrewChannelAgent{ChannelID: f.open, AgentID: id, Mode: models.CrewModeMention})
	f.must(err)
	channels, err := f.repo.DeleteServerAgent(f.server, anna, id)
	f.must(err)
	f.equal("taken out of its channel", []any{channels, f.here(f.open)}, []any{[]string{f.open}, "Alfa* listen Käpt'n"})

	seen := func(who string) int {
		agents, err := f.repo.AgentsSeenBy(f.users[who])
		f.must(err)
		n := 0
		for _, a := range agents {
			if (a.ServerID == f.server || a.ServerID == other) && strings.HasSuffix(a.Name, f.tag) {
				n++
			}
		}
		return n
	}
	f.equal("Anna knows two of hers, Ben also three of his", []int{seen("anna"), seen("ben")}, []int{2, 5})
}

func TestCrewGuestsOnAServer(t *testing.T) {
	f := furnishedTest(t)
	ben := f.users["ben"]
	for _, name := range []string{"Bens_", "Alfa2_"} {
		id, err := f.repo.SaveOwnAgent(ben, models.CrewAgent{Name: name + f.tag, Role: "x"}, 5)
		f.must(err)
		_, err = f.repo.PutChannelAgent(ben, models.CrewChannelAgent{ChannelID: f.open, AgentID: id, Mode: models.CrewModeMention})
		f.must(err)
	}
	f.connect()
	f.equal("members bring theirs along", []string{f.at(f.server), f.here(f.open)}, []string{"Alfa* Alfa2? Bens? Bravo*", "Alfa* listen Käpt'n, Alfa2 mention , Bens mention "})
	// @ has to be clear: the name of the server goes first
	_, err := f.repo.SaveServerAgent(f.server, f.users["anna"], models.CrewAgent{Name: "Bens_" + f.tag, Role: "x", MaxTokens: 200, Active: true})
	f.must(err)
	f.equal("one of each name", []string{f.at(f.server), f.here(f.open)}, []string{"Alfa* Alfa2? Bens* Bravo*", "Alfa* listen Käpt'n, Alfa2 mention "})
	limits := models.DefaultCrewServerLimits()
	limits.Guests = false
	f.must(f.repo.SaveServerLimits(f.server, f.users["anna"], limits))
	f.equal("not any more", []string{f.at(f.server), f.here(f.open)}, []string{"Alfa* Bens* Bravo*", "Alfa* listen Käpt'n"})
	f.must(f.repo.DisconnectServerAI(f.server, f.users["anna"]))
	f.equal("elsewhere nothing has changed", f.at(f.server), "Alfa Alfa2? Bens? Bravo")
}

func TestCrewServerModels(t *testing.T) {
	f := furnishedTest(t)
	anna, ours, quiet, extra := f.users["anna"], "test/"+f.tag, "still/"+f.tag, "neu/"+f.tag
	f.wants(f.repo.SaveServerModels(f.server, anna, []models.CrewModel{{ID: extra}}), ErrCrewNoAccount)
	f.connect()
	put := func(model string) error {
		_, err := f.repo.PutChannelAgent(anna, models.CrewChannelAgent{ChannelID: f.open, AgentID: f.agent(f.server, "Alfa").ID, Mode: models.CrewModeListen, ModelID: model})
		return err
	}
	f.wants(put(quiet), ErrCrewBadModel)
	f.wants(put(extra), ErrCrewBadModel)
	bravo := f.agent(f.server, "Bravo")
	bravo.ModelID = ours
	_, err := f.repo.SaveServerAgent(f.server, anna, bravo)
	f.must(err)
	f.wants(f.repo.SaveServerModels(f.server, f.users["ben"], []models.CrewModel{{ID: ours}}), ErrCrewForbidden)
	f.wants(f.repo.SaveServerModels(f.server, anna, nil), ErrCrewModelUsed)
	f.wants(f.repo.SaveServerModels(f.server, anna, []models.CrewModel{{ID: extra}}), ErrCrewModelUsed)
	f.must(f.repo.SaveServerModels(f.server, anna, []models.CrewModel{{ID: ours, Name: "a"}, {ID: extra, Name: "b", UserChoice: true}}))
	f.must(put(extra))
	model := func() string {
		here, err := f.repo.ChannelAgents(f.open)
		f.must(err)
		return here[0].ModelID
	}
	f.equal("chosen from the server's own list", model(), extra)
	f.must(f.repo.SaveServerModels(f.server, anna, []models.CrewModel{{ID: ours, Name: "a"}}))
	f.equal("follows the agent again", model(), "")

	// Prices of both lists follow OpenRouter, the lists do not follow each other
	f.must(f.repo.RefreshModels([]models.CrewModel{{ID: ours, Name: "Umbenannt", PromptPrice: 2}}))
	list, err := f.repo.ServerModels(f.server)
	f.must(err)
	f.equal("refreshed", []any{len(list), list[0].Name, list[0].PromptPrice, list[0].Gone}, []any{1, "Umbenannt", 2.0, false})
	all, err := f.repo.Models()
	f.must(err)
	f.equal("the superadmin still has his", slices.ContainsFunc(all, func(m models.CrewModel) bool { return m.ID == quiet }), true)
	on, err := f.repo.ModelsOn(f.server)
	f.must(err)
	f.equal("on the server", len(on), 1)
}

func TestCrewServerSkills(t *testing.T) {
	f := furnishedTest(t)
	anna, ben := f.users["anna"], f.users["ben"]
	f.connect()
	id, err := f.repo.SaveSkill(anna, models.CrewSkill{ChannelID: f.server, Name: "Aufstellung", Note: "n", Body: "b"})
	f.must(err)
	_, err = f.repo.SaveSkill(ben, models.CrewSkill{ChannelID: f.server, Name: "Von Ben", Note: "n", Body: "b"})
	f.wants(err, ErrCrewForbidden)
	f.wants(f.repo.DeleteSkill(f.server, ben, id), ErrCrewForbidden)
	// Ben runs channels here, their skills are his business as before
	_, err = f.repo.SaveSkill(ben, models.CrewSkill{ChannelID: f.open, Name: "Aufstellung", Note: "n", Body: "b"})
	f.must(err)
	f.must(f.repo.DeleteSkill(f.server, anna, id))
	account, err := f.repo.AccountOn(f.server)
	f.must(err)
	f.equal("its own count", account, f.server)
	f.must(f.repo.DisconnectServerAI(f.server, anna))
	account, err = f.repo.AccountOn(f.server)
	f.must(err)
	f.equal("those of the superadmin count", account, "")
}
