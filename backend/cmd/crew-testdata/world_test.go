package main

import (
	"regexp"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"fulmio/backend/internal/models"
)

func testWorld(t *testing.T) *world {
	t.Helper()
	now := time.Date(2026, 12, 28, 19, 30, 0, 0, time.Local)
	w, err := build(&person{id: "me", name: "Chefin"}, map[string]bool{"chefin": true, "lena_m": true}, 20000, 1, now)
	if err != nil {
		t.Fatal(err)
	}
	return w
}

// Everything the app itself would have refused must not get in this way.
func TestWorldKeepsTheRulesOfCrew(t *testing.T) {
	w := testWorld(t)
	name := regexp.MustCompile(`^[a-zA-Z0-9_]{3,20}$`)
	names := map[string]bool{"chefin": true}
	for _, p := range w.people {
		if low := strings.ToLower(p.name); !name.MatchString(p.name) || names[low] || low == "lena_m" {
			t.Errorf("name %q is not allowed or taken", p.name)
		} else {
			names[low] = true
		}
	}
	channels, owned := map[*server]int{}, map[*person]int{}
	for _, s := range w.servers {
		owned[s.members[0].person]++
		seen, owners := map[*person]bool{}, 0
		for _, m := range s.members {
			if seen[m.person] {
				t.Errorf("%s is twice in %s", m.name, s.name)
			}
			seen[m.person] = true
			if m.role == models.CrewRoleOwner {
				owners++
			}
		}
		if owners != 1 || len(s.members) > models.CrewMaxMembers {
			t.Errorf("%s has %d owners and %d members", s.name, owners, len(s.members))
		}
		if first := (&builder{world: w}).welcome(s); first == nil || first.name != models.CrewFirstChannel {
			t.Errorf("%s does not begin with %s", s.name, models.CrewFirstChannel)
		}
	}
	for _, c := range w.channels {
		if c.server == nil {
			if len(c.members) != 2 {
				t.Errorf("%d people in a conversation of two", len(c.members))
			}
			continue
		}
		channels[c.server]++
		if c.open && len(c.members) != len(c.server.members) {
			t.Errorf("%s in %s is open, but not everybody is in it", c.name, c.server.name)
		}
		if utf8.RuneCountInString(c.name) > models.CrewMaxName || utf8.RuneCountInString(c.topic) > models.CrewMaxTopic {
			t.Errorf("name or topic of %s is too long", c.name)
		}
	}
	for s, n := range channels {
		if n > models.CrewMaxServerChannels {
			t.Errorf("%s has %d channels", s.name, n)
		}
	}
	for p, n := range owned {
		if n > models.CrewMaxServers {
			t.Errorf("%s owns %d servers", p.name, n)
		}
	}
}

func TestWorldMessagesMakeSense(t *testing.T) {
	w := testWorld(t)
	placed := w.messagesInOrder(1000)
	if len(placed) < 18000 {
		t.Fatalf("only %d messages", len(placed))
	}
	// Left over from the texts: a gap, a separator, a letter instead of a name
	left := regexp.MustCompile(`[{}]| \| |@[A-E]\b|^[A-E*]\??: |%!`)
	mentions, own, reactions := 0, 0, 0
	for i, m := range placed {
		if m.id != 1000+int64(i) || i > 0 && m.at.Before(placed[i-1].at) {
			t.Fatalf("message %d is out of order", i)
		}
		if m.at.After(w.now) || m.at.Before(m.in.created) {
			t.Fatalf("%s: message at %s, channel from %s, now %s", m.in.name, m.at, m.in.created, w.now)
		}
		clean, ok := models.CleanCrewBody(m.body)
		if !ok || clean != m.body || clean == "" || left.MatchString(m.body) {
			t.Errorf("%s: %q", m.in.name, m.body)
		}
		var in *reader
		for _, r := range m.in.members {
			if r.person == m.author {
				in = r
			}
		}
		if in == nil || !m.system && m.at.Before(in.since) {
			t.Fatalf("%s writes in %s without being there", m.author.name, m.in.name)
		}
		if m.answers != nil && (m.answers.id >= m.id || m.answers.id == 0 || m.answers.deleted || m.answers.system) {
			t.Errorf("answer to %d in %d", m.answers.id, m.id)
		}
		for _, r := range m.reactions {
			reactions++
			if !models.ValidCrewReaction(r.key) {
				t.Errorf("no such reaction: %s", r.key)
			}
		}
		if m.author == w.me && !m.system {
			own++
		}
		if strings.Contains(strings.ToLower(m.body), "@chefin") {
			mentions++
		}
	}
	waiting := map[bool]int{}
	for _, c := range w.channels {
		for _, r := range c.members {
			if r.person != w.me {
				continue
			}
			for _, m := range c.messages[r.read:] {
				if c.server == nil || strings.Contains(m.body, "@Chefin") {
					waiting[c.server == nil]++
				}
			}
		}
	}
	if waiting[true] < 4 || waiting[false] < 4 {
		t.Errorf("%d unread between two people, %d unread mentions", waiting[true], waiting[false])
	}
	if own < 200 || mentions < 3 || reactions < 3000 {
		t.Errorf("%d own messages, %d mentions of me, %d reactions", own, mentions, reactions)
	}
	for _, c := range w.channels {
		for _, r := range c.members {
			if r.read < 0 || r.read > len(c.messages) {
				t.Errorf("%s has read %d of %d", r.name, r.read, len(c.messages))
			}
		}
	}
}

// Somebody who shares a server could write right away, and would never ask.
func TestOnlyStrangersAsk(t *testing.T) {
	w := testWorld(t)
	together := map[*person]bool{}
	for _, c := range w.channels {
		mine := false
		for _, r := range c.members {
			mine = mine || r.person == w.me
		}
		for _, r := range c.members {
			together[r.person] = together[r.person] || mine
		}
	}
	toMe := 0
	for _, r := range w.requests {
		if r.to == w.me {
			toMe++
		}
		if r.from != w.me && together[r.from] || r.to != nil && r.to != w.me && together[r.to] {
			t.Errorf("%s and %s know each other", r.from.name, r.name)
		}
	}
	if toMe != 3 || len(w.requests) != 5 || !together[w.blocked] {
		t.Errorf("%d requests to me, %d in all", toMe, len(w.requests))
	}
}

func TestEveryConversationIsUsed(t *testing.T) {
	topics, err := parseTopics(textsFile)
	if err != nil {
		t.Fatal(err)
	}
	used := map[string]bool{"chat": true}
	for _, c := range testWorld(t).channels {
		for _, name := range c.topics {
			if topics[name] == nil {
				t.Fatalf("%s talks about %q, which is not in texts.txt", c.name, name)
			}
			used[name] = true
		}
	}
	for name, topic := range topics {
		if !used[name] {
			t.Errorf("nobody talks about %s", name)
		}
		for _, s := range topic.scripts {
			if s.people > 7 || len(s.lines) == 0 || s.lines[0].who != 0 {
				t.Errorf("%s: a conversation does not begin with A or takes too many", name)
			}
		}
	}
}
