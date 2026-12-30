package repository

import (
	"errors"
	"fmt"
	"os"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"fulmio/backend/internal/config"
	"fulmio/backend/internal/db"
	"fulmio/backend/internal/models"
)

type crewFixture struct {
	*testing.T
	repo  *CrewRepository
	users map[string]string // name → id
	homes map[string]string // name → server that belongs to them
}

// crewTest connects to a test database, or skips the test. It writes accounts
// and channels, so unlike the other opt-in tests it has no fallback to cmd/.env:
//
//	CREW_DB_ENV=/path/to/test.env go test ./internal/repository -run TestCrew -v
func crewTest(t *testing.T, names ...string) *crewFixture {
	t.Helper()
	envFile := os.Getenv("CREW_DB_ENV")
	if envFile == "" {
		t.Skip("set CREW_DB_ENV to the env file of a test database")
	}
	if err := config.LoadEnvFile(envFile); err != nil {
		t.Fatalf("load env: %v", err)
	}
	cfg, err := db.GetConfigFromEnv()
	if err != nil {
		t.Fatalf("db config: %v", err)
	}
	conn, err := db.NewConnection(cfg)
	if err != nil {
		t.Fatalf("db connect: %v", err)
	}
	t.Cleanup(func() { conn.Close() })
	f := &crewFixture{T: t, repo: NewCrewRepository(conn), users: map[string]string{}, homes: map[string]string{}}
	f.must(NewUserRepository(conn).EnsureSchema())
	f.must(f.repo.EnsureSchema())
	f.must(f.repo.EnsureSchema()) // every start runs it again
	for _, name := range names {
		id := uuid.New().String()
		if _, err := conn.Exec(`INSERT INTO users (id, username, password) VALUES (?, ?, 'x')`, id, name+"_"+id[:8]); err != nil {
			t.Fatalf("user: %v", err)
		}
		f.users[name] = id
		t.Cleanup(func() {
			if err := f.repo.DeleteUserData(id); err != nil {
				t.Errorf("clean up: %v", err)
			}
			conn.Exec(`DELETE FROM users WHERE id = ?`, id)
		})
	}
	return f
}

// trashed says whether a file is about to be deleted now.
func (f *crewFixture) trashed(key string) bool {
	f.Helper()
	due, err := f.repo.DueTrash(time.Now().Add(time.Second), 100000)
	f.must(err)
	return slices.ContainsFunc(due, func(file CrewTrashed) bool { return file.Key == key })
}

func (f *crewFixture) must(err error) {
	f.Helper()
	if err != nil {
		f.Fatal(err)
	}
}

func (f *crewFixture) wants(err, want error) {
	f.Helper()
	if !errors.Is(err, want) {
		f.Errorf("got error %v, want %v", err, want)
	}
}

// home is a server of somebody with everybody else in it.
func (f *crewFixture) home(owner string) string {
	f.Helper()
	if f.homes[owner] == "" {
		id, _, err := f.repo.CreateServer(f.users[owner], "Server von "+owner, 20)
		f.must(err)
		link, err := f.repo.CreateInvite(id, f.users[owner])
		f.must(err)
		for name, user := range f.users {
			if name != owner {
				_, err := f.repo.JoinByInvite(link.Code, user)
				f.must(err)
			}
		}
		f.homes[owner] = id
	}
	return f.homes[owner]
}

func (f *crewFixture) role(server, who, role string) {
	f.Helper()
	_, err := f.repo.db.Exec(`UPDATE crew_server_members SET role = ? WHERE server_id = ? AND user_id = ?`, role, server, f.users[who])
	f.must(err)
}

func (f *crewFixture) channel(owner string, public bool) string {
	f.Helper()
	id, err := f.repo.CreateChannel(f.home(owner), f.users[owner], models.CrewKindText, "Test", "", public, 20)
	f.must(err)
	return id
}

func (f *crewFixture) send(channel, author, body string, reply ...int64) CrewSent {
	f.Helper()
	draft := CrewDraft{ChannelID: channel, AuthorID: f.users[author], ClientID: uuid.New().String(), Body: body}
	if len(reply) > 0 {
		draft.ReplyTo = reply[0]
	}
	sent, err := f.repo.Send(draft)
	f.must(err)
	return sent
}

