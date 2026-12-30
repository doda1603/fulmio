package repository

import (
	"testing"
	"time"

	"github.com/google/uuid"

	"fulmio/backend/internal/models"
)

func (f *crewFixture) call(channel string, pair bool, began time.Time, people ...string) models.CrewCall {
	call := models.CrewCall{ID: uuid.New().String(), ChannelID: channel, CallerID: f.users[people[0]], Pair: pair, Server: "one", Started: began}
	for i, name := range people {
		call.Came(f.users[name], began.Add(time.Duration(i)*10*time.Second))
	}
	return call
}

func (f *crewFixture) ends(call models.CrewCall, after time.Duration) CrewSent {
	f.Helper()
	call.Ended = call.Started.Add(after)
	sent, err := f.repo.EndCall(call)
	f.must(err)
	return sent
}

func (f *crewFixture) count(query string, args ...any) int {
	f.Helper()
	var n int
	f.must(f.repo.db.Get(&n, query, args...))
	return n
}

func TestCrewCallsLeaveALine(t *testing.T) {
	f := crewTest(t, "anna", "ben", "eva")
	direct, err := f.repo.OpenDirect(f.users["anna"], f.users["ben"])
	f.must(err)
	began := time.Now().Add(-time.Hour).Truncate(time.Second)

	// Nobody picks up: it counts as unread for the other one, and brings the conversation into the list
	f.equal("not yet in the list of Ben", f.view(direct, "ben").Closed, true)
	missed := f.call(direct, true, began, "anna")
	f.must(f.repo.KeepCall(missed))
	sent := f.ends(missed, 25*time.Second)
	f.equal("told", sent.Fresh, true)
	f.equal("line", sent.Message.Body, models.CrewSystemMissed)
	f.equal("from", sent.Message.AuthorID, f.users["anna"])
	f.equal("answered", sent.Message.Call.Answered, false)
	f.equal("rang", sent.Message.Call.Seconds, 25)
	ben := f.view(direct, "ben")
	f.equal("Ben", []any{ben.Closed, ben.Unread, ben.LastMessageAt.Valid}, []any{false, 1, true})
	f.equal("Anna", f.view(direct, "anna").Unread, 0)
	waiting, err := f.repo.Waiting(f.users["ben"])
	f.must(err)
	f.equal("number at the icon", waiting.Count, 1)
	f.equal("a second time nothing happens", f.ends(missed, time.Minute).Fresh, false)

	// Answered: how long it took, and nothing is unread
	f.must(f.repo.MarkRead(direct, f.users["ben"], sent.Message.ID))
	talked := f.ends(f.call(direct, true, began, "ben", "anna"), 130*time.Second)
	f.equal("without having been written down before", talked.Fresh, true)
	f.equal("talked", []any{talked.Message.Body, talked.Message.Call.Seconds, talked.Message.Call.Answered, talked.Message.Call.Count}, []any{models.CrewSystemCall, 120, true, 2})
	f.equal("nobody missed it", f.view(direct, "anna").Unread, 0)

	// It stands in the log, in what is caught up on and in the list
	access, err := f.repo.Access(direct, f.users["anna"])
	f.must(err)
	page, err := f.repo.Page(access, 0, 0, 0)
	f.must(err)
	f.equal("lines", len(page.Messages), 2)
	last := page.Messages[1].Call
	f.equal("when", last.StartedAt.Equal(began) && last.EndedAt.Equal(began.Add(130*time.Second)), true)
	f.equal("who, the caller first", []string{last.People[0].UserID, last.People[1].UserID}, []string{f.users["ben"], f.users["anna"]})
	changes, err := f.repo.Changes(access, page.Messages[0].Rev)
	f.must(err)
	f.equal("caught up", changes.Messages[0].Call.Seconds, 120)
	lines, err := f.repo.Lines(f.users["anna"])
	f.must(err)
	f.equal("in the list", []any{len(lines), lines[0].Last.Body, lines[0].Last.Call.Seconds}, []any{1, "", 120})
	chats := models.CrewDigestOf([]models.CrewChannelView{f.view(direct, "anna")}, 3).Chats
	f.must(f.repo.LastLines(f.users["anna"], chats))
	f.equal("on the dashboard", chats[0].Last.Call.Seconds, 120)
	f.send(direct, "ben", "bis später")
	lines, err = f.repo.Lines(f.users["anna"])
	f.must(err)
	f.equal("then a message again", []any{lines[0].Last.Body, lines[0].Last.Call == nil}, []any{"bis später", true})
}

