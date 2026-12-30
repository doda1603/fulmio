package api

import (
	"context"
	"errors"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"log"
	"mime"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
	"fulmio/backend/internal/services"
	"fulmio/backend/internal/storage"
)

// Pictures and other files of Crew: upload, download, how long they stay and
// what takes up the room. Deleting them for good is up to services.CrewKeeper.

const (
	crewMaxImageBytes = 10 << 20
	crewMaxImageSide  = 8000
)

// crewFiles stores images and other files. Without it the page offers no attachments.
type crewFiles interface {
	Key(channelID string) string
	Own() bool
	Before() string
	Put(ctx context.Context, key, mime string, size int64, body io.Reader) error
	Get(ctx context.Context, key string) (io.ReadCloser, error)
	Check(ctx context.Context, key string) (storage.CrewStoreCheck, error)
}

// SetFiles switches attachments on. The keeper it gives back has to be started.
func (h *CrewHandler) SetFiles(store *storage.CrewStore) *services.CrewKeeper {
	h.files, h.keeper = store, services.NewCrewKeeper(h.repo, store, h.sync)
	return h.keeper
}

// UploadImage takes one image. The path ends in /photos/upload, which is what
// allows 11 MB instead of 1 MB (see main.go). The page shrinks it before.
// POST /api/crew/channels/:id/photos/upload
func (h *CrewHandler) UploadImage(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	access, ok := h.access(c)
	if !ok {
		return
	}
	if !access.Member {
		crewFail(c, repository.ErrCrewNotMember)
		return
	}
	if !h.mayBeOpen(c, access, user) {
		return
	}
	if h.files == nil {
		fail(c, http.StatusServiceUnavailable, "Bilder sind auf diesem Server nicht eingerichtet")
		return
	}
	if !received(c, sayTo(c)("Das Bild ist zu groß (höchstens 10 MB)")) {
		return
	}
	file, header, err := c.Request.FormFile("photo")
	if err != nil || header.Size > crewMaxImageBytes {
		fail(c, http.StatusBadRequest, "Kein Bild oder zu groß (höchstens 10 MB)")
		return
	}
	defer file.Close()
	// The content decides, not the name or what the browser claims it to be
	config, format, err := image.DecodeConfig(file)
	if err != nil || config.Width < 1 || config.Height < 1 || config.Width > crewMaxImageSide || config.Height > crewMaxImageSide {
		fail(c, http.StatusBadRequest, "Nur JPEG, PNG und GIF bis 8.000 Pixel je Seite")
		return
	}
	if _, err := file.Seek(0, io.SeekStart); err != nil {
		crewFail(c, err)
		return
	}
	if !h.hasRoom(c, user, header.Size) {
		return
	}
	stored := models.CrewImage{
		ID: uuid.New().String(), ChannelID: access.Channel.ID, UploaderID: user.ID,
		Mime: "image/" + format, Width: config.Width, Height: config.Height, Size: header.Size, CreatedAt: time.Now(),
	}
	if h.store(c, &stored, file, "Das Bild ließ sich nicht hochladen. Bitte noch einmal versuchen.") {
		c.JSON(http.StatusOK, stored)
	}
}

// UploadFile takes any other file. The larger limit for request bodies goes by
// the path, see CrewUploads.
// POST /api/crew/channels/:id/files/upload
func (h *CrewHandler) UploadFile(c *gin.Context) {
	h.takeFile(c, false, func(name string, head []byte) (string, models.CrewRecording, bool) {
		return models.CleanCrewFileName(name), models.CrewRecording{}, true
	})
}

// UploadSealed takes what a device has encrypted between two people. Whether it
// is a picture, a file or a voice message the server does not learn.
// POST /api/crew/channels/:id/sealed/upload
func (h *CrewHandler) UploadSealed(c *gin.Context) {
	h.takeFile(c, true, func(string, []byte) (string, models.CrewRecording, bool) {
		return models.CrewSealedFile, models.CrewRecording{}, true
	})
}

// UploadRecording takes a voice message: a file whose length and wave come along.
// It has a way of its own because people send many of them in a row.
// POST /api/crew/channels/:id/recordings/upload
func (h *CrewHandler) UploadRecording(c *gin.Context) {
	h.takeFile(c, false, func(name string, head []byte) (string, models.CrewRecording, bool) {
		length, _ := strconv.Atoi(c.Request.FormValue("length_ms"))
		recording := models.CrewRecording{LengthMS: length, Wave: c.Request.FormValue("wave")}
		name = models.CrewRecordingName(name, head)
		return name, recording, name != "" && recording.Valid()
	})
}

