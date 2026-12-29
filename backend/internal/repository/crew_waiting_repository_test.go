package repository

import (
	"fmt"
	"slices"
	"testing"

	"fulmio/backend/internal/models"
	"github.com/google/uuid"
)

func TestCrewWaitingFollowsReading(t *testing.T) {
	f := crewTest(t, "anna", "ben", "eva")
	loud, quiet := f.channel("anna", true), f.channel("anna", true)
	f.must(f.repo.SetNotify(quiet, f.users["ben"], models.CrewNotifyNone))
	waiting := func(who string) models.CrewWaiting {
		t.Helper()
		w, err := f.repo.Waiting(f.users[who])
		f.must(err)
		return w
	}
	before := waiting("ben")
	f.equal("at the beginning", before.Count, 0)

	name := ""
	f.must(f.repo.db.Get(&name, `SELECT username FROM users WHERE id = ?`, f.users["ben"]))
	f.send(loud, "anna", "Hallo zusammen")
	last := f.send(loud, "anna", "@"+name+" kommst du?")
	f.send(quiet, "anna", "@"+name+" hört mich keiner")
	direct, err := f.repo.OpenDirect(f.users["anna"], f.users["ben"])
	f.must(err)
	f.send(direct, "anna", "eins")
	f.send(direct, "anna", "zwei")

	w := waiting("ben")
	f.equal("one mention and two direct messages", w.Count, 3)
	f.equal("loud channel", slices.Contains(w.Tags, "crew-"+loud), true)
	f.equal("direct", slices.Contains(w.Tags, "crew-"+direct), true)
	f.equal("muted channel", slices.Contains(w.Tags, "crew-"+quiet), false)
	f.equal("who has written it", waiting("anna").Count, 0)
	f.equal("chatter counts for nobody, but its message is still news", [2]any{waiting("eva").Count, slices.Contains(waiting("eva").Tags, "crew-"+loud)}, [2]any{0, true})
	// The number is the same the list of channels leads to
	hot := 0
	views, err := f.repo.ChannelsFor(f.users["ben"])
	f.must(err)
	for _, c := range views {
		if c.Notify == models.CrewNotifyNone || c.Closed {
			continue
		}
		if c.Kind == models.CrewKindDirect {
			hot += c.Unread
		} else {
			hot += c.Mentions
		}
	}
	f.equal("same as on the page", w.Count, hot)

	f.must(f.repo.MarkRead(loud, f.users["ben"], last.Message.ID))
	w = waiting("ben")
	f.equal("after reading", w.Count, 2)
	f.equal("read channel", slices.Contains(w.Tags, "crew-"+loud), false)

	own, err := f.repo.OwnAmong(f.users["eva"], []string{direct, loud})
	f.must(err)
	f.equal("calls of others stay hidden", own, []string{loud})
}

func TestCrewLargeServersStartQuiet(t *testing.T) {
	f := crewTest(t, "anna", "ben", "eva")
	server, _, err := f.repo.CreateServer(f.users["anna"], "Verein", 20)
	f.must(err)
	link, err := f.repo.CreateInvite(server, f.users["anna"])
	f.must(err)
	level := func(who string) (levels [2]string) {
		t.Helper()
		f.must(f.repo.db.Get(&levels[0], `SELECT notify FROM crew_server_members WHERE server_id = ? AND user_id = ?`, server, f.users[who]))
		f.must(f.repo.db.Get(&levels[1], `SELECT MIN(m.notify) FROM crew_members m JOIN crew_channels c ON c.id = m.channel_id WHERE c.server_id = ? AND m.user_id = ?`, server, f.users[who]))
		return levels
	}
	_, err = f.repo.JoinByInvite(link.Code, f.users["ben"])
	f.must(err)
	f.equal("small server", level("ben"), [2]string{"all", "all"})

	// Filled up with accounts that do not exist, only their number counts
	t.Cleanup(func() { f.repo.db.Exec(`DELETE FROM crew_server_members WHERE server_id = ?`, server) })
	for i := 2; i < models.CrewLargeServer; i++ {
		if _, err := f.repo.db.Exec(`INSERT INTO crew_server_members (server_id, user_id, joined_at) VALUES (?, ?, NOW())`, server, uuid.New().String()); err != nil {
			t.Fatal(fmt.Errorf("fill: %w", err))
		}
	}
	_, err = f.repo.JoinByInvite(link.Code, f.users["eva"])
	f.must(err)
	f.equal("large server", level("eva"), [2]string{"mentions", "mentions"})
	f.equal("who was there before keeps it", level("ben"), [2]string{"all", "all"})
}
