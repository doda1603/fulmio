package models

import (
	"strings"
	"testing"
)

func TestCrewFilterFinds(t *testing.T) {
	for text, found := range map[string]string{
		"du Hurensohn!":                  "Hurensohn",
		"HURENSÖHNE":                     "HURENSÖHNE",
		"ihr hurensoehne":                "hurensoehne",
		"so eine F0tze":                  "F0tze",
		"fotzzzzze":                      "fotzzzzze",
		"h u r e":                        "h u r e",
		"h.u.r.e":                        "h.u.r.e",
		"du bist eine h-u-r-e, echt":     "h-u-r-e",
		"Nіggеr":                         "Nіggеr", // two letters are Cyrillic
		"ni\u200bgger":                   "ni\u200bgger",
		"hu\u0308ren":                    "hu\u0308ren",
		"niggger":                        "niggger",
		"Fick dich":                      "Fick dich",
		"ich bring dich um":              "bring dich um",
		"Ich bring dich um! Ehrlich":     "bring dich um",
		"H!tler? Heil H!tler":            "Heil H!tler",
		"kill yourself":                  "kill yourself",
		"schick mal nacktbilder":         "nacktbilder",
		"Hure123":                        "Hure123",
		"@anna du Schlampe":              "Schlampe",
		"KüMMELTüRKE":                    "KüMMELTüRKE",
		"was für ein Riesenarschficker,": "Riesenarschficker",
	} {
		if got := CrewOffence(text); got != found {
			t.Errorf("%q: %q instead of %q", text, got, found)
		}
	}
}

// Ordinary sentences, and words that only look like others.
func TestCrewFilterLeavesAlone(t *testing.T) {
	for _, text := range []string{
		"", "   ", "!!!", "123 456", "a b c d e f", "Plan B, C, D und E",
		"Ich bring dich um acht nach Hause", "Bring dich um 8 zum Bahnhof?", "Ich bring euch um neun die Kinder",
		"Scheiße, der Zug ist weg", "So ein Mist, verdammte Kacke", "Du Idiot", "fuck, vergessen", "Arschkalt heute",
		"Niger und Nigeria", "Montenegro", "Schwarzwald, Neckar, Negev", "Mongolei und MongoDB", "Zwickau, Fickert & Söhne",
		"Schuhwichse und Wichsenstein", "Tittmoning und Tittling", "Churer Rhein", "Hurenkind und Schusterjunge kennt jeder Setzer",
		"spastische Lähmung", "Analyse der Finanzanalyse", "Scunthorpe, Essex, Sussex", "Assassin's Creed", "Maine Coon", "Dickens",
		"Die Sau rauslassen", "Ich töte die Mücke", "Der Schwanz vom Hund", "Muschi heißt unsere Katze", "Bitte aufhängen: das Bild",
		"Hang the picture yourself", "Go die Straße runter", "Uhrensöhne", "Vergaser reinigen", "Halt! Stopp!", "@ben kommst du?",
		"https://example.org/hu/re?x=1", "Wir haben 1488 gebaut", "Kunstturnen", "Die Transport-Firma", "Polackenmühle",
		"They sniggered at it", "Heute gibt es Fötzelschnitten",
	} {
		if got := CrewOffence(text); got != "" {
			t.Errorf("%q: %q", text, got)
		}
	}
}

func TestCrewNameOffends(t *testing.T) {
	for _, name := range []string{"xX_Hurensohn_Xx", "DuFotze99", "h_u_r_e", "Hur3nsohn", "n1gger_88", "F_o_t_z_e", "Fotzzze"} {
		if !CrewNameOffends(name) {
			t.Errorf("%s got through", name)
		}
	}
	for _, name := range []string{"anna", "Maximiliane_Schwarz1", "donnerwetter", "Niger_Fan", "fußball-ag", "haus_und_garten", "Dickens", "chris_t", "x1x1x1x1"} {
		if CrewNameOffends(name) {
			t.Errorf("%s was refused", name)
		}
	}
}

func TestCrewFilterOwnWords(t *testing.T) {
	defer SetCrewWords(nil, nil)
	SetCrewWords([]string{"Blödmann", "*quatsch*", "lass das $"}, []string{"Titten"})
	for text, offends := range map[string]bool{
		"du Blödmann": true, "du Bloedmann": true, "Blödmänner": false, "Oberquatschkopf": true, "titten": false, "Hurensohn": true, "Lass das!": true, "Lass das Licht an": false,
	} {
		if CrewOffends(text) != offends {
			t.Errorf("%q: %v", text, !offends)
		}
	}
	for entry, ok := range map[string]bool{"abc": true, "*ab*": false, "*abc*": true, "a*b*c": false, "***": false, strings.Repeat("x", CrewMaxWord+1): false, "zwei wörter": true} {
		if _, got := CleanCrewWord(entry); got != ok {
			t.Errorf("%q: %v", entry, got)
		}
	}
}

func BenchmarkCrewFilter(b *testing.B) {
	text := strings.Repeat("Morgen um acht treffen wir uns am Bahnhof, bringst du die Karten mit? ", 57)[:4000]
	for b.Loop() {
		CrewOffends(text)
	}
}
