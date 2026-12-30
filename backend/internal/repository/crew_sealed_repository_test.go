package repository

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"testing"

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
