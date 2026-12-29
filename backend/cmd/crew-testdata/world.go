package main

import (
	_ "embed"
	"fmt"
	"math"
	"math/rand/v2"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"

	"fulmio/backend/internal/models"
)

//go:embed plan.txt
var planFile string

//go:embed names.txt
var namesFile string

// Whatever the tool makes carries this at the beginning of its id. It is how
// it finds its own things again, and nothing else is ever removed.
const mark = "7e57da7a"

func newID() string { return mark + uuid.New().String()[len(mark):] }

type person struct {
	id, name string
	style    style
	since    time.Time // of the account
	seen     time.Time
}

type member struct {
	*person
	role   string
	notify string
	since  time.Time
}

type server struct {
	id, name string
	created  time.Time
	members  []*member // the owner first
	invited  bool
}

type channel struct {
	id, kind, name, topic string
	server                *server // nil between two people
	open                  bool
	owner                 *person
	created               time.Time
	members               []*reader
	messages              []*message
	closedByMe            bool
	// behind is how much the real account has not read
	behind int

	topics []string
	words  []string
	weight float64
}

// reader is somebody in a channel. read counts the messages they have read.
type reader struct {
	*person
	notify string
	since  time.Time
	read   int
}

type message struct {
	id        int64
	author    *person
	system    bool
	at        time.Time
	body      string
	answers   *message
	edited    bool
	deleted   bool
	reactions []reaction
}

type reaction struct {
	key string
	by  *person
}

type request struct {
	id       string
	from, to *person // to is nil if there is nobody of that name
	name     string
	body     string
	at       time.Time
}

type world struct {
	me       *person // the real account, everybody else is made up
	people   []*person
	servers  []*server
	channels []*channel
	requests []request
	blocked  *person // by me
	// strangers share no server with me, so they can only ask
	strangers []*person
	now       time.Time
}

type builder struct {
	*world
	rng    *rand.Rand
	topics map[string]*topic
}

const age = 430 * 24 * time.Hour

// build makes everything up. The same seed gives the same servers and talks,
// only the ids are new each time: a device may still know the old ones.
func build(me *person, taken map[string]bool, total int, seed uint64, now time.Time) (*world, error) {
	topics, err := parseTopics(textsFile)
	if err != nil {
		return nil, err
	}
	b := &builder{world: &world{me: me, now: now}, rng: rand.New(rand.NewPCG(seed, 7)), topics: topics}
	b.makePeople(taken)
	b.pickStrangers()
	if err := b.makeServers(); err != nil {
		return nil, err
	}
	b.makeDirects()
	b.talk(total)
	b.settle()
	b.nameMe()
	b.ask()
	return b.world, nil
}

func (b *builder) chance(percent int) bool { return b.rng.IntN(100) < percent }

func (b *builder) between(from, to time.Time) time.Time {
	if !to.After(from) {
		return from
	}
	return from.Add(time.Duration(b.rng.Int64N(int64(to.Sub(from))))).Truncate(time.Millisecond)
}

func (b *builder) makePeople(taken map[string]bool) {
	emojis := []string{"", "", "", "😊", "😄", "🙈", "👍", "✌️", "🙃"}
	for _, name := range strings.Fields(namesFile) {
		if taken[strings.ToLower(name)] {
			continue
		}
		p := &person{id: newID(), name: name, since: b.between(b.now.Add(-age), b.now.Add(-age*9/10))}
		p.style = style{lower: b.chance(22), sloppy: b.chance(45), emoji: emojis[b.rng.IntN(len(emojis))]}
		p.seen = b.now.Add(-time.Duration(b.rng.ExpFloat64() * float64(40*time.Hour)))
		b.people = append(b.people, p)
		// Somebody from a big server only: a block is no use among friends
		if b.blocked == nil || name == "donnerwetter" {
			b.blocked = p
		}
	}
}

func (b *builder) pickStrangers() {
	b.strangers = slices.Clone(b.people[min(30, len(b.people)):min(35, len(b.people))])
}

func fields(line string, count int) []string {
	parts := strings.Split(line, "|")
	for i := range parts {
		parts[i] = strings.TrimSpace(parts[i])
	}
	for len(parts) < count {
		parts = append(parts, "")
	}
	return parts
}

