package repository

import (
	"testing"
	"time"

	"github.com/google/uuid"

	"fulmio/backend/internal/models"
)

// forgetReports clears up after a test: a report outlives what crewTest removes.
func (f *crewFixture) forgetReports() {
	for _, id := range f.users {
		f.T.Cleanup(func() { f.repo.db.Exec(`DELETE FROM crew_reports WHERE reporter_id = ? OR target_id = ?`, id, id) })
	}
}

func (f *crewFixture) report(who string, draft CrewReportDraft) error {
	draft.ReporterID = f.users[who]
	if draft.Reason == "" {
		draft.Reason = "insult"
	}
	return f.repo.Report(draft)
}

// caseOf finds the open report about somebody that came from somebody.
func (f *crewFixture) caseOf(reporter, target string) models.CrewReportCase {
	f.Helper()
	open, _, err := f.repo.Cases()
	f.must(err)
	for _, found := range open {
		if found.ReporterID == f.users[reporter] && found.TargetID == f.users[target] {
			return found
		}
	}
	f.Fatalf("no open report of %s about %s", reporter, target)
	return models.CrewReportCase{}
}

func (f *crewFixture) news(who string) int {
	f.Helper()
	_, n, err := f.repo.ReportNews(f.users[who])
	f.must(err)
	return n
}

func TestCrewReports(t *testing.T) {
	f := crewTest(t, "anna", "ben", "carla", "chef")
	f.forgetReports()
	channel := f.channel("anna", false)
	_, err := f.repo.AddMember(channel, f.users["anna"], f.users["ben"])
	f.must(err)
	bad := f.send(channel, "ben", "Du bist blöd").Message

	// Only what somebody can see, and not themselves
	f.wants(f.report("carla", CrewReportDraft{MessageID: bad.ID}), ErrCrewNotFound)
	f.wants(f.report("ben", CrewReportDraft{MessageID: bad.ID}), ErrCrewSelf)
	f.wants(f.report("anna", CrewReportDraft{MessageID: 1 << 60}), ErrCrewNotFound)
	f.must(f.report("anna", CrewReportDraft{MessageID: bad.ID, Note: "Schon wieder"}))
	f.wants(f.report("anna", CrewReportDraft{MessageID: bad.ID}), ErrCrewReported)

	// Rewriting it does not help
	_, err = f.repo.Edit(bad.ID, f.users["ben"], "Du bist nett", nil)
	f.must(err)
	found := f.caseOf("anna", "ben")
	f.equal("quote", []any{found.Quote, found.Note, found.Kind, found.ChannelName, found.Gone}, []any{"Du bist blöd", "Schon wieder", "message", "Test", false})

	// Another member, the same message: one decision for both
	_, err = f.repo.AddMember(channel, f.users["anna"], f.users["carla"])
	f.must(err)
	later := f.send(channel, "ben", "Ihr alle").Message
	f.must(f.report("anna", CrewReportDraft{MessageID: later.ID}))
	f.must(f.report("carla", CrewReportDraft{MessageID: later.ID, Reason: "threat"}))
	f.must(f.report("carla", CrewReportDraft{PersonID: f.users["ben"]}))
	f.wants(f.report("carla", CrewReportDraft{PersonID: f.users["ben"]}), ErrCrewReported)
	open, _, err := f.repo.Cases()
	f.must(err)
	var second models.CrewReportCase
	for _, one := range open {
		if one.MessageID == later.ID && one.ReporterID == f.users["anna"] {
			second = one
		}
	}
	f.equal("others", second.OpenToo, 3)
	reporters, err := f.repo.Settle(second, models.CrewDecisionRemoved, "Danke")
	f.must(err)
	f.equal("reporters", len(reporters), 2)
	_, err = f.repo.Settle(second, models.CrewDecisionNone, "")
	f.wants(err, ErrCrewNotFound)

	// Both sides hear of it, the one it is about once and without a name or the answer
	f.equal("news", []int{f.news("anna"), f.news("carla"), f.news("ben")}, []int{1, 1, 1})
	about, err := f.repo.ReportsAbout(f.users["ben"])
	f.must(err)
	f.equal("about ben", []any{len(about), about[0].Quote, about[0].Answer, about[0].TargetName}, []any{1, "Ihr alle", "", ""})
	f.must(f.repo.SeeReports(f.users["ben"]))
	f.equal("news afterwards", []int{f.news("anna"), f.news("ben")}, []int{1, 0})

	// Nothing wrong: only the one who has reported it learns that
	_, err = f.repo.Settle(f.caseOf("anna", "ben"), models.CrewDecisionNone, "")
	f.must(err)
	f.equal("no word to ben", f.news("ben"), 0)

	// Locked out: that settles what was said about the person as well
	third := f.send(channel, "ben", "Noch eins").Message
	f.must(f.report("anna", CrewReportDraft{MessageID: third.ID}))
	_, err = f.repo.Settle(f.caseOf("anna", "ben"), models.CrewDecisionLocked, "")
	f.must(err)
	open, _, err = f.repo.Cases()
	f.must(err)
	for _, one := range open {
		if one.TargetID == f.users["ben"] {
			t.Errorf("still open about ben: %+v", one)
		}
	}

	f.must(f.repo.SweepReports(time.Now().Add(-time.Hour)))
	list, err := f.repo.ReportsBy(f.users["anna"])
	f.must(err)
	f.equal("kept", len(list), 3)
	f.must(f.repo.SweepReports(time.Now().Add(time.Hour)))
	list, err = f.repo.ReportsBy(f.users["anna"])
	f.must(err)
	f.equal("swept", len(list), 0)
}

