package repository

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"fulmio/backend/internal/models"
)

const sealedText = "Streng geheim"

// sealedBy is what a device sends. Only the proof is real, the server cannot check more.
func (f *crewFixture) sealedBy(channel, author, text string, by, to int) CrewDraft {
	f.Helper()
	draft := CrewDraft{ChannelID: channel, AuthorID: f.users[author], ClientID: uuid.New().String()}
	mac := hmac.New(sha256.New, make([]byte, 32))
	mac.Write([]byte("fulmio crew proof 1|" + channel + "|" + draft.AuthorID + "|" + draft.ClientID + "|" + text))
	draft.Sealed = &models.CrewEnvelope{V: 1, By: by, To: to, IV: "iv", CT: "chiffre", Proof: base64.StdEncoding.EncodeToString(mac.Sum(nil))}
	return draft
}

func (f *crewFixture) pairWithKeys(a, b string) string {
	f.Helper()
	f.forgetKeys()
	direct, err := f.repo.OpenDirect(f.users[a], f.users[b])
	f.must(err)
	f.must(f.repo.AddIdentity(f.users[a], identityOf(1, a)))
	f.must(f.repo.AddIdentity(f.users[b], identityOf(1, b)))
	return direct
}

func TestCrewSealedChangesOver(t *testing.T) {
	f := crewTest(t, "anna", "ben")
	f.forgetKeys()
	anna, ben := f.users["anna"], f.users["ben"]
	direct, err := f.repo.OpenDirect(anna, ben)
	f.must(err)
	f.send(direct, "anna", "Noch offen")
	f.must(f.repo.AddIdentity(anna, identityOf(1, "anna")))
	f.send(direct, "ben", "Ben hat noch keine Schlüssel")
	_, err = f.repo.Send(f.sealedBy(direct, "anna", sealedText, 1, 1))
	f.wants(err, ErrCrewStaleKeys)
	f.equal("not yet", f.view(direct, "anna").Sealed, false)

	// From now on nothing readable gets in, also before the first encrypted message
	f.must(f.repo.AddIdentity(ben, identityOf(1, "ben")))
	plain := CrewDraft{ChannelID: direct, AuthorID: ben, ClientID: uuid.New().String(), Body: "von einer alten App"}
	_, err = f.repo.Send(plain)
	f.wants(err, ErrCrewPlain)
	sent, err := f.repo.Send(f.sealedBy(direct, "anna", sealedText, 1, 1))
	f.must(err)
	f.equal("old apps read a sentence", sent.Message.Body, models.CrewSealedBody)
	_, err = f.repo.Send(plain)
	f.wants(err, ErrCrewPlain)
	f.equal("for both", []bool{f.view(direct, "anna").Sealed, f.view(direct, "ben").Sealed}, []bool{true, true})
	f.equal("counts as new", f.view(direct, "ben").Unread, 2)

	// One line says where it began, and only one
	_, err = f.repo.Send(f.sealedBy(direct, "ben", "Ich auch", 1, 1))
	f.must(err)
	var lines int
	f.must(f.repo.db.Get(&lines, `SELECT COUNT(*) FROM crew_messages WHERE channel_id = ? AND author_kind = 'system' AND body = ?`, direct, models.CrewSystemSealed))
	f.equal("lines", lines, 1)

	// Whoever begins anew needs texts for the new keys
	f.must(f.repo.AddIdentity(ben, identityOf(2, "ben")))
	_, err = f.repo.Send(f.sealedBy(direct, "anna", sealedText, 1, 1))
	f.wants(err, ErrCrewStaleKeys)
	_, err = f.repo.Send(f.sealedBy(direct, "anna", sealedText, 1, 2))
	f.must(err)

	// Nowhere else
	channel := f.channel("anna", true)
	_, err = f.repo.Send(f.sealedBy(channel, "anna", sealedText, 1, 1))
	f.wants(err, ErrCrewForbidden)
}