func (b *builder) makeServers() error {
	var s *server
	var birth time.Time
	for i, line := range strings.Split(planFile, "\n") {
		if head, ok := strings.CutPrefix(line, "## "); ok {
			f := fields(head, 4)
			size, err := strconv.Atoi(f[1])
			if err != nil {
				return fmt.Errorf("plan.txt line %d: %w", i+1, err)
			}
			s = b.makeServer(f[0], size, f[2], f[3] != "")
			birth = s.created
			continue
		}
		if strings.TrimSpace(line) == "" || strings.HasPrefix(line, "#") {
			continue
		}
		f := fields(line, 6)
		weight, err := strconv.ParseFloat(f[3], 64)
		if err != nil || s == nil {
			return fmt.Errorf("plan.txt line %d is not understood: %q", i+1, line)
		}
		c := &channel{id: newID(), kind: models.CrewKindText, name: f[0], topic: f[1], server: s, open: f[4] == "" || f[4] == "voice",
			created: birth, weight: weight, topics: strings.Split(f[2], ","), owner: s.members[0].person}
		if f[4] == "voice" {
			c.kind = models.CrewKindVoice
		}
		if f[5] != "" {
			c.words = strings.Split(f[5], ",")
		}
		// The next channel follows within days, in a big server the last after months
		birth = birth.Add(time.Duration(1+b.rng.IntN(130)) * time.Hour)
		for _, m := range s.members {
			mine := m.person == b.me
			if !c.open {
				// Leaders and a few others, with or without the real account
				if mine && f[4] == "closed" || !mine && m.role == models.CrewRoleMember && !b.chance(14) {
					continue
				}
			}
			r := &reader{person: m.person, notify: m.notify, since: later(c.created, m.since)}
			if !mine && b.chance(12) {
				r.notify = models.CrewNotifyNone
			}
			c.members = append(c.members, r)
		}
		b.channels = append(b.channels, c)
	}
	return nil
}

func later(a, b time.Time) time.Time {
	if a.After(b) {
		return a
	}
	return b
}

func (b *builder) makeServer(name string, size int, mine string, invited bool) *server {
	s := &server{id: newID(), name: name, invited: invited, created: b.between(b.now.Add(-age*9/10), b.now.Add(-age*7/10))}
	others := slices.Clone(b.people)
	b.rng.Shuffle(len(others), func(i, j int) { others[i], others[j] = others[j], others[i] })
	if at := slices.Index(others, b.blocked); size >= 80 {
		others[at], others[size/2] = others[size/2], others[at]
	}
	if mine == models.CrewRoleOwner {
		s.members = append(s.members, &member{person: b.me, role: models.CrewRoleOwner, notify: models.CrewNotifyAll, since: s.created})
	}
	for _, p := range others {
		if len(s.members) >= size {
			break
		}
		if p == b.blocked && size < 80 || mine != "-" && slices.Contains(b.strangers, p) {
			continue
		}
		role := models.CrewRoleMember
		switch {
		case len(s.members) == 0:
			role = models.CrewRoleOwner
		case size > 20 && len(s.members) <= 1+size/40:
			role = models.CrewRoleMod
		}
		// Most come early, new ones until the day before yesterday
		span := b.now.Add(-48 * time.Hour).Sub(s.created)
		m := &member{person: p, role: role, since: s.created.Add(time.Duration(float64(span) * math.Pow(b.rng.Float64(), 2.6))).Truncate(time.Millisecond)}
		m.notify = []string{models.CrewNotifyAll, models.CrewNotifyMentions, models.CrewNotifyMentions}[b.rng.IntN(3)]
		if role != models.CrewRoleMember {
			m.since = s.created.Add(time.Duration(len(s.members)) * time.Hour)
		}
		s.members = append(s.members, m)
	}
	if mine == models.CrewRoleMod || mine == models.CrewRoleMember {
		notify := models.CrewNotifyAll
		if size > 60 {
			notify = models.CrewNotifyMentions
		}
		s.members = append(s.members, &member{person: b.me, role: mine, notify: notify, since: s.created.Add(time.Duration(5+b.rng.IntN(60)) * time.Hour)})
	}
	b.servers = append(b.servers, s)
	return s
}

