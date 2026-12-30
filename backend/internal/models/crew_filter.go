package models

import (
	_ "embed"
	"slices"
	"strings"
	"sync/atomic"
	"unicode"
	"unicode/utf8"
)

// The filter of Crew finds what most people do not want to read: hate, hard
// insults, sexual things, calls for violence. It knows words, not what somebody
// means, so it hides instead of deleting. It runs here only, nothing goes to
// anybody else for it.

//go:embed crew_words.txt
var crewWordsFile string

const (
	CrewWordAdd   = "add"
	CrewWordAllow = "allow"
	// Longest entry of the superadmin's own list, and how many each may have
	CrewMaxWord  = 60
	CrewMaxWords = 300
)

// Whose pictures are covered until somebody wants to see them
const (
	CrewPicturesStrangers = "strangers"
	CrewPicturesAll       = "all"
	CrewPicturesNone      = "none"
)

// CrewFilter is what one account does not want to see without being asked.
type CrewFilter struct {
	Texts    bool   `json:"texts" db:"texts"`
	Pictures string `json:"pictures" db:"pictures"`
}

var CrewFilterDefault = CrewFilter{Texts: true, Pictures: CrewPicturesStrangers}

func (f CrewFilter) Valid() bool {
	return f.Pictures == CrewPicturesStrangers || f.Pictures == CrewPicturesAll || f.Pictures == CrewPicturesNone
}

type crewPhrase struct {
	words []string
	// last: only if the sentence ends there. "Ich bring dich um acht nach Hause" is kind.
	last bool
}

type crewWordList struct {
	whole   map[string]bool
	starts  []string
	parts   []string
	phrases []crewPhrase
	allow   map[string]bool
}

var crewWords atomic.Pointer[crewWordList]

func init() { SetCrewWords(nil, nil) }

// CrewWordLines are the entries that come with the app, without the comments.
// The same rules read them on the devices (lib/crew/offence.ts).
func CrewWordLines() []string {
	lines := []string{}
	for line := range strings.Lines(crewWordsFile) {
		if line = strings.TrimSpace(line); line != "" && !strings.HasPrefix(line, "#") {
			lines = append(lines, line)
		}
	}
	return lines
}

// SetCrewWords takes what the superadmin adds to the list, and what the filter
// is to leave alone.
func SetCrewWords(add, allow []string) {
	list := &crewWordList{whole: map[string]bool{}, allow: map[string]bool{}}
	for _, line := range CrewWordLines() {
		if word, never := strings.CutPrefix(line, "-"); never {
			list.leave(word)
		} else {
			list.add(line)
		}
	}
	for _, entry := range add {
		list.add(entry)
	}
	for _, entry := range allow {
		list.leave(entry)
	}
	crewWords.Store(list)
}

func (l *crewWordList) leave(entry string) {
	for _, form := range crewSpellings(strings.Trim(entry, "* ")) {
		l.allow[form] = true
	}
}

func (l *crewWordList) add(entry string) {
	fields := strings.Fields(entry)
	last := len(fields) > 1 && fields[len(fields)-1] == "$"
	if last {
		fields = fields[:len(fields)-1]
	}
	if len(fields) == 0 {
		return
	}
	for _, spelled := range crewSpellings(strings.Join(fields, " ")) {
		words := strings.Fields(spelled)
		bare := strings.Trim(spelled, "* ")
		switch {
		case bare == "":
		case len(words) > 1:
			l.phrases = append(l.phrases, crewPhrase{words: words, last: last})
		case strings.HasPrefix(spelled, "*"):
			l.parts = append(l.parts, bare)
		case strings.HasSuffix(spelled, "*"):
			l.starts = append(l.starts, bare)
		default:
			l.whole[bare] = true
		}
	}
}

// crewSpellings folds an entry, with ä both as a and as ae.
func crewSpellings(entry string) []string {
	entry = strings.ToLower(entry)
	short, long := crewFold(entry), crewFold(strings.NewReplacer("ä", "ae", "ö", "oe", "ü", "ue").Replace(entry))
	if short == long {
		return []string{short}
	}
	return []string{short, long}
}

// CleanCrewWord checks an entry of the superadmin's own list. Shorter ones
// would hide half of what people write.
func CleanCrewWord(entry string) (string, bool) {
	entry, fits := CleanCrewLine(strings.ToLower(entry), CrewMaxWord)
	letters := 0
	for _, r := range entry {
		if unicode.IsLetter(r) {
			letters++
		}
	}
	return entry, fits && letters >= 3 && !strings.Contains(strings.Trim(entry, "*"), "*")
}

// Letters that look like others, and what stands for a letter in l33t.
var (
	crewLetters = map[rune]string{
		'ä': "a", 'à': "a", 'á': "a", 'â': "a", 'ã': "a", 'å': "a", 'ö': "o", 'ò': "o", 'ó': "o", 'ô': "o", 'õ': "o", 'ø': "o",
		'ü': "u", 'ù': "u", 'ú': "u", 'û': "u", 'ß': "ss", 'è': "e", 'é': "e", 'ê': "e", 'ë': "e", 'ì': "i", 'í': "i", 'î': "i", 'ï': "i", 'ı': "i",
		'ç': "c", 'ñ': "n", 'ş': "s", 'ğ': "g", 'ý': "y",
		'а': "a", 'е': "e", 'о': "o", 'р': "p", 'с': "c", 'у': "y", 'х': "x", 'і': "i", 'к': "k", 'н': "h", 'т': "t", 'ѕ': "s",
		'α': "a", 'ε': "e", 'ι': "i", 'κ': "k", 'ο': "o", 'υ': "u",
	}
	crewDigits = map[rune]rune{'0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', '$': 's', '!': 'i', '€': 'e'}
)

