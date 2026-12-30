package repository

import (
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"fulmio/backend/internal/models"
)

const oneDay = 24 * time.Hour

// post sends a message with attachments that are some days old. A name makes a
// file of it, without one it is a picture.
func (f *crewFixture) post(channel, who, body string, age time.Duration, names ...string) (CrewSent, []models.CrewImage) {
	f.Helper()
	draft := CrewDraft{ChannelID: channel, AuthorID: f.users[who], ClientID: uuid.New().String(), Body: body}
	stored := []models.CrewImage{}
	for i, name := range names {
		image := models.CrewImage{ID: uuid.New().String(), ChannelID: channel, UploaderID: f.users[who], StorageKey: "crew/" + uuid.New().String(),
			Mime: "image/jpeg", Width: 4, Height: 3, Size: int64(100 * (i + 1)), CreatedAt: time.Now().Add(-age), Name: name}
		f.must(f.repo.AddImage(image))
		stored = append(stored, image)
		if name == "" {
			draft.ImageIDs = append(draft.ImageIDs, image.ID)
		} else {
			draft.FileIDs = append(draft.FileIDs, image.ID)
		}
	}
	sent, err := f.repo.Send(draft)
	f.must(err)
	return sent, stored
}

func (f *crewFixture) message(id int64) models.CrewMessage {
	f.Helper()
	message, err := f.repo.message(id)
	f.must(err)
	return message
}

func TestCrewKeep(t *testing.T) {
	f := crewTest(t, "anna", "ben", "eva")
	id := f.channel("anna", false)
	_, err := f.repo.AddMember(id, f.users["anna"], f.users["ben"])
	f.must(err)
	old, files := f.post(id, "ben", "", 40*oneDay, "", "Rechnung.pdf")
	young, _ := f.post(id, "ben", "Neu", 5*oneDay, "")
	other := f.channel("eva", false)
	elsewhere, _ := f.post(other, "eva", "", 400*oneDay, "")

	f.wants(f.repo.SetKeep(id, f.users["ben"], 30), ErrCrewForbidden)
	f.wants(f.repo.SetKeep(id, f.users["eva"], 30), ErrCrewNotFound)
	kept, err := f.repo.Kept(id, time.Now())
	f.must(err)
	f.equal("before the choice", kept, CrewKept{CrewAmount: models.CrewAmount{Count: 3, Size: 400}, Older: map[int]models.CrewAmount{30: {Count: 2, Size: 300}, 90: {}, 365: {}}})

	f.must(f.repo.SetKeep(id, f.users["anna"], 30))
	f.must(f.repo.SetKeep(id, f.users["anna"], 30)) // no second line in the channel
	access, err := f.repo.Access(id, f.users["ben"])
	f.must(err)
	page, err := f.repo.Page(access, 0, 0, 0)
	f.must(err)
	last := page.Messages[len(page.Messages)-1]
	f.equal("the line in the channel", []string{last.AuthorKind, last.Body, page.Messages[len(page.Messages)-2].Body}, []string{"system", "keep:30", "Neu"})
	f.equal("what the list says", f.view(id, "ben").KeepDays, 30)

	// The others have time to save what is too old already
	soon := time.Now().Add(models.CrewKeepGrace - time.Hour)
	changed, err := f.repo.ExpireFiles(soon)
	f.must(err)
	f.equal("within the time that is left", slices.Contains(changed, id), false)
	before := f.message(old.Message.ID).Rev
	changed, err = f.repo.ExpireFiles(time.Now().Add(models.CrewKeepGrace + time.Hour))
	f.must(err)
	f.equal("afterwards", []bool{slices.Contains(changed, id), slices.Contains(changed, other)}, []bool{true, false})

	m := f.message(old.Message.ID)
	f.equal("the message says what was there", []string{m.Images[0].Gone, m.Files[0].Gone, m.Files[0].Name}, []string{"expired", "expired", "Rechnung.pdf"})
	f.equal("devices learn of it", m.Rev > before, true)
	access, err = f.repo.Access(id, f.users["ben"])
	f.must(err)
	f.equal("up to the number of the channel", access.Channel.Rev, m.Rev)
	_, err = f.repo.Image(files[1].ID)
	f.wants(err, ErrCrewNotFound)
	f.equal("the files go", []bool{f.trashed(files[0].StorageKey), f.trashed(files[1].StorageKey)}, []bool{true, true})
	f.equal("the young one stays", f.message(young.Message.ID).Images[0].Gone, "")
	f.equal("and so does the other channel", f.message(elsewhere.Message.ID).Images[0].Gone, "")
	used, err := f.repo.StorageUsed(f.users["ben"])
	f.must(err)
	f.equal("room again", used, int64(100))
	changed, err = f.repo.ExpireFiles(time.Now().Add(models.CrewKeepGrace + time.Hour))
	f.must(err)
	f.equal("a second round changes nothing", slices.Contains(changed, id), false)

	// Taking it back in time saves everything
	f.must(f.repo.SetKeep(id, f.users["anna"], 0))
	changed, err = f.repo.ExpireFiles(time.Now().Add(1000 * oneDay))
	f.must(err)
	f.equal("for good", slices.Contains(changed, id), false)
}