// makeDirects lets the real account write with some, and the others with each other.
func (b *builder) makeDirects() {
	pair := func(p, q *person, weight float64) *channel {
		begin := b.between(b.now.Add(-age*6/10), b.now.Add(-72*time.Hour))
		c := &channel{id: newID(), kind: models.CrewKindDirect, created: begin, weight: weight, topics: []string{"direkt"}}
		for _, one := range []*person{p, q} {
			c.members = append(c.members, &reader{person: one, notify: models.CrewNotifyAll, since: begin})
		}
		b.channels = append(b.channels, c)
		return c
	}
	known := []*person{}
	for _, s := range b.servers {
		if slices.ContainsFunc(s.members, func(m *member) bool { return m.person == b.me }) {
			for _, m := range s.members {
				if m.person != b.me && m.person != b.blocked && !slices.Contains(known, m.person) {
					known = append(known, m.person)
				}
			}
		}
	}
	for i, p := range known[:min(22, len(known))] {
		c := pair(b.me, p, 9/float64(i+1)+0.4)
		c.closedByMe = i == 19
	}
	seen := map[string]bool{}
	for len(seen) < 130 && len(b.people) > 20 {
		p, q := b.people[b.rng.IntN(len(b.people))], b.people[b.rng.IntN(len(b.people))]
		if key := models.CrewPair(p.id, q.id); p != q && !seen[key] {
			seen[key] = true
			pair(p, q, 0.3+b.rng.ExpFloat64()*0.7)
		}
	}
}

// How much is written at which hour, over a whole day
var hours = []int{4, 2, 1, 0, 0, 1, 4, 9, 11, 10, 9, 10, 13, 11, 9, 9, 10, 13, 16, 19, 21, 19, 14, 8}

func (b *builder) moment(from time.Time) time.Time {
	// A little more towards the end: Crew grows
	at := from.Add(time.Duration(float64(b.now.Sub(from)) * math.Pow(b.rng.Float64(), 0.65)))
	sum := 0
	for _, n := range hours {
		sum += n
	}
	pick, hour := b.rng.IntN(sum), 0
	for pick >= hours[hour] {
		pick -= hours[hour]
		hour++
	}
	at = time.Date(at.Year(), at.Month(), at.Day(), hour, b.rng.IntN(60), b.rng.IntN(60), b.rng.IntN(1000)*int(time.Millisecond), at.Location())
	if at.Before(from) {
		return b.between(from, b.now)
	}
	for at.After(b.now) {
		at = at.AddDate(0, 0, -1)
	}
	return later(at, from)
}

func (b *builder) talk(total int) {
	sum, mine := 0.0, 0
	for _, c := range b.channels {
		sum += c.weight
		if slices.ContainsFunc(c.members, func(r *reader) bool { return r.person == b.me }) {
			c.behind = b.unreadForMe(c, mine)
			mine++
		}
	}
	for _, c := range b.channels {
		b.talkIn(c, int(float64(total)*c.weight/sum))
		if c.server != nil && c == b.welcome(c.server) {
			for _, m := range c.server.members[1:] {
				c.messages = append(c.messages, &message{author: m.person, system: true, at: later(m.since, c.created.Add(time.Minute)), body: models.CrewSystemJoined})
			}
		}
		slices.SortStableFunc(c.messages, func(x, y *message) int { return x.at.Compare(y.at) })
	}
}

// welcome is where the server names who comes, its oldest open channel.
func (b *builder) welcome(s *server) *channel {
	for _, c := range b.channels {
		if c.server == s && c.open && c.kind == models.CrewKindText {
			return c
		}
	}
	return nil
}