// reads lists what somebody finds in a channel, without the system lines.
func (f *crewFixture) reads(channel, who string) []string {
	f.Helper()
	access, err := f.repo.Access(channel, f.users[who])
	f.must(err)
	page, err := f.repo.Page(access, 0, 0, 0)
	f.must(err)
	bodies := []string{}
	for _, m := range page.Messages {
		if m.AuthorKind != models.CrewAuthorSystem {
			bodies = append(bodies, m.Body)
		}
	}
	return bodies
}

func (f *crewFixture) view(channel, who string) models.CrewChannelView {
	f.Helper()
	channels, err := f.repo.ChannelsFor(f.users[who])
	f.must(err)
	for _, c := range channels {
		if c.ID == channel {
			return c
		}
	}
	return models.CrewChannelView{}
}

func (f *crewFixture) equal(what string, got, want any) {
	f.Helper()
	if !reflect.DeepEqual(got, want) {
		f.Errorf("%s: got %v, want %v", what, got, want)
	}
}

func TestCrewPrivateStaysPrivate(t *testing.T) {
	f := crewTest(t, "anna", "ben", "eva")
	id := f.channel("anna", false)
	secret := f.send(id, "anna", "geheim")

	_, err := f.repo.Access(id, f.users["eva"])
	f.wants(err, ErrCrewNotFound)
	f.equal("Eva's list", f.view(id, "eva").ID, "")
	_, err = f.repo.Leave(id, f.users["eva"])
	f.wants(err, ErrCrewNotFound)
	_, err = f.repo.Send(CrewDraft{ChannelID: id, AuthorID: f.users["eva"], ClientID: uuid.New().String(), Body: "hallo"})
	f.wants(err, ErrCrewNotFound)
	_, err = f.repo.React(secret.Message.ID, f.users["eva"], "thumb", true)
	f.wants(err, ErrCrewNotFound)
	_, err = f.repo.Delete(secret.Message.ID, f.users["eva"])
	f.wants(err, ErrCrewNotFound)
	f.wants(f.repo.RenameChannel(id, f.users["eva"], "x", ""), ErrCrewNotFound)
	_, err = f.repo.AddMember(id, f.users["eva"], f.users["eva"])
	f.wants(err, ErrCrewNotFound)
	hits, err := f.repo.Search(f.users["eva"], "geheim", id)
	f.must(err)
	f.equal("Eva's search", len(hits), 0)

	_, err = f.repo.AddMember(id, f.users["anna"], f.users["ben"])
	f.must(err)
	f.equal("Ben reads", f.reads(id, "ben"), []string{"geheim"})
	f.equal("Ben starts without unread messages", f.view(id, "ben").Unread, 0)
	f.wants(f.repo.RenameChannel(id, f.users["ben"], "x", ""), ErrCrewForbidden)
	_, err = f.repo.Edit(secret.Message.ID, f.users["ben"], "gefälscht", nil)
	f.wants(err, ErrCrewForbidden)
	_, err = f.repo.Delete(secret.Message.ID, f.users["ben"])
	f.wants(err, ErrCrewForbidden)

	f.must(f.repo.RemoveMember(id, f.users["anna"], f.users["ben"]))
	_, err = f.repo.Access(id, f.users["ben"])
	f.wants(err, ErrCrewNotFound)

	members, err := f.repo.Members(id)
	f.must(err)
	f.equal("members", len(members), 1)
}