// takeFile stores one file. describe says what it is called and whether it is what it says it is.
func (h *CrewHandler) takeFile(c *gin.Context, sealed bool, describe func(name string, head []byte) (string, models.CrewRecording, bool)) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	access, ok := h.access(c)
	if !ok {
		return
	}
	if !access.Member {
		crewFail(c, repository.ErrCrewNotMember)
		return
	}
	if sealed && access.Channel.Kind != models.CrewKindDirect {
		crewFail(c, repository.ErrCrewForbidden)
		return
	}
	if !sealed && !h.mayBeOpen(c, access, user) {
		return
	}
	if h.files == nil {
		fail(c, http.StatusServiceUnavailable, "Dateien sind auf diesem Server nicht eingerichtet")
		return
	}
	if !received(c, crewFileTooLarge(c)) {
		return
	}
	defer c.Request.MultipartForm.RemoveAll()
	file, header, err := c.Request.FormFile("file")
	if err != nil || header.Size == 0 {
		fail(c, http.StatusBadRequest, "Die Datei ist leer")
		return
	}
	defer file.Close()
	most, kind := int64(models.CrewMaxFileSize), ""
	if sealed {
		most, kind = most+models.CrewSealedExtra, models.CrewMimeFile
	}
	if header.Size > most {
		failWith(c, http.StatusRequestEntityTooLarge, crewFileTooLarge(c))
		return
	}
	if !h.hasRoom(c, user, header.Size) {
		return
	}
	head := make([]byte, 16)
	n, err := io.ReadFull(file, head)
	if err != nil && !errors.Is(err, io.ErrUnexpectedEOF) {
		crewFail(c, err)
		return
	}
	if _, err := file.Seek(0, io.SeekStart); err != nil {
		crewFail(c, err)
		return
	}
	name, recording, ok := describe(header.Filename, head[:n])
	if !ok {
		fail(c, http.StatusBadRequest, "Diese Aufnahme lässt sich nicht verschicken")
		return
	}
	if kind == "" {
		kind = models.CrewFileMime(head[:n])
	}
	stored := models.CrewImage{
		ID: uuid.New().String(), ChannelID: access.Channel.ID, UploaderID: user.ID, Name: name,
		Mime: kind, Size: header.Size, CreatedAt: time.Now(), CrewRecording: recording, Sealed: sealed,
	}
	if h.store(c, &stored, file, "Die Datei ließ sich nicht hochladen. Bitte noch einmal versuchen.") {
		c.JSON(http.StatusOK, models.CrewFile{ID: stored.ID, Name: stored.Name, Mime: stored.Mime, Size: stored.Size, Sealed: sealed, CrewRecording: recording})
	}
}

// mayBeOpen answers itself where only encrypted attachments get in. Before
// anything is read: an old app would leave a picture or a name here for a day.
func (h *CrewHandler) mayBeOpen(c *gin.Context, access models.CrewAccess, user *models.User) bool {
	must, err := h.repo.MustSeal(access.Channel, user.ID)
	if err == nil && must {
		err = repository.ErrCrewPlain
	}
	if err != nil {
		crewFail(c, err)
	}
	return err == nil
}

// hasRoom answers itself if the account has used up what it may store.
func (h *CrewHandler) hasRoom(c *gin.Context, user *models.User, size int64) bool {
	if user.IsSuperadmin() {
		return true
	}
	used, err := h.repo.StorageUsed(user.ID)
	if err != nil {
		crewFail(c, err)
		return false
	}
	if used+size > models.CrewMaxStorage {
		fail(c, http.StatusConflict, "Dein Platz für Anhänge ist voll (1 GB). Unter „Mein Speicher“ siehst du, was ihn belegt.")
		return false
	}
	return true
}

// store puts a file away and remembers it, or answers with the problem. What
// comes up without being remembered is deleted again, see ExpectFile.
func (h *CrewHandler) store(c *gin.Context, stored *models.CrewImage, file io.Reader, problem string) bool {
	stored.StorageKey = h.files.Key(stored.ChannelID)
	if err := h.repo.ExpectFile(stored.StorageKey); err != nil {
		crewFail(c, err)
		return false
	}
	if err := h.files.Put(c.Request.Context(), stored.StorageKey, stored.Mime, stored.Size, file); err != nil {
		upstreamError(c, err, problem)
		return false
	}
	if err := h.repo.AddImage(*stored); err != nil {
		crewFail(c, err)
		return false
	}
	return true
}

