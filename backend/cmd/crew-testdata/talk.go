package main

import (
	_ "embed"
	"fmt"
	"math/rand/v2"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

//go:embed texts.txt
var textsFile string

// A script is a small conversation with gaps to fill in, see texts.txt.
type script struct {
	from, to time.Month // only between these months, zero for always
	lines    []scriptLine
	// people it takes at least, those behind * not counted
	people int
	// paired: lines with equally many texts all take the same one
	paired bool
}

type scriptLine struct {
	who     int // 0 for A, 1 for B, crowd for *
	maybe   bool
	answers int // whose last message this is an answer to, -1 for nobody
	options []string
}

const crowd = -1

type topic struct {
	words   map[string][]string
	scripts []*script
}

var (
	scriptHead = regexp.MustCompile(`^(>>?)(?: (\d+)-(\d+))?$`)
	scriptSays = regexp.MustCompile(`^([A-E*])(\?)?(?:>([A-E]))?: (.+)$`)
	wordsLine  = regexp.MustCompile(`^([a-zäöü]+) = (.+)$`)
	gap        = regexp.MustCompile(`\{(?:([a-zäöü]+)(!?)|(\d+)-(\d+))\}`)
	speakerTag = regexp.MustCompile(`@([A-E])\b`)
)

func parseTopics(text string) (map[string]*topic, error) {
	topics := map[string]*topic{}
	var now *topic
	var open *script
	for i, line := range strings.Split(text, "\n") {
		line = strings.TrimRight(line, " ")
		if m := scriptHead.FindStringSubmatch(line); m != nil && now != nil {
			open = &script{paired: m[1] == ">>"}
			if m[2] != "" {
				from, _ := strconv.Atoi(m[2])
				to, _ := strconv.Atoi(m[3])
				open.from, open.to = time.Month(from), time.Month(to)
			}
			now.scripts = append(now.scripts, open)
		} else if name, ok := strings.CutPrefix(line, "## "); ok {
			now, open = &topic{words: map[string][]string{}}, nil
			topics[name] = now
		} else if line == "" || strings.HasPrefix(line, "#") {
			continue
		} else if m := scriptSays.FindStringSubmatch(line); m != nil && open != nil {
			says := scriptLine{who: crowd, answers: -1, maybe: m[2] != ""}
			if m[1] != "*" {
				says.who = int(m[1][0] - 'A')
				open.people = max(open.people, says.who+1)
			}
			if m[3] != "" {
				says.answers = int(m[3][0] - 'A')
			}
			for _, option := range strings.Split(m[4], " | ") {
				option = strings.ReplaceAll(strings.TrimSpace(option), `\n`, "\n")
				says.options = append(says.options, option)
				for _, named := range speakerTag.FindAllStringSubmatch(option, -1) {
					open.people = max(open.people, int(named[1][0]-'A')+1)
				}
			}
			open.lines = append(open.lines, says)
		} else if m := wordsLine.FindStringSubmatch(line); m != nil && now != nil {
			now.words[m[1]] = strings.Split(m[2], " | ")
		} else {
			return nil, fmt.Errorf("texts.txt line %d is not understood: %q", i+1, line)
		}
	}
	return topics, nil
}

func (s *script) fits(month time.Month, people int) bool {
	if people < s.people {
		return false
	}
	switch {
	case s.from == 0:
		return true
	case s.from <= s.to:
		return month >= s.from && month <= s.to
	default: // over the turn of the year
		return month >= s.from || month <= s.to
	}
}

// filler puts words into the gaps. The same gap gets the same word all through
// one conversation, {word!} another one.
type filler struct {
	rng   *rand.Rand
	words []map[string][]string // the first that knows a word wins
	used  map[string]string
}

func (f *filler) fill(text string) string {
	for range 4 {
		if !gap.MatchString(text) {
			break
		}
		text = gap.ReplaceAllStringFunc(text, func(found string) string {
			m := gap.FindStringSubmatch(found)
			if m[3] != "" {
				from, _ := strconv.Atoi(m[3])
				to, _ := strconv.Atoi(m[4])
				return strconv.Itoa(from + f.rng.IntN(to-from+1))
			}
			if word, ok := f.used[m[1]]; ok && m[2] == "" {
				return word
			}
			for _, words := range f.words {
				if list := words[m[1]]; len(list) > 0 {
					word := list[f.rng.IntN(len(list))]
					for m[2] != "" && len(list) > 1 && word == f.used[m[1]] {
						word = list[f.rng.IntN(len(list))]
					}
					if m[2] == "" {
						f.used[m[1]] = word
					}
					return word
				}
			}
			return found
		})
	}
	return text
}

// style is how somebody writes, so that not everybody sounds the same.
type style struct {
	lower, sloppy bool
	emoji         string
}

func (s style) apply(rng *rand.Rand, text string) string {
	if strings.Contains(text, "\n") || strings.Contains(text, "`") || strings.Contains(text, "http") {
		return text
	}
	if s.lower {
		text = strings.ToLower(text)
	}
	if s.sloppy {
		text = strings.TrimSuffix(text, ".")
	}
	if last := text[len(text)-1]; s.emoji != "" && rng.IntN(7) == 0 && (last == '.' || last == '!' || last >= 'a' && last <= 'z') {
		text = strings.TrimSuffix(text, ".") + " " + s.emoji
	}
	return text
}

// say plays a script with these people. The messages stand in the order they
// are written, the first one at start.
func (s *script) say(rng *rand.Rand, f *filler, people []*person, start time.Time) []*message {
	at := start
	said := []*message{}
	last := map[int]*message{}
	name := func(text string) string {
		return speakerTag.ReplaceAllStringFunc(text, func(tag string) string { return "@" + people[tag[1]-'A'].name })
	}
	say := func(who *person, text string, answers *message) *message {
		m := &message{author: who, at: at, body: who.style.apply(rng, name(f.fill(text))), answers: answers}
		said = append(said, m)
		// Most answers come quickly, some after hours
		pause := time.Duration(4+rng.ExpFloat64()*95) * time.Second
		if rng.IntN(14) == 0 {
			pause = time.Duration(20+rng.IntN(200)) * time.Minute
		}
		at = at.Add(pause + time.Duration(rng.IntN(1000))*time.Millisecond)
		return m
	}
	drawn := map[int]int{}
	choose := func(options []string) string {
		count := len(options)
		pick, before := drawn[count]
		if !s.paired || !before {
			pick = rng.IntN(count)
			drawn[count] = pick
		}
		return options[pick]
	}
	for _, line := range s.lines {
		if line.maybe && rng.IntN(2) == 0 {
			continue
		}
		if line.who != crowd {
			var answers *message
			if line.answers >= 0 {
				answers = last[line.answers]
			} else if previous := len(said) - 1; previous > 0 && rng.IntN(11) == 0 && said[previous-1].author != people[line.who] {
				answers = said[previous-1]
			}
			last[line.who] = say(people[line.who], choose(line.options), answers)
			continue
		}
		// Others than those who have a part of their own, each with different words
		options := slices.Clone(line.options)
		rng.Shuffle(len(options), func(i, j int) { options[i], options[j] = options[j], options[i] })
		others := people[s.people:]
		if len(others) == 0 {
			others = people[1:]
		}
		for i := range min(1+rng.IntN(5), len(options), len(others)) {
			var answers *message
			if rng.IntN(6) == 0 {
				answers = said[0]
			}
			say(others[i], options[i], answers)
		}
	}
	return said
}