func TestCrewGoingPublicKeepsTheHistory(t *testing.T) {
	f := crewTest(t, "anna", "ben", "eva", "max")
	id := f.channel("anna", false)
	_, err := f.repo.AddMember(id, f.users["anna"], f.users["ben"])
	f.must(err)
	_, err = f.repo.AddMember(id, f.users["ben"], f.users["eva"])
	f.wants(err, ErrCrewForbidden)
	early := f.send(id, "ben", "vorher")
	late, err := f.repo.LeaveServer(f.home("anna"), f.users["max"])
	f.must(err)
	f.equal("Max only knows the open channel", len(late.Lost), 1)
	f.must(f.repo.SetVisibility(id, f.users["anna"], true, false))
	f.send(id, "anna", "nachher", early.Message.ID)

	f.equal("Ben", f.reads(id, "ben"), []string{"vorher", "nachher"})
	f.equal("Eva is in without doing anything", f.reads(id, "eva"), []string{"nachher"})
	f.equal("Eva sees that something is missing", f.view(id, "eva").HistoryHidden, true)
	f.equal("only what is new is unread", f.view(id, "eva").Unread, 1)
	access, err := f.repo.Access(id, f.users["eva"])
	f.must(err)
	page, err := f.repo.Page(access, 0, 0, 0)
	f.must(err)
	for _, m := range page.Messages {
		if m.Reply != nil || (m.Body == "nachher" && !m.ReplyGone) {
			t.Errorf("the quote shows Eva the earlier message: %+v", m)
		}
	}
	changes, err := f.repo.Changes(access, 0)
	f.must(err)
	for _, m := range changes.Messages {
		if m.ID < access.VisibleFrom {
			t.Errorf("the changes show Eva an earlier message: %q", m.Body)
		}
	}
	hits, err := f.repo.Search(f.users["eva"], "vorher", "")
	f.must(err)
	f.equal("Eva's search", len(hits), 0)
	_, err = f.repo.React(early.Message.ID, f.users["eva"], "thumb", true)
	f.wants(err, ErrCrewNotFound)

	// Private again: who is in stays, who comes to the server now does not get in, and once
	// added not the old part either
	f.must(f.repo.SetVisibility(id, f.users["anna"], false, false))
	f.equal("Eva stays", f.reads(id, "eva"), []string{"nachher"})
	_, err = f.repo.AddMember(id, f.users["anna"], f.users["max"])
	f.wants(err, ErrCrewNotInServer)
	_, _, err = f.repo.Invite(f.home("anna"), f.users["anna"], f.users["max"], "max")
	f.must(err)
	_, err = f.repo.AnswerInvitation(f.home("anna"), f.users["max"], true)
	f.must(err)
	_, err = f.repo.Access(id, f.users["max"])
	f.wants(err, ErrCrewNotFound)
	_, err = f.repo.AddMember(id, f.users["anna"], f.users["max"])
	f.must(err)
	f.equal("Max", f.reads(id, "max"), []string{"nachher"})

	// A moderator who came later manages the channel, but not what was said before
	f.must(f.repo.SetRole(f.home("anna"), f.users["anna"], f.users["eva"], models.CrewRoleMod))
	f.wants(f.repo.SetVisibility(id, f.users["eva"], true, true), ErrCrewForbidden)
	f.equal("Eva still reads only the new part", f.reads(id, "eva"), []string{"nachher"})
	f.equal("who may release it", []bool{f.view(id, "anna").KnowsPast, f.view(id, "eva").KnowsPast}, []bool{true, false})

	// Released on purpose
	f.must(f.repo.SetVisibility(id, f.users["anna"], true, true))
	f.equal("Max after the release", f.reads(id, "max"), []string{"vorher", "nachher"})
}

