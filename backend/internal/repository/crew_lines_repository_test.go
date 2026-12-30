package repository

import (
	"strings"
	"testing"

	"fulmio/backend/internal/models"
)

func TestCrewLinesSayWhatWasLast(t *testing.T) {
	f := crewTest(t, "anna", "ben", "eva")
	lines := func(who string) map[string]models.CrewLine {
		t.Helper()
		list, err := f.repo.Lines(f.users[who])
		f.must(err)
		found := map[string]models.CrewLine{}
		for _, line := range list {
			found[line.ChannelID] = line
		}
		return found
	}
	f.equal("nobody has written", len(lines("anna")), 0)

	group := f.channel("anna", true)
	f.send(group, "anna", "Hallo zusammen")
	ben, err := f.repo.OpenDirect(f.users["anna"], f.users["ben"])
	f.must(err)
	eva, err := f.repo.OpenDirect(f.users["anna"], f.users["eva"])
	f.must(err)
	f.send(ben, "anna", "eins")
	second := f.send(ben, "ben", "zwei "+strings.Repeat("lang ", 60))
	f.send(eva, "eva", "Ich auch")

	got := lines("anna")
	f.equal("only between two people", len(got), 2)
	f.equal("the last one", got[ben].Last.ID, second.Message.ID)
	f.equal("shortened", len([]rune(got[ben].Last.Body)) <= 160, true)
	f.equal("state it was read from", got[ben].Rev, second.Message.Rev)
	list, err := f.repo.Lines(f.users["anna"])
	f.must(err)
	f.equal("the latest first", []string{list[0].ChannelID, list[1].ChannelID}, []string{eva, ben})
	_, foreign := lines("ben")[eva]
	f.equal("those of others stay hidden", foreign, false)

	_, err = f.repo.Delete(second.Message.ID, f.users["ben"])
	f.must(err)
	f.equal("after deleting it the one before", lines("anna")[ben].Last.Body, "eins")

	f.must(f.repo.CloseDirect(ben, f.users["anna"]))
	_, closed := lines("anna")[ben]
	f.equal("put away", closed, false)
}

func TestCrewLinesOfEncryptedConversations(t *testing.T) {
	f := crewTest(t, "anna", "ben")
	direct := f.pairWithKeys("anna", "ben")
	draft := f.sealedBy(direct, "anna", sealedText, 1, 1)
	_, err := f.repo.Send(draft)
	f.must(err)
	list, err := f.repo.Lines(f.users["ben"])
	f.must(err)
	f.equal("one conversation, not the line of the app about it", len(list), 1)
	last := list[0].Last
	f.equal("the envelope comes along", last.Sealed != nil && last.ClientID == draft.ClientID, true)
	f.equal("nothing readable", last.Body, models.CrewSealedBody)

	// As large as it gets, a few of them must not fill the memory
	_, err = f.repo.db.Exec(`UPDATE crew_messages SET sealed = CONCAT(LEFT(sealed, LENGTH(sealed) - 1), ',"x":"', REPEAT('x', 65000 - LENGTH(sealed)), '"}') WHERE channel_id = ? AND sealed IS NOT NULL`, direct)
	f.must(err)
	list, err = f.repo.Lines(f.users["ben"])
	f.must(err)
	f.equal("a single large one still fits", len(list), 1)
}
