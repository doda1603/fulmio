package repository

import "testing"

func TestCrewReceipts(t *testing.T) {
	f := crewTest(t, "anna", "ben", "eva")
	anna, ben := f.users["anna"], f.users["ben"]
	direct, err := f.repo.OpenDirect(anna, ben)
	f.must(err)
	first := f.send(direct, "anna", "eins").Message.ID
	// How far the other one has read, as somebody sees it in their list
	sees := func(who string) int64 { t.Helper(); return f.view(direct, who).PeerReadID }
	reads := func(who string, id int64) (told string) {
		t.Helper()
		f.must(f.repo.MarkRead(direct, f.users[who], id))
		peer, _, err := f.repo.ShowRead(direct, f.users[who], id)
		f.must(err)
		return peer
	}
	f.equal("not read yet", sees("anna"), int64(0))
	f.equal("Anna hears of it", reads("ben", first), anna)
	f.equal("read", sees("anna"), first)
	f.equal("nothing new", reads("ben", first), "")
	f.equal("Ben sees nothing of his own", sees("ben"), int64(0))

	second := f.send(direct, "anna", "zwei").Message.ID
	f.equal("no further than the last message", reads("ben", second+1000), anna)
	f.equal("the last message", sees("anna"), second)

	// Off for Ben: what was seen stays, nothing new comes, and he sees nothing of others
	f.equal("Anna reads", reads("anna", second), ben)
	f.equal("Ben sees it", sees("ben"), second)
	f.must(f.repo.SetReads(ben, false))
	f.must(f.repo.SetReads(ben, false))
	shows, err := f.repo.ShowsReads(ben)
	f.must(err)
	f.equal("off", shows, false)
	f.equal("Ben sees nothing any more", sees("ben"), int64(0))
	third := f.send(direct, "anna", "drei").Message.ID
	f.equal("nobody is told", reads("ben", third), "")
	f.equal("Anna keeps what she knew", sees("anna"), second)
	f.equal("Anna reads, Ben must not learn it later", reads("anna", third), "")

	f.must(f.repo.SetReads(ben, true))
	f.equal("on again tells nothing about before", []int64{sees("anna"), sees("ben")}, []int64{second, second})
	fourth := f.send(direct, "anna", "vier").Message.ID
	f.equal("from now on", reads("ben", fourth), anna)
	f.equal("everything up to there", sees("anna"), fourth)

	// Blocking marks the conversation as read, that must not show
	fifth := f.send(direct, "anna", "fünf").Message.ID
	_, err = f.repo.Block(ben, anna)
	f.must(err)
	f.equal("blocked", reads("ben", fifth), "")
	f.equal("Anna cannot tell", sees("anna"), fourth)
	f.must(f.repo.Unblock(ben, anna))

	channel := f.channel("anna", true)
	last := f.send(channel, "anna", "Hallo zusammen").Message.ID
	f.must(f.repo.MarkRead(channel, ben, last))
	peer, _, err := f.repo.ShowRead(channel, ben, last)
	f.must(err)
	f.equal("not in channels", peer, "")
	peer, _, err = f.repo.ShowRead(direct, f.users["eva"], fifth)
	f.must(err)
	f.equal("not for others", peer, "")
}