func crewFileTooLarge(c *gin.Context) string {
	return sayTo(c)("Die Datei ist zu groß (höchstens %d MB)", models.CrewMaxFileSize>>20)
}

// crewMayView decides about an attachment. Before its message is sent only the
// uploader sees it.
func crewMayView(stored models.CrewImage, access models.CrewAccess, userID string) bool {
	if !stored.MessageID.Valid {
		return stored.UploaderID == userID
	}
	return stored.MessageID.Int64 >= access.VisibleFrom
}

// crewFileID is the id without the ending, which only keeps gzip away.
func crewFileID(c *gin.Context) string { return strings.TrimSuffix(c.Param("file"), ".jpg") }

// attachment finds what an account asks for and may have. Pictures and files
// have an address each: a file must never come back as a picture, which the
// browser would show.
func (h *CrewHandler) attachment(c *gin.Context, file bool) (models.CrewImage, bool) {
	user, ok := crewUser(c)
	if !ok {
		return models.CrewImage{}, false
	}
	stored, err := h.repo.Image(crewFileID(c))
	if err == nil && stored.IsFile() != file {
		err = repository.ErrCrewNotFound
	}
	if err != nil {
		crewFail(c, err)
		return stored, false
	}
	access, err := h.repo.Access(stored.ChannelID, user.ID)
	if err == nil && !crewMayView(stored, access, user.ID) {
		err = repository.ErrCrewNotFound
	}
	if err != nil {
		crewFail(c, err)
		return stored, false
	}
	return stored, true
}

// GET /api/crew/images/:file
func (h *CrewHandler) Image(c *gin.Context) {
	if stored, ok := h.attachment(c, false); ok {
		h.writeImage(c, stored)
	}
}

// GET /api/crew/files/:file
func (h *CrewHandler) File(c *gin.Context) {
	if stored, ok := h.attachment(c, true); ok {
		h.writeFile(c, stored)
	}
}

// writeFile hands a file out as a download, never as something to run.
func (h *CrewHandler) writeFile(c *gin.Context, stored models.CrewImage) {
	if h.files == nil {
		crewFail(c, repository.ErrCrewNotFound)
		return
	}
	body, err := h.files.Get(c.Request.Context(), stored.StorageKey)
	if err != nil {
		upstreamError(c, err, "Die Datei ließ sich nicht laden")
		return
	}
	defer body.Close()
	c.Header("Content-Type", stored.Mime)
	c.DataFromReader(http.StatusOK, stored.Size, stored.Mime, body, map[string]string{
		"Content-Disposition":     mime.FormatMediaType("attachment", map[string]string{"filename": stored.Name}),
		"Content-Security-Policy": "sandbox; default-src 'none'",
	})
}

func (h *CrewHandler) writeImage(c *gin.Context, stored models.CrewImage) {
	if h.files == nil {
		crewFail(c, repository.ErrCrewNotFound)
		return
	}
	body, err := h.files.Get(c.Request.Context(), stored.StorageKey)
	if err != nil {
		upstreamError(c, err, "Das Bild ließ sich nicht laden")
		return
	}
	defer body.Close()
	// The middleware has marked every API answer as JSON, and gin keeps what is there
	c.Header("Content-Type", stored.Mime)
	c.DataFromReader(http.StatusOK, stored.Size, stored.Mime, body, map[string]string{"Content-Disposition": "inline"})
}

// ---- How long they stay

// GET /api/crew/channels/:id/keep
func (h *CrewHandler) Kept(c *gin.Context) {
	access, ok := h.access(c)
	if !ok {
		return
	}
	if !access.Member {
		crewFail(c, repository.ErrCrewNotMember)
		return
	}
	kept, err := h.repo.Kept(access.Channel.ID, time.Now())
	if err != nil {
		crewFail(c, err)
		return
	}
	c.JSON(http.StatusOK, kept)
}

// PUT /api/crew/channels/:id/keep
func (h *CrewHandler) SetKeep(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	var input struct {
		Days *int `json:"days"`
	}
	if !crewBind(c, &input) {
		return
	}
	if input.Days == nil || !models.ValidCrewKeep(*input.Days) {
		fail(c, http.StatusBadRequest, "Unbekannte Einstellung")
		return
	}
	if err := h.repo.SetKeep(c.Param("id"), user.ID, *input.Days); err != nil {
		crewFail(c, err)
		return
	}
	h.sync(c.Param("id"))
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// ---- Lists

// ChannelFiles lists what lies in a channel.
// GET /api/crew/channels/:id/files?pictures=1&recordings=1&largest=1&skip=
func (h *CrewHandler) ChannelFiles(c *gin.Context) {
	access, ok := h.access(c)
	if !ok {
		return
	}
	what := repository.CrewListFiles
	if c.Query("pictures") == "1" {
		what = repository.CrewListPictures
	} else if c.Query("recordings") == "1" {
		what = repository.CrewListRecordings
	}
	files, more, err := h.repo.ChannelFiles(access, what, c.Query("largest") == "1", int(crewNumber(c, "skip")))
	if err != nil {
		crewFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"files": files, "more": more})
}