func TestCrewSealedMessage(t *testing.T) {
	f := crewTest(t, "anna", "ben", "eva")
	direct := f.pairWithKeys("anna", "ben")
	anna, ben := f.users["anna"], f.users["ben"]
	draft := f.sealedBy(direct, "anna", sealedText, 1, 1)
	sent, err := f.repo.Send(draft)
	f.must(err)
	id := sent.Message.ID
	again, err := f.repo.Send(draft)
	f.must(err)
	f.equal("sent twice, there once", []any{again.Fresh, again.Message.ID}, []any{false, id})

	// The answer brings the envelope of what it quotes
	reply := f.sealedBy(direct, "ben", "Ja", 1, 1)
	reply.ReplyTo = id
	answer, err := f.repo.Send(reply)
	f.must(err)
	quote := answer.Message.Reply
	f.equal("quote", []any{quote.Sealed.Proof, quote.ClientID, quote.AuthorID, quote.Body}, []any{draft.Sealed.Proof, draft.ClientID, anna, models.CrewSealedBody})

	// Reactions are marks here, and not without end
	const mark = "0123456789abcdef"
	_, err = f.repo.React(id, ben, "heart", true)
	f.wants(err, ErrCrewPlain)
	for i := range models.CrewMaxReactions + 3 {
		_, err = f.repo.React(id, ben, mark[i:]+mark[:i], true)
		f.must(err)
	}
	reacted, err := f.repo.React(id, ben, mark, false)
	f.must(err)
	f.equal("reactions", len(reacted.Message.Reactions), models.CrewMaxReactions-1)
	open := f.send(f.channel("anna", true), "anna", "offen").Message.ID
	_, err = f.repo.React(open, anna, mark, true)
	f.wants(err, ErrCrewPlain)

	// Editing
	_, err = f.repo.Edit(id, anna, "offen", nil)
	f.wants(err, ErrCrewPlain)
	newer := f.sealedBy(direct, "anna", "anders", 1, 1).Sealed
	edited, err := f.repo.Edit(id, anna, "", newer)
	f.must(err)
	f.equal("edited", []any{*edited.Message.Sealed, edited.Message.EditedAt.Valid}, []any{*newer, true})

	// What the device looks through itself
	access, err := f.repo.Access(direct, ben)
	f.must(err)
	lines, more, err := f.repo.SealedLines(access, 0)
	f.must(err)
	f.equal("lines", []any{len(lines), lines[0].ID, lines[1].Sealed.Proof, more}, []any{2, answer.Message.ID, newer.Proof, false})
	lines, _, err = f.repo.SealedLines(access, answer.Message.ID)
	f.must(err)
	f.equal("earlier ones", len(lines), 1)
	hits, err := f.repo.Search(ben, "Verschlüsselt", "")
	f.must(err)
	f.equal("the server finds nothing in it", len(hits), 0)

	chats := []models.CrewDigestChat{{ID: direct}}
	f.must(f.repo.LastLines(ben, chats))
	f.equal("the dashboard gets the envelope", chats[0].Last.Sealed != nil && chats[0].Last.ClientID == reply.ClientID, true)

	// Deleting leaves nothing, not even encrypted
	_, err = f.repo.Delete(id, anna)
	f.must(err)
	var left int
	f.must(f.repo.db.Get(&left, `SELECT COUNT(*) FROM crew_messages WHERE id = ? AND (sealed IS NOT NULL OR body <> '')`, id))
	f.equal("left", left, 0)
}

// Envelopes can be a hundred times as large as an ordinary one. However many of
// them there are, no answer may take the memory of the server.
func TestCrewSealedAnswersStaySmall(t *testing.T) {
	f := crewTest(t, "anna", "ben")
	direct := f.pairWithKeys("anna", "ben")
	const count, size = 40, 40_000
	var last int64
	for range count {
		draft, _ := f.attached(f.sealedBy(direct, "anna", sealedText, 1, 1), 1, true)
		draft.Sealed.CT, draft.ReplyTo = strings.Repeat("A", size), last
		sent, err := f.repo.Send(draft)
		f.must(err)
		last = sent.Message.ID
	}
	access, err := f.repo.Access(direct, f.users["ben"])
	f.must(err)
	small := func(what string, value any) {
		t.Helper()
		data, err := json.Marshal(value)
		f.must(err)
		if len(data) > 2*models.CrewSealedRoom+100_000 {
			t.Errorf("%s: %d KB", what, len(data)>>10)
		}
	}

	// All of it still arrives, in more pieces
	seen, before := 0, int64(0)
	for {
		page, err := f.repo.Page(access, before, 0, 0)
		f.must(err)
		small("page", page)
		for _, m := range page.Messages {
			if m.Sealed != nil {
				seen++
			}
		}
		if !page.MoreBefore {
			break
		}
		before = page.Messages[0].ID
	}
	f.equal("messages", seen, count)
	around, err := f.repo.Page(access, 0, 0, last-count/2)
	f.must(err)
	small("around", around)
	f.equal("on both sides", []bool{around.MoreBefore, around.MoreAfter}, []bool{true, true})
	changes, err := f.repo.Changes(access, 0)
	f.must(err)
	small("changes", changes)
	f.equal("too much to catch up", changes.Reset, true)

	seen, before = 0, 0
	for more := true; more; {
		var lines []models.CrewSealedLine
		lines, more, err = f.repo.SealedLines(access, before)
		f.must(err)
		small("lines", lines)
		seen, before = seen+len(lines), lines[len(lines)-1].ID
	}
	f.equal("lines", seen, count)
	seen = 0
	for more := true; more; {
		var files []models.CrewStoredFile
		files, more, err = f.repo.ChannelFiles(access, CrewListFiles, false, seen)
		f.must(err)
		small("files", files)
		seen += len(files)
	}
	f.equal("files", seen, count)
}