func TestCrewMessages(t *testing.T) {
	f := crewTest(t, "anna", "ben")
	id := f.channel("anna", true)
	var annaName string
	f.must(f.repo.db.Get(&annaName, `SELECT username FROM users WHERE id = ?`, f.users["anna"]))
	draft := CrewDraft{ChannelID: id, AuthorID: f.users["ben"], ClientID: uuid.New().String(), Body: "Hallo @" + annaName + " 🎉"}
	first, err := f.repo.Send(draft)
	f.must(err)
	again, err := f.repo.Send(draft)
	f.must(err)
	f.equal("sent twice", []any{again.Message.ID, again.Fresh, first.Fresh}, []any{first.Message.ID, false, true})
	f.equal("body", first.Message.Body, draft.Body)
	f.equal("mentioned", first.Mentioned, []string{f.users["anna"]})
	view := f.view(id, "anna")
	f.equal("Anna's badge", []int{view.Unread, view.Mentions}, []int{1, 1})
	f.equal("Ben's badge", f.view(id, "ben").Unread, 0)

	before := first.Channel.Rev
	for _, on := range []bool{true, true, false, true} {
		_, err = f.repo.React(first.Message.ID, f.users["anna"], "heart", on)
		f.must(err)
	}
	edited, err := f.repo.Edit(first.Message.ID, f.users["ben"], "Hallo", nil)
	f.must(err)
	f.equal("edited", []any{edited.Message.Body, edited.Message.EditedAt.Valid, len(edited.Message.Reactions)}, []any{"Hallo", true, 1})
	f.equal("a repeated tap changes nothing", edited.Channel.Rev, before+4)
	f.equal("the mention is gone with the edit", f.view(id, "anna").Mentions, 0)

	answer := f.send(id, "anna", "Selber", first.Message.ID)
	f.equal("quote", answer.Message.Reply.Body, "Hallo")
	f.must(f.repo.MarkRead(id, f.users["anna"], answer.Message.ID))
	f.must(f.repo.MarkRead(id, f.users["anna"], first.Message.ID))
	f.equal("read does not go back", f.view(id, "anna").LastReadID, answer.Message.ID)

	gone, err := f.repo.Delete(first.Message.ID, f.users["anna"]) // who runs the channel may
	f.must(err)
	f.equal("deleted", []any{gone.Message.Deleted, gone.Message.Body, len(gone.Message.Reactions)}, []any{true, "", 0})
	f.equal("page", f.reads(id, "ben"), []string{"Selber"})
	var stored string
	f.must(f.repo.db.Get(&stored, `SELECT body FROM crew_messages WHERE id = ?`, first.Message.ID))
	f.equal("the text is really gone", stored, "")

	access, err := f.repo.Access(id, f.users["ben"])
	f.must(err)
	changes, err := f.repo.Changes(access, before)
	f.must(err)
	kinds := []bool{}
	for _, m := range changes.Messages {
		kinds = append(kinds, m.Deleted)
	}
	f.equal("a device that was offline learns of the answer and the deletion", kinds, []bool{false, true})
	f.equal("up to", changes.Rev, access.Channel.Rev)
}

func TestCrewImages(t *testing.T) {
	f := crewTest(t, "anna", "ben")
	id := f.channel("anna", false)
	_, err := f.repo.AddMember(id, f.users["anna"], f.users["ben"])
	f.must(err)
	upload := func(who string, age time.Duration) string {
		image := models.CrewImage{ID: uuid.New().String(), ChannelID: id, UploaderID: f.users[who], Mime: "image/jpeg", Width: 4, Height: 3, Size: 9, CreatedAt: time.Now().Add(-age)}
		image.StorageKey = "crew/" + image.ID
		f.must(f.repo.AddImage(image))
		return image.ID
	}
	mine, foreign, forgotten := upload("anna", 0), upload("ben", 0), upload("anna", 48*time.Hour)
	send := func(images ...string) (CrewSent, error) {
		return f.repo.Send(CrewDraft{ChannelID: id, AuthorID: f.users["anna"], ClientID: uuid.New().String(), ImageIDs: images})
	}
	_, err = send(mine, foreign)
	f.wants(err, ErrCrewBadImage)
	sent, err := send(mine)
	f.must(err)
	f.equal("image", sent.Message.Images[0].ID, mine)
	_, err = send(mine)
	f.wants(err, ErrCrewBadImage)
	trashed := func() []bool {
		return []bool{f.trashed("crew/" + forgotten), f.trashed("crew/" + mine), f.trashed("crew/" + foreign)}
	}
	f.equal("nothing to delete yet", trashed(), []bool{false, false, false})
	f.must(f.repo.SweepImages(time.Now().Add(-24 * time.Hour)))
	f.equal("what was never sent goes after a day", trashed(), []bool{true, false, false})
	_, err = f.repo.Delete(sent.Message.ID, f.users["anna"])
	f.must(err)
	f.equal("the message takes its picture along", trashed(), []bool{true, true, false})
	f.must(f.repo.DeleteChannel(id, f.users["anna"]))
	f.equal("and the channel the rest", trashed(), []bool{true, true, true})
}