func (b *builder) talkIn(c *channel, count int) {
	// A few write most of it
	voices := map[*person]float64{}
	for rank, i := range b.rng.Perm(len(c.members)) {
		voices[c.members[i].person] = 1 / math.Pow(float64(rank)+1.5, 0.9)
	}
	if _, in := voices[b.me]; in && c.server != nil {
		voices[b.me] = 0.3
		if len(c.members) > 60 {
			voices[b.me] = 0.08
		}
		// Whoever writes has read, so where much is unread the account is quiet
		if c.behind > 30 {
			voices[b.me] = 0.0005
		}
	}
	recent := []*script{}
	for tries := 0; len(c.messages) < count && tries < count*4; tries++ {
		start := b.moment(c.created.Add(2 * time.Minute))
		here := []*person{}
		for _, m := range c.members {
			if !m.since.After(start) {
				here = append(here, m.person)
			}
		}
		if len(here) < 2 {
			continue
		}
		t := b.topics[c.topics[b.rng.IntN(len(c.topics))]]
		if c.server != nil && b.chance(15) {
			t = b.topics["chat"]
		}
		s := t.scripts[b.rng.IntN(len(t.scripts))]
		// Nothing twice within one look at the channel
		if !s.fits(start.Month(), len(here)) || slices.Contains(recent, s) {
			continue
		}
		if recent = append(recent, s); len(recent) > min(9, len(t.scripts)/2) {
			recent = recent[1:]
		}
		words := &filler{rng: b.rng, used: map[string]string{}, words: []map[string][]string{{"x": c.words}, t.words, b.topics["chat"].words}}
		said := s.say(b.rng, words, b.pick(here, voices, s.people+5), start)
		// Nothing may lie in the future
		if end := said[len(said)-1].at; end.After(b.now) {
			back := end.Sub(b.now) + time.Duration(1+b.rng.IntN(50))*time.Minute
			for _, m := range said {
				m.at = m.at.Add(-back)
			}
			if said[0].at.Before(c.created) || slices.ContainsFunc(said, func(m *message) bool { return m.at.Before(b.sinceIn(c, m.author)) }) {
				continue
			}
		}
		for _, m := range said {
			b.react(m, here)
			m.edited = b.chance(3)
			// Whoever deletes something leaves an empty row behind, nobody answers it
			m.deleted = m != said[0] && b.rng.IntN(110) == 0
		}
		for _, m := range said {
			if m.answers != nil && m.answers.deleted {
				m.answers = nil
			}
		}
		c.messages = append(c.messages, said...)
	}
}

func (b *builder) sinceIn(c *channel, p *person) time.Time {
	for _, m := range c.members {
		if m.person == p {
			return m.since
		}
	}
	return b.now
}

// pick draws people, those who write a lot more often.
func (b *builder) pick(here []*person, voices map[*person]float64, count int) []*person {
	type drawn struct {
		p   *person
		key float64
	}
	draws := make([]drawn, 0, len(here))
	for _, p := range here {
		draws = append(draws, drawn{p, math.Pow(b.rng.Float64(), 1/voices[p])})
	}
	slices.SortFunc(draws, func(x, y drawn) int {
		switch {
		case x.key > y.key:
			return -1
		case x.key < y.key:
			return 1
		}
		return strings.Compare(x.p.name, y.p.name)
	})
	picked := []*person{}
	for _, d := range draws[:min(count, len(draws))] {
		picked = append(picked, d.p)
	}
	return picked
}

func (b *builder) react(m *message, here []*person) {
	if !b.chance(19) {
		return
	}
	keys := []string{"thumb", "thumb", "heart", "check", "eyes", "wow", "think", "fire"}
	text := strings.ToLower(m.body)
	has := func(words ...string) bool {
		return slices.ContainsFunc(words, func(word string) bool { return strings.Contains(text, word) })
	}
	switch {
	case has("😂", "🙈", "😅", "haha"):
		keys = []string{"laugh", "laugh", "laugh", "heart"}
	case has("🎉", "glückwunsch", "geburtstag", "zusage", "bestanden", "gerettet"):
		keys = []string{"party", "party", "heart", "fire"}
	case has("danke", "🙏"):
		keys = []string{"heart", "thumb", "thanks"}
	case has("leider", "abgesagt", "kaputt", "krank", "läuse"):
		keys = []string{"sad", "sad", "wow", "thumb"}
	}
	seen := map[reaction]bool{}
	for range 1 + int(b.rng.ExpFloat64()*1.8) {
		r := reaction{keys[b.rng.IntN(len(keys))], here[b.rng.IntN(len(here))]}
		if r.by != m.author && !seen[r] {
			seen[r] = true
			m.reactions = append(m.reactions, r)
		}
	}
}

