package repository

import (
	"slices"
	"testing"

	"github.com/google/uuid"

	"fulmio/backend/internal/models"
)

func (f *crewFixture) agent(owner string) string {
	f.Helper()
	agent := models.CrewAgent{Name: "Test_" + uuid.New().String()[:8], Role: "Test"}
	var id string
	var err error
	if owner == "" {
		agent.ModelID, agent.MaxTokens, agent.Active = "anthropic/claude-haiku-5.5", 200, true
		id, err = f.repo.SaveAgent(agent)
	} else {
		id, err = f.repo.SaveOwnAgent(f.users[owner], agent, 5)
	}
	f.must(err)
	f.Cleanup(func() { f.repo.DeleteAgent(id) })
	return id
}

func (f *crewFixture) join(channel, owner, agent string) error {
	_, err := f.repo.PutChannelAgent(f.users[owner], models.CrewChannelAgent{ChannelID: channel, AgentID: agent, Mode: models.CrewModeMention})
	return err
}

func (f *crewFixture) notes(channel string, hidden bool) []string {
	f.Helper()
	list, err := f.repo.Memories(channel, hidden)
	f.must(err)
	texts := []string{}
	for _, m := range list {
		texts = append(texts, m.Text)
	}
	return texts
}

func TestCrewMemory(t *testing.T) {
	f := crewTest(t, "anna", "ben", "eva")
	channel := f.channel("anna", false)
	for _, name := range []string{"ben", "eva"} {
		_, err := f.repo.AddMember(channel, f.users["anna"], f.users[name])
		f.must(err)
	}
	agent, stranger := f.agent(""), f.agent("")
	f.must(f.join(channel, "anna", agent))
	note := func(by, text, agent, replaces string) error {
		return f.repo.Remember(models.CrewMemory{ChannelID: channel, Text: text, ByID: f.users[by], AgentID: agent}, replaces, 0)
	}
	f.must(note("ben", "Ben mag keine Oliven", agent, ""))
	f.wants(note("eva", "ben mag keine oliven.", agent, ""), ErrCrewKnown)
	f.wants(note("ben", "Von einem Agenten, der nicht hier ist", stranger, ""), ErrCrewNotFound)
	entry := func() models.CrewMemory { list, err := f.repo.Memories(channel, true); f.must(err); return list[0] }
	if e := entry(); e.ByName == "" || e.AgentName == "" || e.Hidden {
		t.Errorf("%+v", e)
	}

	// Only the one it comes from and the owner may touch it, also by way of an agent
	f.wants(f.repo.Forget(channel, f.users["eva"], entry().ID), ErrCrewForbidden)
	f.wants(note("eva", "Ben mag Oliven", agent, entry().ID), ErrCrewForbidden)
	f.wants(f.repo.ChangeMemory(channel, f.users["eva"], entry().ID, "x", false), ErrCrewForbidden)
	f.must(note("ben", "Ben mag jetzt doch Oliven", agent, entry().ID))
	f.equal("replaced", f.notes(channel, false), []string{"Ben mag jetzt doch Oliven"})
	f.must(f.repo.ChangeMemory(channel, f.users["anna"], entry().ID, "Ben mag grüne Oliven", false))

	f.wants(f.repo.SwitchMemory(channel, f.users["ben"], false), ErrCrewForbidden)
	f.must(f.repo.SwitchMemory(channel, f.users["anna"], false))
	f.wants(note("ben", "Trotzdem gemerkt", agent, ""), ErrCrewMemoryOff)
	f.must(note("ben", "Von Hand geht immer", "", ""))

	// What was said in private stays there when the channel opens
	question := f.send(channel, "ben", "Geheim").Message.ID
	f.must(f.repo.SwitchMemory(channel, f.users["anna"], true))
	f.must(f.repo.SetVisibility(channel, f.users["anna"], true, false))
	f.equal("for everybody", f.notes(channel, false), []string{})
	f.must(f.repo.Remember(models.CrewMemory{ChannelID: channel, Text: "Antwort auf Geheim", ByID: f.users["ben"], AgentID: agent}, "", question))
	f.equal("an answer that comes late", f.notes(channel, false), []string{})
	f.must(note("ben", "Öffentlich", agent, ""))
	f.equal("since then", f.notes(channel, false), []string{"Öffentlich"})
	f.wants(f.repo.ChangeMemory(channel, f.users["ben"], entry().ID, "Ben mag grüne Oliven", true), ErrCrewForbidden)
	f.must(f.repo.ChangeMemory(channel, f.users["anna"], entry().ID, "Ben mag grüne Oliven", true))
	f.equal("released", len(f.notes(channel, false)), 2)
	f.must(f.repo.SetVisibility(channel, f.users["anna"], true, true))
	f.equal("history released", len(f.notes(channel, false)), 4)

	// Deleting the account takes along what agents know because of it
	err := f.repo.DeleteUserData(f.users["ben"])
	f.must(err)
	f.equal("without ben", f.notes(channel, true), []string{})
	for i := range models.CrewMaxMemories {
		f.must(note("anna", uuid.New().String(), "", ""))
		_ = i
	}
	f.wants(note("anna", "Eine zu viel", agent, ""), ErrCrewMemoryFull)
}