func TestCrewPagesAndOrder(t *testing.T) {
	f := crewTest(t, "anna", "ben")
	id := f.channel("anna", false)
	_, err := f.repo.AddMember(id, f.users["anna"], f.users["ben"])
	f.must(err)
	// Two people at once: every message gets its own number, in the order of the ids
	var wg sync.WaitGroup
	for i := range 130 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			who := []string{"anna", "ben"}[i%2]
			if _, err := f.repo.Send(CrewDraft{ChannelID: id, AuthorID: f.users[who], ClientID: uuid.New().String(), Body: fmt.Sprint(i)}); err != nil {
				t.Error(err)
			}
		}()
	}
	wg.Wait()
	access, err := f.repo.Access(id, f.users["anna"])
	f.must(err)
	ids, revs := []int64{}, []int64{}
	page, err := f.repo.Page(access, 0, 0, 0)
	f.must(err)
	for {
		part, numbers := []int64{}, []int64{}
		for _, m := range page.Messages {
			part, numbers = append(part, m.ID), append(numbers, m.Rev)
		}
		ids, revs = append(part, ids...), append(numbers, revs...)
		if !page.MoreBefore {
			break
		}
		page, err = f.repo.Page(access, page.Messages[0].ID, 0, 0)
		f.must(err)
	}
	f.equal("all messages, and the line that Ben joined", len(ids), 131)
	f.equal("ids and numbers rise together", []bool{slices.IsSorted(ids), slices.IsSorted(revs)}, []bool{true, true})
	f.equal("no number twice", len(slices.Compact(slices.Clone(revs))), 131)

	around, err := f.repo.Page(access, 0, 0, ids[70])
	f.must(err)
	f.equal("around", []any{around.Messages[0].ID, around.Messages[len(around.Messages)-1].ID, around.MoreBefore, around.MoreAfter}, []any{ids[21], ids[120], true, true})
	after, err := f.repo.Page(access, 0, ids[100], 0)
	f.must(err)
	f.equal("after", []any{len(after.Messages), after.Messages[0].ID, after.MoreAfter}, []any{30, ids[101], false})
	changes, err := f.repo.Changes(access, 0)
	f.must(err)
	f.equal("131 changes fit", []any{len(changes.Messages), changes.Reset}, []any{131, false})
	hits, err := f.repo.Search(f.users["ben"], "%", "")
	f.must(err)
	f.equal("a percent sign is just a character", len(hits), 0)
}