// Between two people the superadmin sees nothing, until one of them shows it.
func TestCrewReportFromDirect(t *testing.T) {
	f := crewTest(t, "anna", "ben", "chef")
	f.forgetReports()
	f.home("anna")
	direct, err := f.repo.OpenDirect(f.users["anna"], f.users["ben"])
	f.must(err)
	sent, files := f.post(direct, "ben", "Schau mal", 0, "")
	quiet := f.send(direct, "ben", "Das geht niemanden etwas an").Message

	_, err = f.repo.ModerateMessage(sent.Message.ID, f.users["chef"])
	f.wants(err, ErrCrewNotFound)
	f.wants(f.report("chef", CrewReportDraft{MessageID: sent.Message.ID}), ErrCrewNotFound)
	f.must(f.report("anna", CrewReportDraft{MessageID: sent.Message.ID, Reason: "sexual"}))

	found := f.caseOf("anna", "ben")
	f.equal("the one message", []any{found.Quote, found.ChannelKind, len(found.Images)}, []any{"Schau mal", models.CrewKindDirect, 1})
	f.equal("its picture", found.Images[0].ID, files[0].ID)
	_, err = f.repo.ModerateMessage(quiet.ID, f.users["chef"])
	f.wants(err, ErrCrewNotFound)
	for _, server := range []bool{false, true} {
		_, err = f.repo.ModeratePlace(found, server)
		f.wants(err, ErrCrewNotFound) // two people keep what is between them
	}
	_, err = f.repo.ModerateMessage(sent.Message.ID, f.users["chef"])
	f.must(err)
	f.equal("anna reads", f.reads(direct, "anna"), []string{"Das geht niemanden etwas an"})

	_, err = f.repo.Settle(found, models.CrewDecisionRemoved, "")
	f.must(err)
	reported, err := f.repo.Reported(sent.Message.ID)
	f.must(err)
	f.equal("closed again", reported, false)
}