func TestCrewCallsInAChannel(t *testing.T) {
	f := crewTest(t, "anna", "ben", "eva")
	id, err := f.repo.CreateChannel(f.home("anna"), f.users["anna"], models.CrewKindVoice, "Runde", "", true, 20)
	f.must(err)
	began := time.Now().Add(-time.Hour)

	f.equal("only looked in", f.ends(f.call(id, false, began, "anna"), 2*time.Second).Fresh, false)
	f.equal("nothing stays of it", f.count(`SELECT COUNT(*) FROM crew_calls WHERE channel_id = ?`, id), 0)
	alone := f.ends(f.call(id, false, began, "anna"), 3*time.Minute)
	f.equal("alone", []any{alone.Message.Body, alone.Message.Call.Answered, alone.Message.Call.Seconds}, []any{models.CrewSystemCall, false, 180})
	round := f.ends(f.call(id, false, began, "ben", "anna", "eva"), 45*time.Minute)
	f.equal("all three", []any{round.Message.Call.Count, round.Message.Call.Seconds}, []any{3, 2700})
	f.equal("a conversation is no news", f.view(id, "eva").Unread, 0)
	hits, err := f.repo.Search(f.users["anna"], "call", "")
	f.must(err)
	f.equal("nothing to find", len(hits), 0)

	// Nobody gets back in after their account is gone, the line stays with the others
	f.must(NewShoppingListRepository(f.repo.db).EnsureSchema())
	late := f.call(id, false, began, "eva", "ben")
	f.must(f.repo.KeepCall(late))
	f.must(f.repo.DeleteUserData(f.users["eva"]))
	f.must(NewAccountRepository(f.repo.db).Erase(f.users["eva"]))
	f.ends(late, time.Hour)
	f.equal("traces", f.count(`SELECT COUNT(*) FROM crew_call_people WHERE user_id = ?`, f.users["eva"])+f.count(`SELECT COUNT(*) FROM crew_calls WHERE caller_id = ?`, f.users["eva"])+
		f.count(`SELECT COUNT(*) FROM crew_messages WHERE author_id = ? AND body = 'call'`, f.users["eva"]), 0)
	access, err := f.repo.Access(id, f.users["anna"])
	f.must(err)
	page, err := f.repo.Page(access, 0, 0, 0)
	f.must(err)
	f.equal("still a conversation", []any{page.Messages[len(page.Messages)-1].Call.Answered, page.Messages[len(page.Messages)-1].Call.Count}, []any{true, 1})

	f.must(f.repo.DeleteChannel(id, f.users["anna"]))
	f.equal("gone with the channel", f.count(`SELECT COUNT(*) FROM crew_calls WHERE channel_id = ?`, id), 0)
	f.equal("a call that ends after its channel", f.ends(f.call(id, false, began, "anna", "ben"), time.Hour).Fresh, false)
	f.equal("leaves nothing", f.count(`SELECT COUNT(*) FROM crew_calls WHERE channel_id = ?`, id), 0)
}

func TestCrewCallsAfterARestart(t *testing.T) {
	f := crewTest(t, "anna", "ben")
	direct, err := f.repo.OpenDirect(f.users["anna"], f.users["ben"])
	f.must(err)
	now := time.Now()
	call := f.call(direct, true, now.Add(-10*time.Minute).Truncate(time.Millisecond), "anna", "ben")
	f.must(f.repo.KeepCall(call))

	open, err := f.repo.OpenCall(direct, now)
	f.must(err)
	f.equal("goes on", open != nil && open.ID == call.ID && open.Started.Equal(call.Started) && open.Answered.Equal(call.Answered) && len(open.People) == 2 && open.Ended.IsZero(), true)
	open.Server = "two"
	f.must(f.repo.KeepCall(*open))
	f.equal("the old server has nothing to say any more", f.ends(call, 11*time.Minute).Fresh, false)

	// The new one goes away without a word too
	f.must(f.repo.SeeCalls("two", []string{call.ID}, now.Add(time.Minute)))
	late := now.Add(time.Minute + models.CrewCallLost + time.Second)
	none, err := f.repo.OpenCall(direct, late)
	f.must(err)
	f.equal("too late to go on", none == nil, true)
	lost, err := f.repo.LostCalls(late)
	f.must(err)
	for _, l := range lost {
		if l.ID != call.ID {
			continue
		}
		sent, err := f.repo.EndCall(l)
		f.must(err)
		f.equal("ended when it was last seen", []any{sent.Fresh, sent.Message.Call.Seconds}, []any{true, int((11*time.Minute - 10*time.Second) / time.Second)})
		return
	}
	t.Error("nobody finds the call that was lost")
}
