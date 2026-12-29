package models

import (
	"reflect"
	"testing"
)

func TestCrewWaiting(t *testing.T) {
	news := []CrewNews{
		{ID: "direct", Kind: CrewKindDirect, Unread: 3},
		{ID: "mentioned", Kind: CrewKindText, Unread: 1, Mentions: 2},
		{ID: "chatter", Kind: CrewKindText, Unread: 1},
		{ID: "only-a-line-about-somebody-joining", Kind: CrewKindText},
	}
	got := CrewWaitingOf(news, []CrewInvitation{{ServerID: "s"}}, []CrewRequest{{FromID: "u"}})
	want := CrewWaiting{Count: 3 + 2 + 2, Tags: []string{"crew-direct", "crew-mentioned", "crew-chatter", "crew-invitation-s", "crew-request-u"}}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("got %+v, want %+v", got, want)
	}
	if none := CrewWaitingOf(nil, nil, nil); none.Count != 0 || none.Tags == nil {
		t.Errorf("nothing waits, but not as an empty list: %+v", none)
	}
}