func TestCrewKeepBetweenTwo(t *testing.T) {
	f := crewTest(t, "anna", "ben", "eva")
	id, err := f.repo.OpenDirect(f.users["anna"], f.users["ben"])
	f.must(err)
	f.wants(f.repo.SetKeep(id, f.users["eva"], 30), ErrCrewNotFound)
	f.must(f.repo.SetKeep(id, f.users["ben"], 90))
	f.must(f.repo.SetKeep(id, f.users["anna"], 30))
	f.equal("both may decide", f.view(id, "ben").KeepDays, 30)
}

// More than fits into one step, and more than a device can catch up with.
func TestCrewKeepMany(t *testing.T) {
	f := crewTest(t, "anna")
	id := f.channel("anna", false)
	for range 75 {
		f.post(id, "anna", "", 40*oneDay, "", "", "")
	}
	f.must(f.repo.SetKeep(id, f.users["anna"], 30))
	_, err := f.repo.ExpireFiles(time.Now().Add(models.CrewKeepGrace + time.Hour))
	f.must(err)
	kept, err := f.repo.Kept(id, time.Now())
	f.must(err)
	f.equal("left", kept.Count, int64(0))
}

func TestCrewRemoveFile(t *testing.T) {
	f := crewTest(t, "anna", "ben", "eva")
	id := f.channel("anna", false)
	for _, name := range []string{"ben", "eva"} {
		_, err := f.repo.AddMember(id, f.users["anna"], f.users[name])
		f.must(err)
	}
	sent, files := f.post(id, "ben", "", 0, "", "Kündigung.pdf")
	_, err := f.repo.RemoveFile(files[1].ID, f.users["eva"], false)
	f.wants(err, ErrCrewForbidden)
	_, err = f.repo.RemoveFile(files[1].ID, uuid.New().String(), false)
	f.wants(err, ErrCrewNotFound)

	after, err := f.repo.RemoveFile(files[1].ID, f.users["ben"], false)
	f.must(err)
	f.equal("its name goes too", []string{after.Message.Files[0].Name, after.Message.Files[0].Gone, after.Message.Images[0].Gone}, []string{"Datei", "removed", ""})
	f.equal("everybody hears of it", []any{len(after.Members), after.Message.Rev == after.Channel.Rev, after.Message.Rev > sent.Message.Rev}, []any{3, true, true})
	_, err = f.repo.RemoveFile(files[1].ID, f.users["ben"], false)
	f.wants(err, ErrCrewNotFound)

	// Also after leaving, it counts for the one who has uploaded it
	_, err = f.repo.Leave(id, f.users["ben"])
	f.must(err)
	own, more, err := f.repo.OwnFiles(f.users["ben"], 0)
	f.must(err)
	f.equal("own files", []any{len(own), more, own[0].ID, own[0].Readable}, []any{1, false, files[0].ID, false})
	after, err = f.repo.RemoveFile(files[0].ID, f.users["ben"], false)
	f.must(err)
	f.equal("nothing is left of the message", after.Message.Deleted, true)
	f.equal("files go", []bool{f.trashed(files[0].StorageKey), f.trashed(files[1].StorageKey)}, []bool{true, true})

	// The owner of the channel may, and what is written stays
	_, files = f.post(id, "eva", "Schau mal", 0, "")
	after, err = f.repo.RemoveFile(files[0].ID, f.users["anna"], false)
	f.must(err)
	f.equal("text stays", []any{after.Message.Deleted, after.Message.Body, after.Message.Images[0].Gone}, []any{false, "Schau mal", "removed"})
}

