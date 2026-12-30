package models

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"regexp"
	"strconv"
	"time"
	"unicode/utf8"
)

// Texts between two people, encrypted on their devices (lib/crew/sealing.ts).
// The server keeps them and hands them out. It never has a key for them.

const (
	// CrewSystemSealed stands where a conversation changes over
	CrewSystemSealed = "sealed"
	// CrewMaxReactions is how many different ones somebody can put to one message
	CrewMaxReactions = 12
	// CrewSealedBatch is how much a device gets at once when it looks through a conversation
	CrewSealedBatch = 500
	// CrewSealedRoom is how much of encrypted texts goes into one answer. A thousand
	// ordinary ones fit in. Somebody can make each of them a hundred times as large,
	// and a few such answers at once would take all of the memory.
	CrewSealedRoom = 512 << 10
	// CrewMaxSealedFiles is what a text can say about its attachments. Twelve with the
	// longest names take two thirds of it. The devices open nothing that says more.
	CrewMaxSealedFiles = 10 << 10

	// CrewSealedFile is what an encrypted attachment is called here. What it is
	// and how it is really called stands in the text it came with.
	CrewSealedFile = "Verschlüsselt"
	// CrewSealedExtra is what encrypting adds to a file
	CrewSealedExtra = 12 + 16

	// 4000 characters of up to three bytes and twelve attachments, with what stands around them
	crewMaxSealed = 32 << 10
	crewProofSize = sha256.Size

	// CrewSealedBody is what an app shows that knows nothing of this yet. It
	// goes to both people at once, so it says it in both languages.
	CrewSealedBody = "🔒 Verschlüsselt. Bitte lade die App neu. / Encrypted. Please reload the app."
)

// CrewEnvelope is an encrypted text. By and To name the versions of the keys of
// its author and of the other person.
type CrewEnvelope struct {
	V  int    `json:"v"`
	By int    `json:"by"`
	To int    `json:"to"`
	IV string `json:"iv"`
	CT string `json:"ct"`
	// V is 2 if there are attachments in it, then the proof covers them as well.
	// Proof is made with a key that lies in the envelope, see Proves
	Proof string `json:"proof"`
}

// Valid checks the form. Whether it can be opened only the devices know.
func (e CrewEnvelope) Valid() bool {
	size := b64Length(e.CT)
	return (e.V == 1 || e.V == 2) && e.By > 0 && e.To > 0 && b64Length(e.IV) == 12 && size > 16 && size <= crewMaxSealed && b64Length(e.Proof) == crewProofSize
}

// JSON is what the database keeps, nothing without an envelope.
func (e *CrewEnvelope) JSON() any {
	if e == nil {
		return nil
	}
	data, _ := json.Marshal(e) // plain texts and numbers, that cannot fail
	return string(data)
}

func (e *CrewEnvelope) Scan(value any) error {
	switch v := value.(type) {
	case []byte:
		return json.Unmarshal(v, e)
	case string:
		return json.Unmarshal([]byte(v), e)
	}
	return errors.New("crew: no envelope")
}

// Proves says whether this is the text its author has encrypted. Whoever reports
// a message hands out text, key and what it says about its attachments. Nobody
// can find others for a proof that has been here since the message came in. What
// is too long no device has shown to anybody.
func (e CrewEnvelope) Proves(channelID, authorID, clientID, text, files, key string) bool {
	if utf8.RuneCountInString(text) > CrewMaxBody || len(files) > CrewMaxSealedFiles {
		return false
	}
	secret, err := base64.StdEncoding.Strict().DecodeString(key)
	if err != nil || len(secret) != crewProofSize {
		return false
	}
	proof, err := base64.StdEncoding.Strict().DecodeString(e.Proof)
	if err != nil {
		return false
	}
	place := channelID + "|" + authorID + "|" + clientID + "|"
	mac := hmac.New(sha256.New, secret)
	switch {
	case e.V == 2:
		// The length keeps the two apart
		mac.Write([]byte("fulmio crew proof 2|" + place + strconv.Itoa(len(files)) + "|" + files + "|" + text))
	case files != "":
		return false
	default:
		mac.Write([]byte("fulmio crew proof 1|" + place + text))
	}
	return hmac.Equal(mac.Sum(nil), proof)
}

// A reaction to an encrypted message is a mark only the two can read.
var crewMark = regexp.MustCompile(`^[0-9a-f]{16}$`)

func ValidCrewMark(key string) bool { return crewMark.MatchString(key) }

// CrewSealedLine is an encrypted message for the search on a device.
type CrewSealedLine struct {
	ID         int64         `json:"id" db:"id"`
	AuthorID   string        `json:"author_id" db:"author_id"`
	AuthorName string        `json:"author_name" db:"author_name"`
	ClientID   string        `json:"client_id" db:"client_id"`
	CreatedAt  time.Time     `json:"created_at" db:"created_at"`
	Sealed     *CrewEnvelope `json:"sealed" db:"sealed"`
}