func TestCrewSkills(t *testing.T) {
	f := crewTest(t, "anna", "ben")
	channel := f.channel("anna", false)
	_, err := f.repo.AddMember(channel, f.users["anna"], f.users["ben"])
	f.must(err)
	agent := f.agent("")
	f.must(f.join(channel, "anna", agent))
	skill := models.CrewSkill{ChannelID: channel, Name: "Grillen", Note: "Beim Planen", Body: "Zwei Würste je Person", ByID: f.users["ben"]}
	f.must(f.repo.ProposeSkill(skill, agent, 0))
	skill.Body = "Drei Würste je Person"
	f.must(f.repo.ProposeSkill(skill, agent, 0))
	list := func() []models.CrewSkill { l, err := f.repo.Skills(channel); f.must(err); return l }
	if l := list(); len(l) != 1 || !l[0].Proposed || l[0].Body != "Drei Würste je Person" || l[0].AgentName == "" {
		t.Fatalf("%+v", l)
	}
	f.wants(f.repo.AcceptSkill(channel, f.users["ben"], list()[0].ID), ErrCrewForbidden)
	f.must(f.repo.AcceptSkill(channel, f.users["anna"], list()[0].ID))
	_, err = f.repo.SaveSkill(f.users["anna"], models.CrewSkill{ChannelID: channel, Name: "grillen", Note: "n", Body: "b"})
	f.wants(err, ErrCrewSkillTaken)
	_, err = f.repo.SaveSkill(f.users["ben"], models.CrewSkill{ChannelID: channel, Name: "Eigener", Note: "n", Body: "b"})
	f.wants(err, ErrCrewForbidden)

	// An improved version takes the place of the old one
	skill.Body = "Zwei reichen"
	f.must(f.repo.ProposeSkill(skill, agent, 0))
	f.equal("old and proposal", len(list()), 2)
	counts, err := f.repo.NoteCounts(channel)
	f.must(err)
	f.equal("counts", counts, CrewNoteCounts{Skills: 1, Proposals: 1})
	f.must(f.repo.AcceptSkill(channel, f.users["anna"], list()[0].ID))
	if l := list(); len(l) != 1 || l[0].Body != "Zwei reichen" || l[0].Proposed {
		t.Errorf("%+v", l)
	}

	// Skills for all channels are none of a channel's business
	everybody := models.CrewSkill{Name: "Für alle " + uuid.New().String()[:6], Note: "n", Body: "b"}
	_, err = f.repo.SaveSkill(f.users["anna"], everybody)
	f.wants(err, ErrCrewNotFound)
	id, err := f.repo.SaveGlobalSkill(f.users["anna"], everybody)
	f.must(err)
	f.wants(f.repo.DeleteSkill(channel, f.users["ben"], id), ErrCrewForbidden)
	f.must(f.repo.DeleteSkill(channel, f.users["anna"], id))
	shared, err := f.repo.Skills("")
	f.must(err)
	if !slices.ContainsFunc(shared, func(s models.CrewSkill) bool { return s.ID == id }) {
		t.Error("the owner of a channel deleted a skill of the superadmin")
	}
	f.wants(f.repo.DeleteSkill("", f.users["anna"], id), ErrCrewNotFound)
	f.must(f.repo.DeleteGlobalSkill(id))
}

