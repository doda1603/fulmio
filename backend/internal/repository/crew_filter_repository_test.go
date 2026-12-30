package repository

import (
	"errors"
	"testing"

	"github.com/google/uuid"

	"fulmio/backend/internal/models"
)

const crewBad = "du Hurensohn"

func (f *crewFixture) filtered(err error, word string) {
	f.Helper()
	var filtered *CrewFilteredError
	if !errors.As(err, &filtered) || filtered.Word != word {
		f.Fatalf("got %v, want the filter to name %q", err, word)
	}
}

func TestCrewFilter(t *testing.T) {
	f := crewTest(t, "anna", "ben")
	anna, ben := f.users["anna"], f.users["ben"]
	channel, server := f.channel("anna", false), f.home("anna")
	_, err := f.repo.AddMember(channel, anna, ben)
	f.must(err)

	// Hidden, not refused: that is for the reader to decide
	bad := f.send(channel, "ben", crewBad)
	f.equal("veiled", bad.Message.Veiled, true)
	fine := f.send(channel, "ben", "du Schatz").Message
	f.equal("not veiled", fine.Veiled, false)
	answer, err := f.repo.Send(CrewDraft{ChannelID: channel, AuthorID: anna, ClientID: uuid.New().String(), Body: "Lass das", ReplyTo: bad.Message.ID})
	f.must(err)
	f.equal("quote", []bool{answer.Message.Veiled, answer.Message.Reply.Veiled}, []bool{false, true})
	named, _ := f.post(channel, "ben", "Schau", 0, "Hurensohn.pdf")
	f.equal("name of a file", named.Message.Veiled, true)
	hits, err := f.repo.Search(anna, "hurensohn", channel)
	f.must(err)
	for _, hit := range hits {
		f.equal("hit", hit.Veiled, true)
	}

	// Only the owner says that it is not accepted at all
	f.wants(f.repo.SetStrict(server, ben, true), ErrCrewForbidden)
	f.must(f.repo.SetStrict(server, anna, true))
	servers, err := f.repo.ServersFor(ben)
	f.must(err)
	f.equal("everybody sees it", servers[len(servers)-1].Strict, true)
	_, err = f.repo.Send(CrewDraft{ChannelID: channel, AuthorID: ben, ClientID: uuid.New().String(), Body: "Hallo " + crewBad})
	f.filtered(err, "Hurensohn")
	_, err = f.repo.Edit(fine.ID, ben, crewBad, nil)
	f.filtered(err, "Hurensohn")
	f.send(channel, "ben", "Scheiße, vergessen")

	// The chosen filter, and who gets the text in a push message
	filter, err := f.repo.FilterOf(anna)
	f.must(err)
	f.equal("default", filter, models.CrewFilterDefault)
	f.must(f.repo.SetFilter(anna, models.CrewFilter{Texts: false, Pictures: models.CrewPicturesAll}))
	f.must(f.repo.SetFilter(anna, models.CrewFilter{Texts: false, Pictures: models.CrewPicturesNone}))
	filter, err = f.repo.FilterOf(anna)
	f.must(err)
	f.equal("chosen", filter, models.CrewFilter{Pictures: models.CrewPicturesNone})
	open, err := f.repo.Unfiltered([]string{anna, ben})
	f.must(err)
	f.equal("unfiltered", []bool{open[anna], open[ben]}, []bool{true, false})
}

func TestCrewFilterStrangers(t *testing.T) {
	f := crewTest(t, "anna", "ben")
	anna, ben := f.users["anna"], f.users["ben"]
	direct, err := f.repo.OpenDirect(anna, ben)
	f.must(err)
	f.equal("veiled", f.send(direct, "ben", crewBad).Message.Veiled, true)
	seen := func(who string) models.CrewChannelView {
		channels, err := f.repo.ChannelsFor(f.users[who])
		f.must(err)
		for _, c := range channels {
			if c.ID == direct {
				return c
			}
		}
		t.Fatalf("%s does not see it", who)
		return models.CrewChannelView{}
	}
	f.equal("strangers", []bool{seen("anna").Stranger, seen("ben").Stranger, seen("anna").ShowPictures}, []bool{true, true, false})
	f.must(f.repo.ShowPictures(direct, anna, true))
	f.equal("only for anna", []bool{seen("anna").ShowPictures, seen("ben").ShowPictures}, []bool{true, false})
	last := func() bool {
		chats := []models.CrewDigestChat{{ID: direct}}
		f.must(f.repo.LastLines(anna, chats))
		return chats[0].Last.Veiled
	}
	f.equal("dashboard", last(), true)
	f.must(f.repo.SetFilter(anna, models.CrewFilter{Pictures: models.CrewPicturesNone}))
	f.equal("dashboard without the filter", last(), false)
	// On a server together they are no strangers any more. What it refuses goes between the two.
	f.must(f.repo.SetStrict(f.home("anna"), anna, true))
	f.equal("know each other", seen("anna").Stranger, false)
	f.send(direct, "ben", crewBad)
}

func TestCrewFilterWords(t *testing.T) {
	f := crewTest(t)
	before, allowed, err := f.repo.Words()
	f.must(err)
	defer func() { f.must(f.repo.SetWords(before, allowed)) }()
	f.must(f.repo.SetWords([]string{"blödmann", "*quatsch*"}, []string{"titten"}))
	models.SetCrewWords(nil, nil)
	f.must(f.repo.ensureFilterSchema()) // the next start
	f.equal("words", []bool{models.CrewOffends("Blödmann"), models.CrewOffends("Titten"), models.CrewOffends(crewBad)}, []bool{true, false, true})
}
