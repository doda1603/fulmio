package models

import (
	"encoding/json"
	"os"
	"strings"
	"testing"
)

// The same examples hold on the devices, see lib/crew/offence.test.ts.
func filterExamples(t *testing.T) (examples struct {
	Finds  map[string]string `json:"finds"`
	Leaves []string          `json:"leaves"`
	Own    struct {
		Add   []string        `json:"add"`
		Allow []string        `json:"allow"`
		Texts map[string]bool `json:"texts"`
	} `json:"own"`
}) {
	t.Helper()
	data, err := os.ReadFile("testdata/crew_filter.json")
	if err == nil {
		err = json.Unmarshal(data, &examples)
	}
	if err != nil || len(examples.Finds) == 0 || len(examples.Leaves) == 0 {
		t.Fatalf("examples: %v", err)
	}
	return examples
}

func TestCrewFilterFinds(t *testing.T) {
	for text, found := range filterExamples(t).Finds {
		if got := CrewOffence(text); got != found {
			t.Errorf("%q: %q instead of %q", text, got, found)
		}
	}
}

// Ordinary sentences, and words that only look like others.
func TestCrewFilterLeavesAlone(t *testing.T) {
	for _, text := range filterExamples(t).Leaves {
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
	examples := filterExamples(t).Own
	SetCrewWords(examples.Add, examples.Allow)
	for text, offends := range examples.Texts {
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
