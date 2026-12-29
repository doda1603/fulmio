package i18n

import (
	"go/ast"
	"go/parser"
	"go/token"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

// forPrograms are answers nobody gets to read: a wrong address, or the widget with an old token.
var forPrograms = map[string]bool{
	"not found": true, "invalid lat": true, "invalid lon": true, "invalid lat value": true, "invalid lon value": true,
	"lat and lon query parameters required": true, "invalid near": true, "weather service unavailable": true,
	"Unauthorized": true, "Could not check token": true, "Weather not available": true,
}

// onlyGerman are from before fail(): the app shows them in German and takes its own words in every other language.
var onlyGerman = map[string]bool{
	"Benutzer konnte nicht erstellt werden": true, "Benutzer konnte nicht geladen werden": true, "Challenge konnte nicht erstellt werden": true,
	"Datenbankfehler": true, "Neues Token konnte nicht erstellt werden": true, "Passwort konnte nicht geändert werden": true,
	"Recovery-Code konnte nicht erstellt werden": true, "Recovery-Code konnte nicht gespeichert werden": true,
	"Recovery-Code konnte nicht verarbeitet werden": true, "Token konnte nicht erstellt werden": true, "Unbekannte Sprache": true,
	"Ungültiges Anfrageformat": true, "Nicht authentifiziert": true, "Ungültige Daten": true, "meter_type erforderlich": true,
}

// An answer {"error": "…"} written by hand says the same to everybody, mostly in English, and the app shows
// it. What somebody may read goes through fail, internalError and upstreamError, or refuse without an account.
func TestNoErrorIsWrittenByHand(t *testing.T) {
	files := token.NewFileSet()
	seen := map[string]bool{}
	var paths []string
	for _, pattern := range []string{"../api/*.go", "../middleware/*.go", "../../cmd/*.go"} {
		found, err := filepath.Glob(pattern)
		if err != nil || len(found) == 0 {
			t.Fatalf("%s: %v, %d files", pattern, err, len(found))
		}
		paths = append(paths, found...)
	}
	for _, path := range paths {
		if strings.HasSuffix(path, "_test.go") {
			continue
		}
		file, err := parser.ParseFile(files, path, nil, 0)
		if err != nil {
			t.Fatal(err)
		}
		ast.Inspect(file, func(node ast.Node) bool {
			pair, ok := node.(*ast.KeyValueExpr)
			if !ok {
				return true
			}
			if key, ok := pair.Key.(*ast.BasicLit); !ok || key.Value != `"error"` {
				return true
			}
			switch value := pair.Value.(type) {
			case *ast.BasicLit:
				text, err := strconv.Unquote(value.Value)
				if err != nil {
					t.Fatal(err)
				}
				seen[text] = true
				if !forPrograms[text] && !onlyGerman[text] {
					t.Errorf("%s: %q reaches everybody as it is, use fail or refuse", files.Position(value.Pos()), text)
				}
			case *ast.CallExpr:
				if nameOf(value.Fun) == "Error" {
					t.Errorf("%s: the words of an error are for the log, use internalError or fail", files.Position(value.Pos()))
				}
			}
			return true
		})
	}
	for _, list := range []map[string]bool{forPrograms, onlyGerman} {
		for text := range list {
			if !seen[text] {
				t.Errorf("nobody answers %q any more", text)
			}
		}
	}
}