func TestCrewDirect(t *testing.T) {
	f := crewTest(t, "anna", "ben", "eva")
	anna, ben, eva := f.users["anna"], f.users["ben"], f.users["eva"]
	view := func(user, id string) *models.CrewChannelView {
		t.Helper()
		channels, err := f.repo.ChannelsFor(user)
		f.must(err)
		if i := slices.IndexFunc(channels, func(c models.CrewChannelView) bool { return c.ID == id }); i >= 0 {
			return &channels[i]
		}
		return nil
	}

	// Both begin at once, several times over: still one conversation
	ids, wait := make([]string, 8), sync.WaitGroup{}
	for i := range ids {
		wait.Go(func() {
			from, to := anna, ben
			if i%2 == 1 {
				from, to = ben, anna
			}
			id, err := f.repo.OpenDirect(from, to)
			if err != nil {
				t.Error(err)
			}
			ids[i] = id
		})
	}
	wait.Wait()
	id := ids[0]
	if slices.ContainsFunc(ids, func(other string) bool { return other != id }) {
		t.Fatalf("%v", ids)
	}

	// Somebody who has only been chosen does not see it yet
	quiet, err := f.repo.OpenDirect(eva, anna)
	f.must(err)
	if v := view(anna, quiet); v == nil || !v.Closed {
		t.Errorf("%+v", v)
	}
	if v := view(eva, quiet); v == nil || v.Closed || v.PeerID != anna || !strings.HasPrefix(v.Name, "anna_") || v.OwnerID != "" || v.MemberCount != 2 {
		t.Errorf("%+v", v)
	}
	send := func(from, channel, text string) int64 {
		t.Helper()
		sent, err := f.repo.Send(CrewDraft{ChannelID: channel, AuthorID: from, ClientID: uuid.New().String(), Body: text})
		f.must(err)
		return sent.Message.ID
	}
	first := send(anna, id, "Hallo")
	if v := view(ben, id); v.Closed || v.Unread != 1 || !strings.HasPrefix(v.Name, "anna_") {
		t.Errorf("%+v", v)
	}

	// Put away until the next message, only for the one who did it
	f.must(f.repo.CloseDirect(id, ben))
	if !view(ben, id).Closed || view(anna, id).Closed {
		t.Error("closed for the wrong one")
	}
	send(anna, id, "Noch da?")
	if view(ben, id).Closed {
		t.Error("a new message does not bring it back")
	}
	f.must(f.repo.CloseDirect(id, ben))
	if again, err := f.repo.OpenDirect(ben, anna); err != nil || again != id || view(ben, id).Closed {
		t.Errorf("%v %v", again, err)
	}

	// Nobody gets in, and nobody has more to say than the other
	if _, err := f.repo.Access(id, eva); !errors.Is(err, ErrCrewNotFound) {
		t.Error("a third one reads along", err)
	}
	// The server itself still needs the channel, for agents and calls
	if _, err := f.repo.Whole(id); err != nil {
		t.Error(err)
	}
	_, err = f.repo.DeleteServer(f.home("anna"), anna)
	f.must(err)
	for what, err := range map[string]error{
		"add":     func() error { _, err := f.repo.AddMember(id, anna, eva); return err }(),
		"remove":  f.repo.RemoveMember(id, anna, ben),
		"rename":  f.repo.RenameChannel(id, anna, "x", ""),
		"publish": f.repo.SetVisibility(id, anna, true, true),
		"delete":  f.repo.DeleteChannel(id, anna),
		"leave":   func() error { _, err := f.repo.Leave(id, anna); return err }(),
	} {
		if !errors.Is(err, ErrCrewForbidden) {
			t.Errorf("%s: %v", what, err)
		}
	}
	if _, err := f.repo.Delete(first, ben); !errors.Is(err, ErrCrewForbidden) {
		t.Error("somebody deletes the words of the other", err)
	}

	people, err := f.repo.Acquaintances(anna)
	f.must(err)
	if len(people) != 1 || people[0].UserID != ben {
		t.Errorf("only those with words between them: %+v", people)
	}

	// The account of one goes, the other keeps what was written
	err = f.repo.DeleteUserData(ben)
	f.must(err)
	if v := view(anna, id); v == nil || v.PeerID != "" || v.Name != "" || v.MemberCount != 1 {
		t.Errorf("%+v", v)
	}
	err = f.repo.DeleteUserData(anna)
	f.must(err)
	if _, err := f.repo.Whole(id); !errors.Is(err, ErrCrewNotFound) {
		t.Error("a conversation of nobody stays behind", err)
	}
}

func TestCrewDigestLines(t *testing.T) {
	f := crewTest(t, "anna", "ben")
	id := f.channel("anna", false)
	f.send(id, "anna", "von früher")
	f.must(f.repo.SetVisibility(id, f.users["anna"], true, false))
	last := func(who string) *models.CrewReply {
		t.Helper()
		chats := models.CrewDigestOf([]models.CrewChannelView{f.view(id, who)}, 3).Chats
		f.equal("chats", len(chats), 1)
		f.must(f.repo.LastLines(f.users[who], chats))
		return chats[0].Last
	}
	if line := last("ben"); line != nil {
		t.Errorf("Ben is shown what was written before the channel went public: %+v", line)
	}
	if line := last("anna"); line == nil || line.Body != "von früher" {
		t.Errorf("a line about somebody joining hides the last message: %+v", line)
	}
	gone := f.send(id, "anna", "und\nweg")
	if line := last("ben"); line == nil || line.Body != "und weg" || !strings.HasPrefix(line.AuthorName, "anna_") {
		t.Errorf("%+v", line)
	}
	_, err := f.repo.Delete(gone.Message.ID, f.users["anna"])
	f.must(err)
	if line := last("ben"); line != nil {
		t.Errorf("a deleted message is still shown: %+v", line)
	}
}

