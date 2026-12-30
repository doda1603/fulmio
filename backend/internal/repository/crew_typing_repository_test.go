package repository

import (
	"slices"
	"testing"
)

func (f *crewFixture) sees(channelID, who string) []string {
	f.Helper()
	ids, _, err := f.repo.TypingAudience(channelID, f.users[who])
	f.must(err)
	names := []string{}
	for name, id := range f.users {
		if slices.Contains(ids, id) {
			names = append(names, name)
		}
	}
	slices.Sort(names)
	return names
}

func TestCrewTypingAudience(t *testing.T) {
	f := crewTest(t, "anna", "ben", "eva", "max")
	anna, ben, eva := f.users["anna"], f.users["ben"], f.users["eva"]
	channel := f.channel("anna", false)
	for _, id := range []string{ben, eva} {
		_, err := f.repo.AddMember(channel, anna, id)
		f.must(err)
	}
	f.equal("everybody else", f.sees(channel, "anna"), []string{"ben", "eva"})
	f.equal("no member", f.sees(channel, "max"), []string{})

	// In both directions, whoever has blocked whom
	_, err := f.repo.Block(ben, anna)
	f.must(err)
	f.equal("blocked by Ben", f.sees(channel, "anna"), []string{"eva"})
	f.equal("Ben writes", f.sees(channel, "ben"), []string{"eva"})
	f.must(f.repo.Unblock(ben, anna))

	shows, err := f.repo.ShowsTyping(eva)
	f.must(err)
	f.equal("on from the start", shows, true)
	f.must(f.repo.SetTyping(eva, false))
	f.must(f.repo.SetTyping(eva, false))
	shows, err = f.repo.ShowsTyping(eva)
	f.must(err)
	f.equal("off", shows, false)
	f.equal("Eva does not see it", f.sees(channel, "anna"), []string{"ben"})
	f.equal("nor does anybody see Eva", f.sees(channel, "eva"), []string{})
	f.must(f.repo.SetTyping(eva, true))
	f.equal("on again", f.sees(channel, "eva"), []string{"anna", "ben"})

	f.must(f.repo.RemoveMember(channel, anna, eva))
	f.equal("removed", f.sees(channel, "eva"), []string{})
	f.equal("not told any more", f.sees(channel, "anna"), []string{"ben"})
}

func TestCrewTypingBetweenTwo(t *testing.T) {
	f := crewTest(t, "anna", "ben")
	channel, err := f.repo.OpenDirect(f.users["anna"], f.users["ben"])
	f.must(err)
	f.equal("Ben does not know of it yet", f.sees(channel, "anna"), []string{})
	f.send(channel, "anna", "Hallo")
	_, direct, err := f.repo.TypingAudience(channel, f.users["ben"])
	f.must(err)
	f.equal("direct", direct, true)
	f.equal("both ways", []any{f.sees(channel, "anna"), f.sees(channel, "ben")}, []any{[]string{"ben"}, []string{"anna"}})
}