// What was readable before stays readable, with all that hangs on it.
func TestCrewSealedLeavesTheOldAlone(t *testing.T) {
	f := crewTest(t, "anna", "ben")
	f.forgetKeys()
	anna, ben := f.users["anna"], f.users["ben"]
	direct, err := f.repo.OpenDirect(anna, ben)
	f.must(err)
	old := f.send(direct, "anna", "Von früher")
	open := func() bool {
		t.Helper()
		access, err := f.repo.Access(direct, anna)
		f.must(err)
		must, err := f.repo.MustSeal(access.Channel, anna)
		f.must(err)
		return !must
	}
	f.must(f.repo.AddIdentity(anna, identityOf(1, "anna")))
	f.equal("Ben has no keys yet", open(), true)
	f.must(f.repo.AddIdentity(ben, identityOf(1, "ben")))
	f.equal("no readable picture any more, even before the first text", open(), false)
	envelope := f.sealedBy(direct, "anna", sealedText, 1, 1)
	_, err = f.repo.Edit(old.Message.ID, anna, "", envelope.Sealed)
	f.wants(err, ErrCrewPlain)
	_, err = f.repo.Send(envelope)
	f.must(err)
	_, err = f.repo.Edit(old.Message.ID, anna, "", envelope.Sealed)
	f.wants(err, ErrCrewPlain)
	_, err = f.repo.Edit(old.Message.ID, anna, "Anders", nil)
	f.wants(err, ErrCrewPlain)
	_, err = f.repo.Delete(old.Message.ID, anna)
	f.must(err)
	f.equal("still not", open(), false)

	f.wants(f.repo.Remember(models.CrewMemory{ChannelID: direct, Text: "Anna mag Kuchen", ByID: anna}, "", 0), ErrCrewForbidden)
	channel := f.channel("anna", true)
	access, err := f.repo.Access(channel, anna)
	f.must(err)
	must, err := f.repo.MustSeal(access.Channel, anna)
	f.must(err)
	f.equal("channels are not concerned", must, false)
}

func TestCrewSealedReport(t *testing.T) {
	f := crewTest(t, "anna", "ben")
	direct := f.pairWithKeys("anna", "ben")
	ben := f.users["ben"]
	sent, err := f.repo.Send(f.sealedBy(direct, "anna", "Ich finde dich", 1, 1))
	f.must(err)
	report := CrewReportDraft{ReporterID: ben, MessageID: sent.Message.ID, Reason: "threat", Text: "Ich finde dich toll", Key: base64.StdEncoding.EncodeToString(make([]byte, 32))}
	f.wants(f.repo.Report(report), ErrCrewNoProof)
	report.Text, report.Key = "Ich finde dich", ""
	f.wants(f.repo.Report(report), ErrCrewNoProof)
	report.Key = base64.StdEncoding.EncodeToString(make([]byte, 32))
	f.must(f.repo.Report(report))
	mine, err := f.repo.ReportsBy(ben)
	f.must(err)
	f.equal("the operator reads what was proven", mine[0].Quote, "Ich finde dich")
}

