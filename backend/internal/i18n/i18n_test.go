package i18n

import (
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
	"unicode/utf8"
)

// spoken is a sentence in the code. args is how many values it gets, -1 if that is not to be seen there.
type spoken struct {
	text string
	args int
	at   string
}

// Which argument of a function is a sentence that goes through Say
var sayers = map[string]int{"say": 0, "Mark": 0, "fail": 2, "internalError": 2, "upstreamError": 2, "UserRateLimit": 2, "financeFail": 2, "store": 3}

func nameOf(fun ast.Expr) string {
	switch f := fun.(type) {
	case *ast.Ident:
		return f.Name
	case *ast.SelectorExpr:
		return f.Sel.Name
	case *ast.CallExpr: // sayTo(c)("…"), i18n.In(language)("…")
		if name := nameOf(f.Fun); name == "sayTo" || name == "sayFor" || name == "In" {
			return "say"
		}
	}
	return ""
}

func sentences(t *testing.T) []spoken {
	t.Helper()
	var found []spoken
	files := token.NewFileSet()
	for _, root := range []string{"..", "../../cmd"} {
		err := filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			// The tools next to the server talk to whoever runs them
			if entry.IsDir() && filepath.Dir(path) == "../../cmd" {
				return fs.SkipDir
			}
			if entry.IsDir() || !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
				return nil
			}
			file, err := parser.ParseFile(files, path, nil, 0)
			if err != nil {
				return err
			}
			ast.Inspect(file, func(node ast.Node) bool {
				call, ok := node.(*ast.CallExpr)
				if !ok {
					return true
				}
				name := nameOf(call.Fun)
				at, says := sayers[name]
				if !says || len(call.Args) <= at {
					return true
				}
				literal, ok := call.Args[at].(*ast.BasicLit)
				if !ok || literal.Kind != token.STRING {
					return true
				}
				text, err := strconv.Unquote(literal.Value)
				if err != nil {
					t.Fatalf("%s: %v", files.Position(literal.Pos()), err)
				}
				// "" stands for the usual sentence, and a few answers are for programs, in English
				if name != "say" && name != "Mark" && name != "fail" && !regexp.MustCompile(`^\p{Lu}.*(?: |$)`).MatchString(text) {
					return true
				}
				args := -1
				if name == "say" || name == "fail" {
					args = len(call.Args) - at - 1
				}
				found = append(found, spoken{text, args, files.Position(literal.Pos()).String()})
				return true
			})
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	return found
}

var verb = regexp.MustCompile(`%(?:\[\d+\])?[-+# 0-9.]*([a-zA-Z%])`)

// verbs lists what a sentence is filled in with, in alphabetical order: a translation may turn it round.
func verbs(text string) []string {
	var list []string
	for _, hit := range verb.FindAllStringSubmatch(text, -1) {
		if hit[1] != "%" {
			list = append(list, hit[1])
		}
	}
	slices.Sort(list)
	return list
}

func TestEverySentenceIsTranslated(t *testing.T) {
	all := sentences(t)
	if len(all) < 200 {
		t.Fatalf("only %d sentences found, is the search broken?", len(all))
	}
	said := map[string]bool{}
	for _, s := range all {
		said[s.text] = true
		if s.args >= 0 && s.args != len(verbs(s.text)) && !(s.args == 0 && strings.Contains(s.text, "%")) {
			t.Errorf("%s: %d values for %q", s.at, s.args, s.text)
		}
	}
	for language, known := range translations {
		for _, s := range all {
			text, ok := known[s.text]
			if !ok {
				t.Errorf("%s: no translation into %q for %q", s.at, language, s.text)
				continue
			}
			if !slices.Equal(verbs(s.text), verbs(text)) {
				t.Errorf("%s: %q does not fill in the same as %q", language, text, s.text)
			}
			if strings.ContainsAny(text, "„") || text == "" {
				t.Errorf("%s: %q", language, text)
			}
			if strings.HasPrefix(s.text, " ") != strings.HasPrefix(text, " ") {
				t.Errorf("%s: %q has to begin like %q, it follows another sentence", language, text, s.text)
			}
		}
		for german := range known {
			if !said[german] {
				t.Errorf("%s: nobody says %q any more", language, german)
			}
		}
	}
}

func TestSay(t *testing.T) {
	german, english, unknown := In("de"), In("en"), In("xx")
	if got := english("%s ruft an", "Ben"); got != "Ben is calling" {
		t.Error(got)
	}
	for _, say := range []Say{german, unknown} {
		if got := say("%s ruft an", "Ben"); got != "Ben ruft an" {
			t.Error(got)
		}
	}
	// Texts from elsewhere stay as they are, also with a percent sign in them
	if got := english("100% unbekannt"); got != "100% unbekannt" {
		t.Error(got)
	}
	if !german.German() || english.German() {
		t.Error("German is what stands in the code")
	}
	all := All(Mark("Deutsch"))
	if all["en"] != "English" || len(all) != len(translations) {
		t.Error(all)
	}
	if All("") != nil && len(All("")) != 0 {
		t.Error("nothing to say in any language")
	}
}

// Why a job has failed is stored in German, in a column of 255 characters. Cut short nobody would find its translation.
func TestStoredSentencesFit(t *testing.T) {
	for _, s := range sentences(t) {
		if s.args < 0 && utf8.RuneCountInString(s.text) > 250 {
			t.Errorf("%s: too long to be stored: %q", s.at, s.text)
		}
	}
}
