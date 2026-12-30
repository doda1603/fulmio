package models

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"slices"
	"strconv"
	"strings"
	"testing"
)

func b64Of(n int) string { return base64.StdEncoding.EncodeToString(make([]byte, n)) }

func testEnvelope() CrewEnvelope {
	return CrewEnvelope{V: 1, By: 1, To: 2, IV: b64Of(12), CT: b64Of(144), Proof: b64Of(32)}
}

func TestCrewEnvelopeForm(t *testing.T) {
	if !testEnvelope().Valid() {
		t.Fatal("a good one was refused")
	}
	for name, change := range map[string]func(*CrewEnvelope){
		"another version": func(e *CrewEnvelope) { e.V = 3 }, "no key of the author": func(e *CrewEnvelope) { e.By = 0 }, "no key of the other": func(e *CrewEnvelope) { e.To = -1 },
		"short iv": func(e *CrewEnvelope) { e.IV = b64Of(11) }, "nothing in it": func(e *CrewEnvelope) { e.CT = b64Of(16) }, "too much": func(e *CrewEnvelope) { e.CT = b64Of(crewMaxSealed + 1) },
		"no proof": func(e *CrewEnvelope) { e.Proof = "" }, "readable text": func(e *CrewEnvelope) { e.CT = "Hallo Ben, wie geht es dir heute?" },
	} {
		e := testEnvelope()
		if change(&e); e.Valid() {
			t.Errorf("%s got through", name)
		}
	}
}

func TestCrewEnvelopeInTheDatabase(t *testing.T) {
	var none *CrewEnvelope
	if none.JSON() != nil {
		t.Error("nothing has to stay NULL")
	}
	e, back := testEnvelope(), CrewEnvelope{}
	if err := back.Scan([]byte(e.JSON().(string))); err != nil || back != e {
		t.Errorf("came back as %+v, %v", back, err)
	}
	if data, _ := json.Marshal(CrewMessage{}); strings.Contains(string(data), "sealed") {
		t.Error("messages in channels say something about it")
	}
}

// No device shows such a text, so nobody can have a reason to report it. The
// lists of reports would become too large for the memory of the server.
func TestCrewEnvelopeProvesNothingTooLong(t *testing.T) {
	key := make([]byte, 32)
	proves := func(text, files string) bool {
		mac := hmac.New(sha256.New, key)
		mac.Write([]byte("fulmio crew proof 2|k|a|n|" + strconv.Itoa(len(files)) + "|" + files + "|" + text))
		return CrewEnvelope{V: 2, Proof: base64.StdEncoding.EncodeToString(mac.Sum(nil))}.Proves("k", "a", "n", text, files, b64Of(32))
	}
	text, files := strings.Repeat("ä", CrewMaxBody), strings.Repeat("x", CrewMaxSealedFiles)
	got := []bool{proves(text, files), proves(text+"ä", files), proves(text, files+"x")}
	if !slices.Equal(got, []bool{true, false, false}) {
		t.Error(got)
	}
}

// The same numbers are in lib/crew/sealing.test.ts.
func TestCrewEnvelopeProves(t *testing.T) {
	key := make([]byte, 32)
	for i := range key {
		key[i] = byte(i)
	}
	secret := base64.StdEncoding.EncodeToString(key)
	e := CrewEnvelope{Proof: "SDaRfuiQnIpkjvhPbpVv3wNQA3FbWtThJX6ygdAtUoU="}
	const text = "Grüße 👋\nzweite Zeile"
	if !e.Proves("kanal", "anna", "nachricht", text, "", secret) {
		t.Fatal("the device and the server calculate differently")
	}
	for name, proves := range map[string]bool{
		"another text":    e.Proves("kanal", "anna", "nachricht", "Grüße", "", secret),
		"another author":  e.Proves("kanal", "ben", "nachricht", text, "", secret),
		"another message": e.Proves("kanal", "anna", "nachricht2", text, "", secret),
		"another channel": e.Proves("kanal2", "anna", "nachricht", text, "", secret),
		"another key":     e.Proves("kanal", "anna", "nachricht", text, "", b64Of(32)),
		// HMAC fills up a short key, so a longer one with zeros would do as well
		"a longer key": e.Proves("kanal", "anna", "nachricht", text, "", base64.StdEncoding.EncodeToString(append(key, 0))),
		"no key":       e.Proves("kanal", "anna", "nachricht", text, "", ""),
		// Without attachments nobody can claim any
		"an attachment": e.Proves("kanal", "anna", "nachricht", text, "[]", secret),
	} {
		if proves {
			t.Errorf("%s was believed", name)
		}
	}

	// With attachments, the same in the same test over there
	const files = `[{"id":"a","name":"Grüße.pdf"}]`
	e = CrewEnvelope{V: 2, Proof: "UfsaP34McqnIitj0D57wQsUFmFU2Snox+HcpqZxpkxg="}
	if !e.Proves("kanal", "anna", "nachricht", text, files, secret) {
		t.Fatal("the device and the server calculate differently for attachments")
	}
	if e.Proves("kanal", "anna", "nachricht", text, "[]", secret) || e.Proves("kanal", "anna", "nachricht", files+text, "", secret) {
		t.Error("other attachments were believed")
	}
}