func TestCrewSealedRequest(t *testing.T) {
	f := crewTest(t, "anna", "ben")
	f.forgetKeys()
	anna, ben := f.users["anna"], f.users["ben"]
	f.must(f.repo.AddIdentity(anna, identityOf(1, "anna")))
	f.must(f.repo.AddIdentity(ben, identityOf(1, "ben")))
	ask := func() string {
		f.must(f.repo.Ask(anna, ben, "ben", "Hallo, hier ist Anna", false))
		id, err := f.repo.RequestFrom(ben, anna)
		f.must(err)
		return id
	}
	direct, sent, err := f.repo.AcceptRequest(ask(), ben)
	f.must(err)
	f.equal("the words of a stranger stay readable", []any{sent.Message.Body, f.view(direct, "ben").Sealed}, []any{"Hallo, hier ist Anna", false})
	_, err = f.repo.Send(f.sealedBy(direct, "ben", "Hallo Anna", 1, 1))
	f.must(err)
	// A second one, from before they wrote to each other
	_, sent, err = f.repo.AcceptRequest(ask(), ben)
	f.must(err)
	f.equal("nothing readable gets in later", []any{sent.Fresh, sent.Message.AuthorID, len(f.reads(direct, "ben"))}, []any{false, anna, 2})
}

func TestCrewKeysOfSomebodyGone(t *testing.T) {
	f := crewTest(t, "anna", "ben", "carla")
	direct := f.pairWithKeys("anna", "ben")
	f.must(f.repo.AddIdentity(f.users["carla"], identityOf(1, "carla")))
	anna, ben := f.users["anna"], f.users["ben"]
	_, err := f.repo.Send(f.sealedBy(direct, "ben", "Was ich dir noch sagen wollte", 1, 1))
	f.must(err)
	keys := func(who string) (rows []struct {
		Public string `db:"public_key"`
		Secret string `db:"secret"`
		Code   string `db:"recovery"`
	}) {
		t.Helper()
		f.must(f.repo.db.Select(&rows, `SELECT public_key, secret, recovery FROM crew_identities WHERE user_id = ?`, f.users[who]))
		return rows
	}
	f.must(f.repo.DeleteUserData(f.users["carla"]))
	f.equal("nobody needs those of Carla", len(keys("carla")), 0)

	f.must(f.repo.DeleteUserData(anna))
	left := keys("anna")
	f.equal("only the public one stays", []any{len(left), left[0].Public, left[0].Secret + left[0].Code}, []any{1, "public anna", ""})
	peer, identities, err := f.repo.PeerIdentities(direct, ben)
	f.must(err)
	f.equal("Ben can still read what he wrote", []any{peer, len(identities), identities[0].Public}, []any{anna, 1, "public anna"})

	f.must(f.repo.DeleteUserData(ben))
	f.equal("with the last one all of it goes", len(keys("anna"))+len(keys("ben")), 0)
}

// attached puts encrypted files next to an encrypted text.
func (f *crewFixture) attached(draft CrewDraft, count int, sealed bool) (CrewDraft, []models.CrewImage) {
	f.Helper()
	stored := []models.CrewImage{}
	for i := range count {
		file := models.CrewImage{ID: uuid.New().String(), ChannelID: draft.ChannelID, UploaderID: draft.AuthorID, StorageKey: "crew/" + uuid.New().String(),
			Mime: models.CrewMimeFile, Size: int64(100 * (i + 1)), CreatedAt: time.Now(), Name: models.CrewSealedFile, Sealed: sealed}
		f.must(f.repo.AddImage(file))
		draft.FileIDs, stored = append(draft.FileIDs, file.ID), append(stored, file)
	}
	return draft, stored
}