func TestCrewAgentsOfUsers(t *testing.T) {
	f := crewTest(t, "anna", "ben")
	mine := f.agent("ben")
	agent, err := f.repo.Agent(mine)
	f.must(err)
	if agent.OwnerID != f.users["ben"] || agent.MaxTokens != models.CrewOwnAgentTokens || agent.AutoDaily != models.CrewOwnAgentAuto || !agent.Active {
		t.Errorf("%+v", agent)
	}
	_, err = f.repo.SaveOwnAgent(f.users["ben"], models.CrewAgent{Name: "Zu_viel_" + mine[:6], Role: "x"}, 1)
	f.wants(err, ErrCrewTooManyAgents)

	// Length and limits are not up to the user
	changed := agent
	changed.Role, changed.MaxTokens, changed.AutoDaily, changed.Active, changed.OwnerID = "Neu", 8000, 1000, false, ""
	_, err = f.repo.SaveOwnAgent(f.users["ben"], changed, 1)
	f.must(err)
	agent, err = f.repo.Agent(mine)
	f.must(err)
	if agent.Role != "Neu" || agent.MaxTokens != models.CrewOwnAgentTokens || agent.AutoDaily != models.CrewOwnAgentAuto || !agent.Active || agent.OwnerID != f.users["ben"] {
		t.Errorf("%+v", agent)
	}
	_, err = f.repo.SaveOwnAgent(f.users["anna"], agent, 5)
	f.wants(err, ErrCrewNotFound)
	_, err = f.repo.DeleteOwnAgent(f.users["anna"], mine)
	f.wants(err, ErrCrewNotFound)

	// Nobody else can use it in a channel, and it leaves with its owner
	annas, bens := f.channel("anna", true), f.channel("ben", true)
	f.wants(f.join(annas, "anna", mine), ErrCrewNotFound)
	f.must(f.join(bens, "ben", mine))
	within, err := f.repo.AgentsWithin(f.users["anna"])
	f.must(err)
	f.equal("seen in an open channel", within[mine], true)
	_, err = f.repo.LeaveServer(f.home("ben"), f.users["ben"])
	f.must(err)
	here, err := f.repo.ChannelAgents(bens)
	f.must(err)
	f.equal("left with its owner", len(here), 0)
	err = f.repo.DeleteUserData(f.users["ben"])
	f.must(err)
	_, err = f.repo.Agent(mine)
	f.wants(err, ErrCrewNotFound)
}

func TestCrewModelsOfOwnAgents(t *testing.T) {
	f := crewTest(t, "ben")
	before, err := f.repo.Models()
	f.must(err)
	t.Cleanup(func() { f.repo.SaveModels(before) })
	id := "test/" + uuid.New().String()[:8]
	f.must(f.repo.SaveModels(append(slices.Clone(before), models.CrewModel{ID: id, Name: "Test", UserChoice: true})))
	agent, err := f.repo.SaveOwnAgent(f.users["ben"], models.CrewAgent{Name: "Modell_" + id[5:], Role: "x", ModelID: id}, 5)
	f.must(err)
	// The superadmin can take a model away although an agent of a user works with it
	f.must(f.repo.SaveModels(before))
	now, err := f.repo.Agent(agent)
	f.must(err)
	f.equal("falls back", now.ModelID, "")
}

func TestCrewRefreshModels(t *testing.T) {
	f := crewTest(t, "ben")
	before, err := f.repo.Models()
	f.must(err)
	t.Cleanup(func() { f.repo.SaveModels(before) })
	tag := uuid.New().String()[:8]
	stays, goes := "test/bleibt-"+tag, "test/geht-"+tag
	f.must(f.repo.SaveModels(append(slices.Clone(before), models.CrewModel{ID: stays, Name: "Alt", PromptPrice: 1, UserChoice: true}, models.CrewModel{ID: goes, Name: "Geht"})))
	agent, err := f.repo.SaveOwnAgent(f.users["ben"], models.CrewAgent{Name: "Stimme_" + tag, Role: "x", VoiceModelID: stays}, 5)
	f.must(err)
	f.must(f.repo.RefreshModels([]models.CrewModel{{ID: stays, Name: "Neu", PromptPrice: 2, Score: 40, TopScore: 59, Expires: "2027-02-09"}, {ID: "test/fremd", Name: "Fremd"}}))
	list, err := f.repo.Models()
	f.must(err)
	find := func(id string) models.CrewModel {
		return list[slices.IndexFunc(list, func(m models.CrewModel) bool { return m.ID == id })]
	}
	// The choice of the superadmin stays
	f.equal("fresh", find(stays), models.CrewModel{ID: stays, Name: "Neu", PromptPrice: 2, Score: 40, TopScore: 59, Expires: "2027-02-09", UserChoice: true})
	// A single slow answer only moves the tempo a little, a measurement on purpose sets it
	for _, step := range []struct {
		ms    int
		fresh bool
		want  int
	}{{800, false, 800}, {5800, false, 1800}, {600, true, 600}} {
		f.must(f.repo.NoteTempo(stays, step.ms, step.fresh))
		list, err = f.repo.Models()
		f.must(err)
		f.equal("tempo", find(stays).SentenceMS, step.want)
	}
	t.Cleanup(func() { f.repo.db.Exec(`DELETE FROM crew_tempo WHERE model_id LIKE 'test/%'`) })
	f.equal("marked, not deleted", find(goes).Gone, true)
	f.equal("nothing new", len(list), len(before)+2)
	f.must(f.repo.SaveModels(before))
	now, err := f.repo.Agent(agent)
	f.must(err)
	f.equal("a model that is no longer on offer", now.VoiceModelID, "")
}