func crewFold(text string) string {
	var out strings.Builder
	for _, r := range text {
		if letter, ok := crewLetters[r]; ok {
			out.WriteString(letter)
		} else if !crewUnseen(r) {
			out.WriteRune(r)
		}
	}
	return out.String()
}

// crewUnseen are marks above letters, and what stands between letters without being seen.
func crewUnseen(r rune) bool { return unicode.Is(unicode.Mn, r) || unicode.Is(unicode.Cf, r) }

type crewToken struct {
	// forms are the ways to read it, the plain one first
	forms      []string
	start, end int
	// last: something other than a space follows, or nothing at all
	last bool
}

func crewTokens(text string) []crewToken {
	tokens := []crewToken{}
	start, before := -1, rune(0)
	finish := func(end int) {
		if start >= 0 {
			tokens = append(tokens, crewToken{forms: crewForms(text[start:end]), start: start, end: end})
			start = -1
		}
	}
	for i, r := range text {
		if crewUnseen(r) {
			continue
		}
		inside := unicode.IsLetter(r) || unicode.IsDigit(r)
		if !inside && start >= 0 && crewDigits[r] != 0 && unicode.IsLetter(before) {
			// h!tler, but not "Halt!"
			next, _ := utf8.DecodeRuneInString(text[i+utf8.RuneLen(r):])
			inside = unicode.IsLetter(next)
		}
		if inside && start < 0 {
			start = i
		} else if !inside {
			finish(i)
			if len(tokens) > 0 && !unicode.IsSpace(r) {
				tokens[len(tokens)-1].last = true
			}
		}
		before = r
	}
	finish(len(text))
	if len(tokens) > 0 {
		tokens[len(tokens)-1].last = true
	}
	return tokens
}

func crewForms(word string) []string {
	plain := crewFold(strings.ToLower(word))
	forms := []string{plain}
	add := func(form string) {
		if form != "" && !slices.Contains(forms, form) {
			forms = append(forms, form)
		}
	}
	if strings.IndexFunc(plain, unicode.IsLetter) >= 0 && strings.IndexFunc(plain, func(r rune) bool { return crewDigits[r] != 0 }) >= 0 {
		leet := func(text string) string {
			return strings.Map(func(r rune) rune {
				if letter := crewDigits[r]; letter != 0 {
					return letter
				}
				return r
			}, text)
		}
		add(leet(plain))
		// A number behind a name is only a number
		add(leet(strings.TrimFunc(plain, unicode.IsDigit)))
	}
	for _, form := range forms {
		if once := crewSqueeze(form, 1); once != form {
			add(once)
			add(crewSqueeze(form, 2))
		}
	}
	return forms
}

// crewSqueeze shortens letters that stand three times or more in a row. German
// knows two, so fewer say nothing.
func crewSqueeze(word string, keep int) string {
	runes := []rune(word)
	out := make([]rune, 0, len(runes))
	for i := 0; i < len(runes); {
		end := i + 1
		for end < len(runes) && runes[end] == runes[i] {
			end++
		}
		n := end - i
		if n >= 3 {
			n = keep
		}
		for range n {
			out = append(out, runes[i])
		}
		i = end
	}
	return string(out)
}

func (l *crewWordList) has(forms []string) bool {
	for _, form := range forms {
		if l.allow[form] {
			return false
		}
	}
	for _, form := range forms {
		if l.whole[form] || slices.ContainsFunc(l.starts, func(s string) bool { return strings.HasPrefix(form, s) }) ||
			slices.ContainsFunc(l.parts, func(p string) bool { return strings.Contains(form, p) }) {
			return true
		}
	}
	return false
}

func (p crewPhrase) at(tokens []crewToken) bool {
	if len(tokens) < len(p.words) || p.last && !tokens[len(p.words)-1].last {
		return false
	}
	for i, word := range p.words {
		start, open := strings.CutSuffix(word, "*")
		if !slices.ContainsFunc(tokens[i].forms, func(form string) bool { return form == start || open && strings.HasPrefix(form, start) }) {
			return false
		}
	}
	return true
}

// CrewOffence returns the first part of a text the filter knows, as it was
// written, or nothing.
func CrewOffence(text string) string {
	list, tokens := crewWords.Load(), crewTokens(text)
	for i := 0; i < len(tokens); i++ {
		if list.has(tokens[i].forms) {
			return text[tokens[i].start:tokens[i].end]
		}
		for _, phrase := range list.phrases {
			if phrase.at(tokens[i:]) {
				return text[tokens[i].start:tokens[i+len(phrase.words)-1].end]
			}
		}
		// s p e l l e d out
		end := i
		for end < len(tokens) && utf8.RuneCountInString(tokens[end].forms[0]) == 1 {
			end++
		}
		if end-i >= 4 {
			var word strings.Builder
			for _, token := range tokens[i:end] {
				word.WriteString(token.forms[len(token.forms)-1])
			}
			if list.has(crewForms(word.String())) {
				return text[tokens[i].start:tokens[end-1].end]
			}
			i = end - 1
		}
	}
	return ""
}

func CrewOffends(text string) bool { return CrewOffence(text) != "" }

// CrewNameOffends looks closer: in a name words stick together, with
// underscores and numbers in between.
func CrewNameOffends(name string) bool {
	if CrewOffends(name) {
		return true
	}
	joined := strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) {
			return r
		}
		if letter := crewDigits[r]; letter != 0 {
			return letter
		}
		return -1
	}, crewFold(strings.ToLower(name)))
	list := crewWords.Load()
	return !list.allow[joined] && slices.ContainsFunc(list.parts, func(part string) bool {
		return strings.Contains(joined, part) || strings.Contains(crewSqueeze(joined, 1), part)
	})
}