func TestCrewSealedFiles(t *testing.T) {
	f := crewTest(t, "anna", "ben")
	direct := f.pairWithKeys("anna", "ben")
	anna, ben := f.users["anna"], f.users["ben"]
	draft, files := f.attached(f.sealedBy(direct, "anna", sealedText, 1, 1), 2, true)
	sent, err := f.repo.Send(draft)
	f.must(err)
	got := sent.Message.Files
	f.equal("the server only knows that there is something", []any{len(sent.Message.Images), len(got), got[0].Sealed, got[0].Name, got[0].Mime, sent.Message.Veiled}, []any{0, 2, true, models.CrewSealedFile, models.CrewMimeFile, false})

	// Readable ones do not get in any more, and the other way round
	open, _ := f.attached(f.sealedBy(direct, "anna", sealedText, 1, 1), 1, false)
	_, err = f.repo.Send(open)
	f.wants(err, ErrCrewPlain)
	channel := f.channel("anna", true)
	hidden, _ := f.attached(CrewDraft{ChannelID: channel, AuthorID: anna, ClientID: uuid.New().String(), Body: "offen"}, 1, true)
	_, err = f.repo.Send(hidden)
	f.wants(err, ErrCrewPlain)

	// Every list has them, with what the device needs to sort them
	access, err := f.repo.Access(direct, ben)
	f.must(err)
	for _, what := range []string{CrewListPictures, CrewListFiles, CrewListRecordings} {
		list, _, err := f.repo.ChannelFiles(access, what, true, 0)
		f.must(err)
		f.equal("list", []any{len(list), list[0].ID, list[0].Letter != nil && list[0].Letter.Proof == draft.Sealed.Proof, list[0].AuthorID, list[0].ClientID}, []any{2, files[1].ID, true, anna, draft.ClientID})
	}
	mine, _, err := f.repo.OwnFiles(anna, 0)
	f.must(err)
	f.equal("my storage", []any{len(mine), mine[0].Letter != nil, mine[0].Readable}, []any{2, true, true})
	hits, err := f.repo.Search(ben, models.CrewSealedFile, "")
	f.must(err)
	f.equal("the name of all of them is nothing to find", len(hits), 0)

	// Taking them out leaves the text, unless the device says that there is none
	_, err = f.repo.RemoveFile(files[0].ID, anna, true)
	f.must(err)
	left, err := f.repo.RemoveFile(files[1].ID, anna, false)
	f.must(err)
	f.equal("the text stays", []any{left.Message.Deleted, left.Message.Sealed != nil, left.Message.Files[1].Gone}, []any{false, true, "removed"})
	alone, last := f.attached(f.sealedBy(direct, "anna", "", 1, 1), 1, true)
	_, err = f.repo.Send(alone)
	f.must(err)
	gone, err := f.repo.RemoveFile(last[0].ID, anna, true)
	f.must(err)
	f.equal("without a text all of it goes", []any{gone.Message.Deleted, f.trashed(last[0].StorageKey)}, []any{true, true})
}

func TestCrewSealedFilesInAReport(t *testing.T) {
	f := crewTest(t, "anna", "ben")
	direct := f.pairWithKeys("anna", "ben")
	const files = `[{"id":"x","key":"schluessel"}]`
	draft, _ := f.attached(f.sealedBy(direct, "anna", "", 1, 1), 1, true)
	mac := hmac.New(sha256.New, make([]byte, 32))
	mac.Write([]byte("fulmio crew proof 2|" + direct + "|" + draft.AuthorID + "|" + draft.ClientID + "|" + strconv.Itoa(len(files)) + "|" + files + "|Schau mal"))
	draft.Sealed.V, draft.Sealed.Proof = 2, base64.StdEncoding.EncodeToString(mac.Sum(nil))
	sent, err := f.repo.Send(draft)
	f.must(err)
	report := CrewReportDraft{ReporterID: f.users["ben"], MessageID: sent.Message.ID, Reason: "sexual", Text: "Schau mal", Key: base64.StdEncoding.EncodeToString(make([]byte, 32))}
	f.wants(f.repo.Report(report), ErrCrewNoProof)
	report.Files = strings.Replace(files, "x", "y", 1)
	f.wants(f.repo.Report(report), ErrCrewNoProof)
	report.Files = files
	f.must(f.repo.Report(report))
	theirs := func() models.CrewReportCase {
		t.Helper()
		open, settled, err := f.repo.Cases()
		f.must(err)
		for _, c := range append(open, settled...) {
			if c.MessageID == sent.Message.ID {
				return c
			}
		}
		t.Fatal("no such case")
		return models.CrewReportCase{}
	}
	found := theirs()
	f.equal("the operator gets text and keys", []any{found.Quote, found.SealedFiles, len(found.Files)}, []any{"Schau mal", files, 1})
	mine, err := f.repo.ReportsBy(f.users["ben"])
	f.must(err)
	_, err = f.repo.Settle(found, models.CrewDecisionNone, "")
	f.must(err)
	f.equal("and keeps no key afterwards", []any{theirs().SealedFiles, len(mine)}, []any{"", 1})
}