func TestCrewVoiceMessages(t *testing.T) {
	f := crewTest(t, "anna", "ben")
	id, err := f.repo.OpenDirect(f.users["anna"], f.users["ben"])
	f.must(err)
	recording := models.CrewRecording{LengthMS: 42_000, Wave: strings.Repeat("08cf", 16)}
	speak := func(age time.Duration) (CrewSent, models.CrewImage) {
		t.Helper()
		stored := models.CrewImage{ID: uuid.New().String(), ChannelID: id, UploaderID: f.users["anna"], StorageKey: "crew/" + uuid.New().String(),
			Mime: models.CrewMimeFile, Size: 300_000, CreatedAt: time.Now().Add(-age), Name: "Sprachnachricht.m4a", CrewRecording: recording}
		f.must(f.repo.AddImage(stored))
		sent, err := f.repo.Send(CrewDraft{ChannelID: id, AuthorID: f.users["anna"], ClientID: uuid.New().String(), FileIDs: []string{stored.ID}})
		f.must(err)
		return sent, stored
	}
	sent, stored := speak(0)
	f.equal("length and wave come along", sent.Message.Files[0].CrewRecording, recording)
	f.equal("nothing to read", sent.Message.OnlyRecording(), true)
	again, err := f.repo.Image(stored.ID)
	f.must(err)
	f.equal("stored", again.CrewRecording, recording)
	f.post(id, "ben", "", 0, "Sprachnachricht der Bank.pdf")

	answer, err := f.repo.Send(CrewDraft{ChannelID: id, AuthorID: f.users["ben"], ClientID: uuid.New().String(), Body: "Ja!", ReplyTo: sent.Message.ID})
	f.must(err)
	f.equal("an answer says what it was", []bool{answer.Message.Reply.HasVoice, answer.Message.Reply.HasFiles}, []bool{true, true})
	hits, err := f.repo.Search(f.users["ben"], "sprachnachricht", "")
	f.must(err)
	f.equal("they all have the same name, only the file is found", []any{len(hits), hits[0].File}, []any{1, "Sprachnachricht der Bank.pdf"})
	own, _, err := f.repo.OwnFiles(f.users["anna"], 0)
	f.must(err)
	f.equal("in the list of what somebody has uploaded", own[0].CrewRecording, recording)
	access, err := f.repo.Access(id, f.users["ben"])
	f.must(err)
	spoken, _, err := f.repo.ChannelFiles(access, CrewListRecordings, false, 0)
	f.must(err)
	files, _, err := f.repo.ChannelFiles(access, CrewListFiles, false, 0)
	f.must(err)
	f.equal("apart from the files", []any{len(spoken), spoken[0].ID, len(files), files[0].Name}, []any{1, stored.ID, 1, "Sprachnachricht der Bank.pdf"})

	after, err := f.repo.RemoveFile(stored.ID, f.users["anna"], false)
	f.must(err)
	f.equal("without it nothing is left", []bool{after.Message.Deleted, f.trashed(stored.StorageKey)}, []bool{true, true})

	old, stored := speak(40 * oneDay)
	f.must(f.repo.SetKeep(id, f.users["ben"], 30))
	_, err = f.repo.db.Exec(`UPDATE crew_channels SET keep_from = ? WHERE id = ?`, time.Now().Add(-time.Hour), id)
	f.must(err)
	_, err = f.repo.ExpireFiles(time.Now())
	f.must(err)
	f.equal("only its length is left", f.message(old.Message.ID).Files[0], models.CrewFile{ID: stored.ID, Name: "Sprachnachricht.m4a", Mime: models.CrewMimeFile, Size: 300_000,
		Gone: "expired", CrewRecording: models.CrewRecording{LengthMS: 42_000}})
}

