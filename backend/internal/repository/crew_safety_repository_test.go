package repository

import (
	"fmt"
	"testing"
	"time"

	"github.com/google/uuid"

	"fulmio/backend/internal/models"
)

func (f *crewFixture) waiting(who string) []string {
	f.Helper()
	list, err := f.repo.Requests(f.users[who])
	f.must(err)
	bodies := []string{}
	for _, request := range list {
		bodies = append(bodies, request.Body)
	}
	return bodies
}

func (f *crewFixture) asked(who string) []models.CrewSentRequest {
	f.Helper()
	list, err := f.repo.SentRequests(f.users[who])
	f.must(err)
	return list
}

func TestCrewRequests(t *testing.T) {
	f := crewTest(t, "anna", "ben", "eva")
	anna, ben, eva := f.users["anna"], f.users["ben"], f.users["eva"]
	knows, err := f.repo.Knows(anna, ben)
	f.must(err)
	f.equal("strangers", knows, false)

	f.must(f.repo.Ask(anna, ben, "ben", "Hallo, hier ist Anna", false))
	f.wants(f.repo.Ask(anna, ben, "Ben", "Hallo?", false), ErrCrewAsked)
	f.must(f.repo.Ask(anna, "", "niemand", "Hallo", false))
	f.equal("Ben reads it", f.waiting("ben"), []string{"Hallo, hier ist Anna"})
	f.equal("Anna cannot tell one from the other", len(f.asked("anna")), 2)
	f.equal("nothing in Ben's list of channels", len(f.channels("ben")), 0)

	id, err := f.repo.RequestFrom(ben, anna)
	f.must(err)
	_, _, err = f.repo.AcceptRequest(id, eva)
	f.wants(err, ErrCrewNotFound)
	channel, sent, err := f.repo.AcceptRequest(id, ben)
	f.must(err)
	f.equal("the request is the first message", []any{sent.Message.Body, sent.Message.AuthorID, f.reads(channel, "ben")}, []any{"Hallo, hier ist Anna", anna, []string{"Hallo, hier ist Anna"}})
	f.equal("done", []int{len(f.waiting("ben")), len(f.asked("anna"))}, []int{0, 1})
	knows, err = f.repo.Knows(ben, anna)
	f.must(err)
	f.equal("they know each other now", knows, true)
}

func TestCrewDeclinedRequestStaysAway(t *testing.T) {
	f := crewTest(t, "anna", "ben")
	anna, ben := f.users["anna"], f.users["ben"]
	f.must(f.repo.Ask(anna, ben, "ben", "eins", false))
	id, err := f.repo.RequestFrom(ben, anna)
	f.must(err)
	f.must(f.repo.DeclineRequest(id, anna)) // not hers to decline
	f.equal("still there", f.waiting("ben"), []string{"eins"})
	f.must(f.repo.DeclineRequest(id, ben))
	f.equal("gone for Ben, the same for Anna", []int{len(f.waiting("ben")), len(f.asked("anna"))}, []int{0, 1})
	_, _, err = f.repo.AcceptRequest(id, ben)
	f.wants(err, ErrCrewNotFound)

	f.must(f.repo.WithdrawRequest(id, anna))
	f.equal("taken back", len(f.asked("anna")), 0)
	f.must(f.repo.Ask(anna, ben, "BEN", "zwei", false))
	f.equal("sent again it does not get through", []int{len(f.waiting("ben")), len(f.asked("anna"))}, []int{0, 1})

	// Not declined, it is really gone and may come again
	f.must(f.repo.Ask(ben, anna, "anna", "eins", false))
	f.must(f.repo.WithdrawRequest(f.asked("ben")[0].ID, ben))
	f.must(f.repo.Ask(ben, anna, "anna", "zwei", false))
	f.equal("Anna sees the second one", f.waiting("anna"), []string{"zwei"})

	_, err = f.repo.db.Exec(`UPDATE crew_requests SET created_at = ? WHERE from_id = ?`, time.Now().Add(-31*24*time.Hour), ben)
	f.must(err)
	f.equal("nobody waits for ever", []int{len(f.waiting("anna")), len(f.asked("ben"))}, []int{0, 0})
	for i := range models.CrewMaxRequests {
		f.must(f.repo.Ask(ben, "", fmt.Sprint("n", i), "x", false))
	}
	f.wants(f.repo.Ask(ben, "", "einer_zu_viel", "x", false), ErrCrewTooManyRequests)
}