func TestCrewFiles(t *testing.T) {
	f := crewTest(t, "anna", "ben")
	anna, ben := f.users["anna"], f.users["ben"]
	id, err := f.repo.OpenDirect(anna, ben)
	f.must(err)
	uploads := 0
	upload := func(by, name string, size int64) string {
		t.Helper()
		// Files stand in the order of their upload, two in the same millisecond in any
		uploads++
		stored := models.CrewImage{ID: uuid.New().String(), ChannelID: id, UploaderID: by, Mime: models.CrewMimeFile, Size: size, Name: name, CreatedAt: time.Now().Add(time.Duration(uploads) * time.Millisecond)}
		stored.StorageKey = "crew/test/" + stored.ID
		f.must(f.repo.AddImage(stored))
		return stored.ID
	}
	draft := func(text string, images, files []string) CrewDraft {
		return CrewDraft{ChannelID: id, AuthorID: anna, ClientID: uuid.New().String(), Body: text, ImageIDs: images, FileIDs: files}
	}
	picture, plan, table := upload(anna, "", 100), upload(anna, "Bauplan_2027.pdf", 2000), upload(anna, "Kosten.xlsx", 300)
	bens := upload(ben, "geheim.txt", 5)

	// A file cannot be slipped in as a picture, and not what somebody else has uploaded
	for what, d := range map[string]CrewDraft{"file as picture": draft("x", []string{plan}, nil), "picture as file": draft("x", nil, []string{picture}), "of somebody else": draft("x", nil, []string{bens})} {
		if _, err := f.repo.Send(d); !errors.Is(err, ErrCrewBadImage) {
			t.Errorf("%s: %v", what, err)
		}
	}
	sent, err := f.repo.Send(draft("", []string{picture}, []string{plan, table}))
	f.must(err)
	if m := sent.Message; len(m.Images) != 1 || len(m.Files) != 2 || m.Files[0].Name != "Bauplan_2027.pdf" || m.Files[0].Size != 2000 {
		t.Errorf("%+v", m)
	}
	if _, err := f.repo.Send(draft("nochmal", nil, []string{plan})); !errors.Is(err, ErrCrewBadImage) {
		t.Error("a file in two messages", err)
	}
	if used, err := f.repo.StorageUsed(anna); err != nil || used != 2400 {
		t.Errorf("%d %v", used, err)
	}

	answer, err := f.repo.Send(CrewDraft{ChannelID: id, AuthorID: ben, ClientID: uuid.New().String(), Body: "Danke", ReplyTo: sent.Message.ID})
	f.must(err)
	if r := answer.Message.Reply; r == nil || !r.HasImages || !r.HasFiles {
		t.Errorf("%+v", r)
	}
	// Found by the name, with an underscore that stands for itself
	hits, err := f.repo.Search(ben, "plan_2027", "")
	f.must(err)
	if len(hits) != 1 || hits[0].File != "Bauplan_2027.pdf" || hits[0].ID != sent.Message.ID {
		t.Errorf("%+v", hits)
	}
	if hits, _ := f.repo.Search(ben, "danke", ""); len(hits) != 1 || hits[0].File != "" {
		t.Errorf("%+v", hits)
	}

	_, err = f.repo.Delete(sent.Message.ID, anna)
	f.must(err)
	for _, id := range []string{picture, plan, table} {
		if !f.trashed("crew/test/" + id) {
			t.Error("a file stays behind")
		}
	}
	if used, _ := f.repo.StorageUsed(anna); used != 0 {
		t.Errorf("deleting gives no room back: %d", used)
	}
	f.must(f.repo.SweepImages(time.Now().Add(time.Minute)))
	if !f.trashed("crew/test/" + bens) {
		t.Error("what was never sent stays")
	}
}