func TestCrewChannelFiles(t *testing.T) {
	f := crewTest(t, "anna", "ben")
	id := f.channel("anna", false)
	f.post(id, "anna", "privat", 9*oneDay, "geheim.txt")
	f.must(f.repo.SetVisibility(id, f.users["anna"], true, false))
	f.post(id, "anna", "", 3*oneDay, "", "a.pdf", "b.pdf")
	f.post(id, "ben", "", oneDay, "c.pdf")
	names := func(who, what string, largest bool, skip int) []string {
		t.Helper()
		access, err := f.repo.Access(id, f.users[who])
		f.must(err)
		files, _, err := f.repo.ChannelFiles(access, what, largest, skip)
		f.must(err)
		list := []string{}
		for _, file := range files {
			list = append(list, file.Name)
		}
		return list
	}
	f.equal("newest first, nothing from the private time", len(names("ben", CrewListFiles, false, 0)), 3)
	f.equal("newest", names("ben", CrewListFiles, false, 0)[0], "c.pdf")
	f.equal("largest", names("ben", CrewListFiles, true, 0), []string{"b.pdf", "a.pdf", "c.pdf"})
	f.equal("the rest", names("ben", CrewListFiles, true, 2), []string{"c.pdf"})
	f.equal("pictures", names("ben", CrewListPictures, false, 0), []string{""})
	f.equal("members from before see all", len(names("anna", CrewListFiles, false, 0)), 4)
}

func TestCrewFileMoves(t *testing.T) {
	f := crewTest(t, "anna")
	id := f.channel("anna", false)
	sent, files := f.post(id, "anna", "", 0, "", "a.pdf")
	folder := files[0].StorageKey[:len(files[0].StorageKey)-1]
	list, err := f.repo.FilesUnder(folder, "", 10)
	f.must(err)
	f.equal("found by the folder", []any{len(list), list[0].ID, list[0].Size}, []any{1, files[0].ID, int64(100)})

	f.must(f.repo.ExpectFile("files/neu"))
	t.Cleanup(func() { f.repo.TrashDone("files/neu"); f.repo.TrashDone("files/zu spät") })
	later := func() []CrewTrashed {
		due, err := f.repo.DueTrash(time.Now().Add(2*time.Hour), 100000)
		f.must(err)
		return due
	}
	f.equal("a copy that nobody claims is deleted", containsKey(later(), "files/neu"), true)
	moved, err := f.repo.MoveFile(list[0], "files/neu")
	f.must(err)
	f.equal("moved, the copy is safe", []bool{moved, containsKey(later(), "files/neu")}, []bool{true, false})
	f.equal("the old one goes a little later", []bool{f.trashed(files[0].StorageKey), containsKey(later(), files[0].StorageKey)}, []bool{false, true})
	image, err := f.repo.Image(files[0].ID)
	f.must(err)
	f.equal("it lies there now", image.StorageKey, "files/neu")

	// Another server was faster: its copy must not be touched
	f.must(f.repo.ExpectFile("files/zu spät"))
	moved, err = f.repo.MoveFile(list[0], "files/zu spät")
	f.must(err)
	f.equal("too late", []bool{moved, containsKey(later(), "files/zu spät"), containsKey(later(), "files/neu")}, []bool{false, true, false})
	_, err = f.repo.Delete(sent.Message.ID, f.users["anna"])
	f.must(err)
	f.equal("deleting follows it", f.trashed("files/neu"), true)
}

func TestCrewTrashTriesAgain(t *testing.T) {
	f := crewTest(t)
	key := "crew/" + uuid.New().String()
	t.Cleanup(func() { f.repo.TrashDone(key) })
	f.must(f.repo.ExpectFile(key))
	now := time.Now().Add(2 * time.Hour)
	f.must(f.repo.TrashLater(CrewTrashed{Key: key}, now))
	at := func(when time.Time) bool {
		due, err := f.repo.DueTrash(when, 100000)
		f.must(err)
		return containsKey(due, key)
	}
	f.equal("not at once, but soon", []bool{at(now.Add(time.Minute)), at(now.Add(6 * time.Minute))}, []bool{false, true})
	state, err := f.repo.Storage("crew/")
	f.must(err)
	f.equal("the superadmin sees it", state.Stuck > 0, true)
	f.must(f.repo.TrashDone(key))
	f.equal("done", at(now.Add(oneDay)), false)
	if _, err := f.repo.RemoveFile("gibt es nicht", "niemand", false); !errors.Is(err, ErrCrewNotFound) {
		t.Error(err)
	}
}

func containsKey(list []CrewTrashed, key string) bool {
	return slices.ContainsFunc(list, func(file CrewTrashed) bool { return file.Key == key })
}