// MyFiles is what an account has uploaded, the largest first.
// GET /api/crew/storage?skip=
func (h *CrewHandler) MyFiles(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	used, err := h.repo.StorageUsed(user.ID)
	if err != nil {
		crewFail(c, err)
		return
	}
	files, more, err := h.repo.OwnFiles(user.ID, int(crewNumber(c, "skip")))
	if err != nil {
		crewFail(c, err)
		return
	}
	limit := int64(models.CrewMaxStorage)
	if user.IsSuperadmin() {
		limit = 0
	}
	c.JSON(http.StatusOK, gin.H{"files": files, "more": more, "used": used, "limit": limit})
}

// RemoveFile takes one attachment out of its message.
// DELETE /api/crew/attachments/:file?empty=1
func (h *CrewHandler) RemoveFile(c *gin.Context) {
	user, ok := crewUser(c)
	if !ok {
		return
	}
	sent, err := h.repo.RemoveFile(crewFileID(c), user.ID, c.Query("empty") == "1")
	if err != nil {
		crewFail(c, err)
		return
	}
	h.keeper.Wake()
	h.announce(sent)
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// ---- For the superadmin

// AdminStorage says how much there is and whether everything is as it should be.
// GET /api/crew/admin/storage
func (h *CrewHandler) AdminStorage(c *gin.Context) {
	if _, ok := crewSuperadmin(c); !ok {
		return
	}
	if h.files == nil {
		c.JSON(http.StatusOK, gin.H{"ready": false})
		return
	}
	state, err := h.repo.Storage(h.files.Before())
	if err != nil {
		crewFail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ready": true, "own": h.files.Own(), "count": state.Count, "size": state.Size, "moving": state.Moving, "stuck": state.Stuck})
}

// AdminCheckStorage tries the storage with a small file.
// POST /api/crew/admin/storage/check
func (h *CrewHandler) AdminCheckStorage(c *gin.Context) {
	if _, ok := crewSuperadmin(c); !ok {
		return
	}
	if h.files == nil {
		fail(c, http.StatusServiceUnavailable, "Dateien sind auf diesem Server nicht eingerichtet")
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 45*time.Second)
	defer cancel()
	key := h.files.Key("check")
	if err := h.repo.ExpectFile(key); err != nil {
		crewFail(c, err)
		return
	}
	check, err := h.files.Check(ctx, key)
	if err != nil {
		log.Printf("crew storage check: %v", err)
	}
	if check.Deletes {
		if err := h.repo.TrashDone(key); err != nil {
			log.Printf("crew storage check: %v", err)
		}
	}
	c.JSON(http.StatusOK, check)
}

// reportedAttachment finds what belongs to a message somebody has reported, as
// long as the report is open.
func (h *CrewHandler) reportedAttachment(c *gin.Context, file bool) (models.CrewImage, bool) {
	if _, ok := crewSuperadmin(c); !ok {
		return models.CrewImage{}, false
	}
	stored, err := h.repo.Image(crewFileID(c))
	if err == nil && (!stored.MessageID.Valid || stored.IsFile() != file) {
		err = repository.ErrCrewNotFound
	}
	if err == nil {
		var reported bool
		if reported, err = h.repo.Reported(stored.MessageID.Int64); err == nil && !reported {
			err = repository.ErrCrewNotFound
		}
	}
	if err != nil {
		crewFail(c, err)
		return stored, false
	}
	return stored, true
}

// GET /api/crew/admin/files/:file
func (h *CrewHandler) AdminFile(c *gin.Context) {
	if stored, ok := h.reportedAttachment(c, true); ok {
		h.writeFile(c, stored)
	}
}

// GET /api/crew/admin/images/:file
func (h *CrewHandler) AdminImage(c *gin.Context) {
	if stored, ok := h.reportedAttachment(c, false); ok {
		h.writeImage(c, stored)
	}
}

var _ crewFiles = (*storage.CrewStore)(nil)