func (f *crewFixture) channels(who string) []models.CrewChannelView {
	f.Helper()
	list, err := f.repo.ChannelsFor(f.users[who])
	f.must(err)
	return list
}

func TestCrewBlocking(t *testing.T) {
	f := crewTest(t, "anna", "ben", "eva")
	anna, ben := f.users["anna"], f.users["ben"]
	var annaName string
	f.must(f.repo.db.Get(&annaName, `SELECT username FROM users WHERE id = ?`, anna))
	group := f.channel("eva", true)
	direct, err := f.repo.OpenDirect(anna, ben)
	f.must(err)
	first := f.send(direct, "ben", "Hallo")
	f.send(group, "ben", "He @"+annaName)
	f.equal("before", []int{f.view(group, "anna").Unread, f.view(group, "anna").Mentions}, []int{1, 1})

	id, err := f.repo.Block(anna, ben)
	f.must(err)
	f.equal("their conversation", id, direct)
	view := f.view(direct, "anna")
	f.equal("leaves the list, nothing in it is new", []any{view.Closed, view.Unread}, []any{true, 0})
	f.equal("nor what he wrote elsewhere", []int{f.view(group, "anna").Unread, f.view(group, "anna").Mentions}, []int{0, 0})

	// Neither of them gets anything across, also not by changing something old
	for who, author := range map[string]string{"the blocked": ben, "the one who blocks": anna} {
		if _, err := f.repo.Send(CrewDraft{ChannelID: direct, AuthorID: author, ClientID: uuid.New().String(), Body: "x"}); err == nil {
			t.Errorf("%s still writes", who)
		} else {
			f.wants(err, ErrCrewBlocked)
		}
	}
	_, err = f.repo.Edit(first.Message.ID, ben, "Doch!", nil)
	f.wants(err, ErrCrewBlocked)
	_, err = f.repo.React(first.Message.ID, ben, "heart", true)
	f.wants(err, ErrCrewBlocked)
	blocked, err := f.repo.PairBlocked(direct)
	f.must(err)
	f.equal("no calls", blocked, true)

	// In a group he is still there, but nothing of him rings or counts for Anna
	sent := f.send(group, "ben", "@"+annaName+" hörst du mich?")
	f.equal("for the push", []any{sent.Deaf[anna], sent.Deaf[f.users["eva"]], len(sent.Mentioned)}, []any{true, false, 0})
	f.equal("Anna", []int{f.view(group, "anna").Unread, f.view(group, "anna").Mentions}, []int{0, 0})
	f.equal("Eva", f.view(group, "eva").Unread, 2)
	hits, err := f.repo.Search(anna, "hörst", "")
	f.must(err)
	f.equal("Anna does not find it", len(hits), 0)
	chats := models.CrewDigestOf([]models.CrewChannelView{f.view(group, "anna")}, 1).Chats
	f.must(f.repo.LastLines(anna, chats))
	f.equal("nor on the dashboard", chats[0].Last, (*models.CrewReply)(nil))
	people, err := f.repo.Acquaintances(anna)
	f.must(err)
	f.equal("nobody to write to", len(people), 1)

	// He notices nothing in his own lists
	list, err := f.repo.Blocked(ben)
	f.must(err)
	f.equal("Ben's blocks", len(list), 0)
	f.equal("Ben's list", f.view(direct, "ben").Closed, false)

	f.must(f.repo.Unblock(anna, ben))
	f.send(direct, "ben", "Wieder da")
	f.equal("back again", []any{f.view(direct, "anna").Closed, f.view(direct, "anna").Unread}, []any{false, 1})
}