// A report also opens the way to the whole channel or server it comes from.
func TestCrewModeratePlace(t *testing.T) {
	f := crewTest(t, "anna", "ben", "eva", "chef")
	f.forgetReports()
	server, open, err := f.repo.CreateServer(f.users["anna"], "Annas", 1)
	f.must(err)
	link, err := f.repo.CreateInvite(server, f.users["anna"])
	f.must(err)
	for _, who := range []string{"ben", "eva"} {
		_, err = f.repo.JoinByInvite(link.Code, f.users[who])
		f.must(err)
	}
	second, err := f.repo.CreateChannel(server, f.users["anna"], models.CrewKindText, "zwei", "", true, 20)
	f.must(err)
	first := f.send(open, "anna", "schlimm").Message
	other := f.send(open, "anna", "auch schlimm").Message
	elsewhere := f.send(second, "eva", "woanders").Message
	f.must(f.report("ben", CrewReportDraft{MessageID: first.ID}))
	f.must(f.report("eva", CrewReportDraft{MessageID: first.ID}))
	f.must(f.report("eva", CrewReportDraft{MessageID: other.ID}))
	f.must(f.report("ben", CrewReportDraft{MessageID: elsewhere.ID}))
	f.must(f.report("ben", CrewReportDraft{PersonID: f.users["eva"]}))

	found := f.caseOf("ben", "anna")
	place, err := f.repo.ModeratePlace(found, false)
	f.must(err)
	f.equal("the channel", place, CrewPlace{ServerID: server, Channels: []string{open}, Reporters: []string{f.users["eva"]}})
	_, err = f.repo.Whole(open)
	f.wants(err, ErrCrewNotFound)
	_, err = f.repo.Settle(found, models.CrewDecisionRemoved, "")
	f.must(err)
	decided := func(who string) (n int) {
		list, err := f.repo.ReportsBy(f.users[who])
		f.must(err)
		for _, report := range list {
			if report.Decision == models.CrewDecisionRemoved {
				n++
			}
		}
		return n
	}
	f.equal("everything from there is settled, nothing else", []int{decided("ben"), decided("eva")}, []int{1, 2})
	_, err = f.repo.ModeratePlace(found, true)
	f.wants(err, ErrCrewNotFound) // settled

	open2, _, err := f.repo.Cases()
	f.must(err)
	for _, report := range open2 {
		if report.ReporterID == f.users["ben"] && report.Kind == models.CrewReportPerson {
			_, err = f.repo.ModeratePlace(report, true)
			f.wants(err, ErrCrewNotFound) // a person is no place
		}
		if report.MessageID == elsewhere.ID {
			place, err = f.repo.ModeratePlace(report, true)
			f.must(err)
		}
	}
	f.equal("the server", place, CrewPlace{ServerID: server, Channels: []string{second}, Reporters: []string{}})
	members, err := f.repo.ServerMemberIDs(server)
	f.must(err)
	f.equal("nobody is left there", len(members), 0)
}

func TestCrewReportStranger(t *testing.T) {
	f := crewTest(t, "anna", "eva")
	f.forgetReports()
	anna, eva := f.users["anna"], f.users["eva"]
	f.wants(f.report("anna", CrewReportDraft{PersonID: eva}), ErrCrewNotFound)
	f.wants(f.report("anna", CrewReportDraft{PersonID: uuid.New().String()}), ErrCrewNotFound)
	f.must(f.repo.Ask(eva, anna, "anna", "Kauf das hier", false))
	id, err := f.repo.RequestFrom(anna, eva)
	f.must(err)
	f.wants(f.report("eva", CrewReportDraft{RequestID: id}), ErrCrewNotFound)
	f.must(f.report("anna", CrewReportDraft{RequestID: id, Reason: "spam"}))
	found := f.caseOf("anna", "eva")
	f.equal("request", []any{found.Kind, found.Quote, found.Reason}, []any{"request", "Kauf das hier", "spam"})
	_, err = f.repo.Settle(found, models.CrewDecisionNone, "")
	f.must(err)
	// Again after the last time was settled
	f.must(f.report("anna", CrewReportDraft{PersonID: eva}))
}