// settle says who has read how far.
func (b *builder) settle() {
	for _, c := range b.channels {
		if c.server == nil && c.behind > 0 {
			b.leaveWaiting(c)
		}
		for _, r := range c.members {
			behind := 0
			switch {
			case r.person == b.me:
				behind = c.behind
			case b.chance(45):
				behind = int(b.rng.ExpFloat64() * 60)
			}
			r.read = max(0, len(c.messages)-behind)
			// What somebody has written they have read as well
			for i := len(c.messages) - 1; i >= r.read; i-- {
				if c.messages[i].author == r.person && !c.messages[i].system {
					r.read = i + 1
					break
				}
			}
		}
		for _, r := range c.members {
			if r.person == b.me && c.weight < 6 && c.server != nil && b.chance(18) {
				r.notify = models.CrewNotifyNone
			}
		}
	}
}

// leaveWaiting takes back what the real account has answered last between two
// people, so that something waits for it there.
func (b *builder) leaveWaiting(c *channel) {
	from := max(0, len(c.messages)-c.behind*2)
	late := map[*message]bool{}
	for _, m := range c.messages[from:] {
		late[m] = m.author == b.me
	}
	c.messages = slices.DeleteFunc(c.messages, func(m *message) bool { return late[m] })
	for _, m := range c.messages {
		if late[m.answers] {
			m.answers = nil
		}
	}
}

// nameMe has somebody ask for the real account in a few channels it has not read.
func (b *builder) nameMe() {
	n := 0
	for _, c := range b.channels {
		for _, r := range c.members {
			if r.person != b.me || c.server == nil || len(c.messages)-r.read < 4 {
				continue
			}
			if n++; n%4 != 1 {
				continue
			}
			for _, m := range c.messages[r.read+1:] {
				if !m.system && !m.deleted && m.author != b.blocked && !strings.ContainsAny(m.body, "@\n`*") {
					m.body = "@" + b.me.name + " " + m.body
					break
				}
			}
		}
	}
}

// Some of everything: all read, a few, many, and one channel left alone for weeks.
func (b *builder) unreadForMe(c *channel, n int) int {
	switch {
	case c.server == nil:
		return []int{0, 2, 0, 0, 1, 0, 0, 4}[n%8]
	case c.name == "off-topic" && c.weight > 30:
		return 1400
	case n%9 == 4:
		return 40 + b.rng.IntN(200)
	case n%3 == 1:
		return 1 + b.rng.IntN(18)
	}
	return 0
}

// ask leaves requests of strangers, in both directions.
func (b *builder) ask() {
	texts := []string{
		"Hallo! Wir haben uns auf dem Hoffest unterhalten, du wolltest mir den Namen von dem Weg schicken 🙂",
		"Hi, ich habe deinen Namen von Lena. Sie meinte, du kennst dich mit Dachgepäckträgern aus. Hättest du kurz Zeit?",
		"Moin, verkaufst du das Rad noch?",
	}
	for i, p := range b.strangers[:min(len(texts), len(b.strangers))] {
		b.requests = append(b.requests, request{newID(), p, b.me, b.me.name, texts[i], b.now.Add(-time.Duration(3+i*29) * time.Hour)})
	}
	if len(b.strangers) > len(texts) {
		p := b.strangers[len(texts)]
		b.requests = append(b.requests, request{newID(), b.me, p, p.name, "Hi! Bist du der, der letztens den Vortrag gehalten hat?", b.now.Add(-50 * time.Hour)})
	}
	b.requests = append(b.requests, request{newID(), b.me, nil, "gibtsnicht_1", "Hallo, erreiche ich dich hier?", b.now.Add(-90 * time.Hour)})
}

// messagesInOrder numbers all messages from first on, the oldest first, as if
// they had been written one after the other.
func (w *world) messagesInOrder(first int64) []placed {
	all := []placed{}
	for _, c := range w.channels {
		for i, m := range c.messages {
			all = append(all, placed{c, m, int64(i + 1)})
		}
	}
	slices.SortStableFunc(all, func(x, y placed) int { return x.at.Compare(y.at) })
	for i := range all {
		all[i].id = first + int64(i)
	}
	return all
}

type placed struct {
	in *channel
	*message
	rev int64
}