func TestCrewBlockingStopsRequests(t *testing.T) {
	f := crewTest(t, "anna", "ben")
	anna, ben := f.users["anna"], f.users["ben"]
	server, _, err := f.repo.CreateServer(ben, "Bens", 1)
	f.must(err)
	_, _, err = f.repo.Invite(server, ben, anna, "anna")
	f.must(err)
	f.must(f.repo.Ask(ben, anna, "anna", "Hallo", false))
	_, err = f.repo.Block(anna, ben)
	f.must(err)
	invitations, err := f.repo.Invitations(anna)
	f.must(err)
	f.equal("all of it is off the table", []int{len(f.waiting("anna")), len(invitations)}, []int{0, 0})
	invited, err := f.repo.Invited(server)
	f.must(err)
	f.equal("Ben sees no difference", []any{len(f.asked("ben")), len(invited), invited[0].Username}, []any{1, 1, "anna"})
	_, err = f.repo.Block(anna, uuid.New().String())
	f.must(err)
	list, err := f.repo.Blocked(anna)
	f.must(err)
	f.equal("an unknown id tells nothing", len(list), 1)
}

func TestCrewModeration(t *testing.T) {
	f := crewTest(t, "anna", "ben", "chef")
	f.forgetReports()
	chef := f.users["chef"]
	server, open, err := f.repo.CreateServer(f.users["anna"], "Annas", 1)
	f.must(err)
	closed, err := f.repo.CreateChannel(server, f.users["anna"], models.CrewKindText, "geheim", "", false, 20)
	f.must(err)
	link, err := f.repo.CreateInvite(server, f.users["anna"])
	f.must(err)
	_, err = f.repo.JoinByInvite(link.Code, f.users["ben"])
	f.must(err)

	// What nobody has reported is out of reach, in open channels too
	early, bad, secret := f.send(open, "anna", "vorher"), f.send(open, "anna", "schlimm"), f.send(closed, "anna", "geheim")
	for _, id := range []int64{early.Message.ID, bad.Message.ID, secret.Message.ID} {
		_, err = f.repo.ModerateMessage(id, chef)
		f.wants(err, ErrCrewNotFound)
	}
	f.must(f.report("ben", CrewReportDraft{MessageID: bad.Message.ID}))
	sent, err := f.repo.ModerateMessage(bad.Message.ID, chef)
	f.must(err)
	f.equal("gone, and everybody sees who did it", []any{sent.Message.Deleted, f.reads(open, "anna"), f.lines(open)}, []any{true, []string{"vorher"}, []string{"ben joined", "chef moderated"}})
	_, err = f.repo.ModerateMessage(bad.Message.ID, chef)
	f.wants(err, ErrCrewNotFound)

	// As a member the superadmin deletes what they can read there
	f.must(f.repo.SetVisibility(closed, f.users["anna"], true, false))
	_, err = f.repo.JoinByInvite(link.Code, chef)
	f.must(err)
	_, err = f.repo.ModerateMessage(secret.Message.ID, chef)
	f.wants(err, ErrCrewNotFound) // from before it was opened
	_, err = f.repo.ModerateMessage(f.send(closed, "ben", "schlimm").Message.ID, chef)
	f.must(err)

	direct, err := f.repo.OpenDirect(chef, f.users["ben"])
	f.must(err)
	_, err = f.repo.ModerateMessage(f.send(direct, "ben", "nur für den Chef").Message.ID, chef)
	f.wants(err, ErrCrewNotFound)

	f.must(f.repo.DropServer(server))
	_, err = f.repo.Whole(closed)
	f.wants(err, ErrCrewNotFound)
	f.equal("what is between two people stays", f.reads(direct, "ben"), []string{"nur für den Chef"})
}
