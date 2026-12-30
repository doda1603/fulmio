package repository

import (
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"time"

	"github.com/jmoiron/sqlx"

	"fulmio/backend/internal/models"
)

// Pictures and files of Crew (crew_images) and what has to be deleted from the
// storage (crew_trash). A file is put on that list in the same transaction that
// forgets it, so no restart and no failed request leaves one behind that
// nobody knows any more. services.CrewKeeper works the list off.

// crewUploadGrace: a file on its way up is on the list too, for the case that
// its row never comes. Longer than any upload takes.
const crewUploadGrace = time.Hour

const crewTrash = `INSERT INTO crew_trash (storage_key, next_try) `
const crewTrashAgain = ` ON DUPLICATE KEY UPDATE next_try = VALUES(next_try)`

func trashFiles(tx *sqlx.Tx, where string, args ...any) error {
	_, err := tx.Exec(crewTrash+`SELECT storage_key, ? FROM crew_images WHERE gone = '' AND `+where+crewTrashAgain, append([]any{time.Now()}, args...)...)
	return err
}

// dropFiles forgets attachments and has their files deleted.
func dropFiles(tx *sqlx.Tx, where string, args ...any) error {
	if err := trashFiles(tx, where, args...); err != nil {
		return err
	}
	_, err := tx.Exec(`DELETE FROM crew_images WHERE `+where, args...)
	return err
}

// ExpectFile is called before a file goes up. If AddImage or MoveFile does not
// follow, it is deleted again.
func (r *CrewRepository) ExpectFile(key string) error {
	if _, err := r.db.Exec(crewTrash+`VALUES (?, ?)`+crewTrashAgain, key, time.Now().Add(crewUploadGrace)); err != nil {
		return fmt.Errorf("crew expect file: %w", err)
	}
	return nil
}

func (r *CrewRepository) AddImage(image models.CrewImage) error {
	return r.inTx("add image", func(tx *sqlx.Tx) error {
		if _, err := tx.Exec(`DELETE FROM crew_trash WHERE storage_key = ?`, image.StorageKey); err != nil {
			return err
		}
		_, err := tx.NamedExec(`INSERT INTO crew_images (id, channel_id, uploader_id, storage_key, mime, width, height, size, created_at, name, length_ms, wave, sealed)
			VALUES (:id, :channel_id, :uploader_id, :storage_key, :mime, :width, :height, :size, :created_at, :name, :length_ms, :wave, :sealed)`, image)
		return err
	})
}

const crewImageColumns = `id, channel_id, uploader_id, message_id, storage_key, mime, width, height, size, created_at, name, gone, length_ms, wave, sealed`

// Image finds an attachment that is still there.
func (r *CrewRepository) Image(id string) (models.CrewImage, error) {
	var image models.CrewImage
	err := r.db.Get(&image, `SELECT `+crewImageColumns+` FROM crew_images WHERE id = ? AND gone = ''`, id)
	if errors.Is(err, sql.ErrNoRows) {
		return image, ErrCrewNotFound
	}
	if err != nil {
		return image, fmt.Errorf("crew image: %w", err)
	}
	return image, nil
}

const crewAmount = `COUNT(*) AS count, CAST(COALESCE(SUM(size), 0) AS SIGNED) AS size`

// StorageUsed adds up what an account has uploaded and what is still there.
func (r *CrewRepository) StorageUsed(userID string) (int64, error) {
	var used models.CrewAmount
	if err := r.db.Get(&used, `SELECT `+crewAmount+` FROM crew_images WHERE uploader_id = ? AND gone = ''`, userID); err != nil {
		return 0, fmt.Errorf("crew storage: %w", err)
	}
	return used.Size, nil
}

// SweepImages forgets what was uploaded but never sent.
func (r *CrewRepository) SweepImages(before time.Time) error {
	return r.inTx("sweep images", func(tx *sqlx.Tx) error {
		return dropFiles(tx, `message_id IS NULL AND created_at < ?`, before)
	})
}

// ---- What a channel keeps

// lockKeeper lets those in who decide how long files stay: whoever runs it, and in a
// direct channel both.
func lockKeeper(tx *sqlx.Tx, channelID, userID string) (models.CrewChannel, error) {
	channel, err := lockChannel(tx, channelID)
	if err != nil || channel.Kind != models.CrewKindDirect {
		if err == nil {
			return lockManaged(tx, channelID, userID)
		}
		return channel, err
	}
	var member int
	if err := tx.Get(&member, `SELECT COUNT(*) FROM crew_members WHERE channel_id = ? AND user_id = ?`, channelID, userID); err != nil {
		return channel, err
	}
	if member == 0 {
		return channel, ErrCrewNotFound
	}
	if blocked, err := pairBlocked(tx, channelID); err != nil || blocked {
		return channel, errors.Join(ErrCrewBlocked, err)
	}
	return channel, nil
}

// SetKeep decides how many days pictures and files stay, 0 for good. A line in
// the channel tells everybody, and what is too old already stays for a while.
func (r *CrewRepository) SetKeep(channelID, userID string, days int) error {
	return r.inTx("set keep", func(tx *sqlx.Tx) error {
		channel, err := lockKeeper(tx, channelID, userID)
		if err != nil || channel.KeepDays == days {
			return err
		}
		from := models.NullTime{}
		if days > 0 {
			from.Valid, from.Time = true, time.Now().Add(models.CrewKeepGrace)
		}
		if _, err := tx.Exec(`UPDATE crew_channels SET keep_days = ?, keep_from = ? WHERE id = ?`, days, from, channelID); err != nil {
			return err
		}
		return addSystem(tx, &channel, userID, models.CrewSystemKeep+strconv.Itoa(days))
	})
}

// CrewKept is what a channel has, and how much of it is older than a number of days.
type CrewKept struct {
	models.CrewAmount
	Older map[int]models.CrewAmount `json:"older"`
}

// Kept says before the choice what it would mean.
func (r *CrewRepository) Kept(channelID string, now time.Time) (CrewKept, error) {
	kept := CrewKept{Older: map[int]models.CrewAmount{}}
	const query = `SELECT ` + crewAmount + ` FROM crew_images WHERE channel_id = ? AND message_id IS NOT NULL AND gone = '' AND created_at < ?`
	err := r.db.Get(&kept.CrewAmount, query, channelID, now)
	for _, days := range models.CrewKeepDays[1:] {
		if err != nil {
			break
		}
		var older models.CrewAmount
		err = r.db.Get(&older, query, channelID, now.AddDate(0, 0, -days))
		kept.Older[days] = older
	}
	if err != nil {
		return kept, fmt.Errorf("crew kept: %w", err)
	}
	return kept, nil
}

// crewExpireBatch attachments of a channel go in one transaction
const crewExpireBatch = 200

// ExpireFiles lets go of what the channels do not want to keep any longer, and
// says which channels have changed. The messages stay and say that something was there.
func (r *CrewRepository) ExpireFiles(now time.Time) ([]string, error) {
	due := []string{}
	if err := r.db.Select(&due, `SELECT DISTINCT c.id FROM crew_channels c JOIN crew_images i ON i.channel_id = c.id
		WHERE c.keep_days > 0 AND (c.keep_from IS NULL OR c.keep_from <= ?)
		AND i.gone = '' AND i.message_id IS NOT NULL AND i.created_at < DATE_SUB(?, INTERVAL c.keep_days DAY)`, now, now); err != nil {
		return nil, fmt.Errorf("crew expire: %w", err)
	}
	changed := []string{}
	for _, id := range due {
		for {
			gone, err := r.expireSome(id, now)
			if err != nil {
				return changed, err
			}
			if gone > 0 && !slices.Contains(changed, id) {
				changed = append(changed, id)
			}
			if gone < crewExpireBatch {
				break
			}
		}
	}
	return changed, nil
}

func (r *CrewRepository) expireSome(channelID string, now time.Time) (gone int, err error) {
	err = r.inTx("expire files", func(tx *sqlx.Tx) error {
		channel, err := lockChannel(tx, channelID)
		if errors.Is(err, ErrCrewNotFound) {
			return nil
		}
		// Somebody may have chosen differently a moment ago
		if err != nil || channel.KeepDays == 0 || (channel.KeepFrom.Valid && channel.KeepFrom.Time.After(now)) {
			return err
		}
		var files []struct {
			ID        string `db:"id"`
			MessageID int64  `db:"message_id"`
		}
		if err := tx.Select(&files, `SELECT id, message_id FROM crew_images WHERE channel_id = ? AND gone = '' AND message_id IS NOT NULL AND created_at < ?
			ORDER BY message_id, id LIMIT ? FOR UPDATE`, channelID, now.AddDate(0, 0, -channel.KeepDays), crewExpireBatch); err != nil || len(files) == 0 {
			return err
		}
		messages := []int64{}
		for _, file := range files {
			if err := letGo(tx, file.ID, models.CrewGoneExpired); err != nil {
				return err
			}
			messages = append(messages, file.MessageID)
		}
		gone = len(files)
		return touch(tx, &channel, slices.Compact(messages)...)
	})
	return gone, err
}

// letGo has the file of an attachment deleted. Its row stays with the message.
// Whoever removes a file does not want its name to stay either, and of a voice
// message only its length is left.
func letGo(tx *sqlx.Tx, id, why string) error {
	if err := trashFiles(tx, `id = ?`, id); err != nil {
		return err
	}
	_, err := tx.Exec(`UPDATE crew_images SET gone = ?, storage_key = '', wave = '', name = IF(name <> '' AND ? = 'removed', 'Datei', name) WHERE id = ? AND gone = ''`, why, why, id)
	return err
}

// RemoveFile takes one attachment out of its message. That may do whoever has
// uploaded it, also after leaving the channel, and whoever runs the channel. If
// nothing else is in the message, all of it goes. `empty`: the device says that
// an encrypted text is empty, nobody else can know.
func (r *CrewRepository) RemoveFile(id, userID string, empty bool) (CrewSent, error) {
	sent := CrewSent{}
	image, err := r.Image(id)
	if err != nil {
		return sent, err
	}
	messageID := image.MessageID.Int64
	err = r.inTx("remove file", func(tx *sqlx.Tx) error {
		channel, err := lockChannel(tx, image.ChannelID)
		if err != nil {
			return err
		}
		if err := tx.Select(&sent.Members, crewReadersQuery, channel.ID); err != nil {
			return err
		}
		if image.UploaderID != userID {
			reader, member := readerOf(sent.Members, userID)
			if !member || messageID < reader.VisibleFrom {
				return ErrCrewNotFound
			}
			if manages, _, err := managesTx(tx, channel, userID); err != nil || !manages {
				return errors.Join(ErrCrewForbidden, err)
			}
		}
		var state struct {
			Here  bool `db:"here"`
			Alone bool `db:"alone"`
		}
		if err := tx.Get(&state, `SELECT COALESCE(SUM(i.id = ?), 0) > 0 AS here, COUNT(*) = 1 AND MAX(m.body) = '' AND (MAX(m.sealed IS NOT NULL) = 0 OR ?) AS alone
			FROM crew_images i JOIN crew_messages m ON m.id = i.message_id WHERE i.message_id = ? AND i.gone = ''`, id, empty, messageID); err != nil {
			return err
		}
		if !state.Here {
			return ErrCrewNotFound
		}
		if state.Alone {
			err = wipe(tx, messageID)
		} else {
			err = letGo(tx, id, models.CrewGoneRemoved)
		}
		if err == nil {
			err = touch(tx, &channel, messageID)
		}
		sent.Channel, sent.Fresh = channel, true
		return err
	})
	if err != nil {
		return CrewSent{}, err
	}
	if sent.Message, err = r.message(messageID); err != nil {
		return CrewSent{}, fmt.Errorf("crew remove file: %w", err)
	}
	return sent, nil
}

// ---- Lists

// CrewFilePage is how many attachments a list loads at a time.
const CrewFilePage = 60

const crewStoredColumns = `SELECT i.id, i.channel_id, i.message_id, i.uploader_id, COALESCE(u.username, '') AS uploader_name,
	i.name, i.mime, i.width, i.height, i.size, i.created_at, i.length_ms, i.wave, i.sealed,
	COALESCE(m.author_id, '') AS author_id, COALESCE(m.client_id, '') AS client_id, IF(i.sealed, m.sealed, NULL) AS letter, `

func (r *CrewRepository) storedFiles(query string, args ...any) (files []models.CrewStoredFile, more bool, err error) {
	files = []models.CrewStoredFile{}
	if err := r.db.Select(&files, query, args...); err != nil {
		return nil, false, fmt.Errorf("crew stored files: %w", err)
	}
	total := 0
	for i := range files {
		if letter := files[i].Letter; letter != nil {
			total += len(letter.CT)
		}
		if i == CrewFilePage || i > 0 && total > models.CrewSealedRoom {
			return files[:i], true, nil
		}
	}
	return files, false, nil
}

// What ChannelFiles can list. Voice messages stand apart, otherwise nobody would
// find a document between them.
const (
	CrewListPictures   = `i.name = ''`
	CrewListFiles      = `i.name <> '' AND i.length_ms = 0`
	CrewListRecordings = `i.length_ms > 0`
)

// ChannelFiles lists one of these of a channel, as far as the account may read
// it. The newest or the largest first. Encrypted ones are always among them,
// the device sorts out what they are.
func (r *CrewRepository) ChannelFiles(access models.CrewAccess, what string, largest bool, skip int) ([]models.CrewStoredFile, bool, error) {
	order := `i.created_at DESC, i.id`
	if largest {
		order = `i.size DESC, i.id`
	}
	return r.storedFiles(crewStoredColumns+`TRUE AS readable FROM crew_images i LEFT JOIN users u ON u.id = i.uploader_id LEFT JOIN crew_messages m ON m.id = i.message_id
		WHERE i.channel_id = ? AND i.message_id >= ? AND i.gone = '' AND (i.sealed OR (`+what+`)) ORDER BY `+order+` LIMIT ? OFFSET ?`,
		access.Channel.ID, access.VisibleFrom, CrewFilePage+1, skip)
}

// OwnFiles lists what an account has uploaded, the largest first, also in
// channels it has left: they count for it.
func (r *CrewRepository) OwnFiles(userID string, skip int) ([]models.CrewStoredFile, bool, error) {
	return r.storedFiles(crewStoredColumns+`(me.user_id IS NOT NULL AND i.message_id >= me.visible_from) AS readable FROM crew_images i LEFT JOIN users u ON u.id = i.uploader_id LEFT JOIN crew_messages m ON m.id = i.message_id
		LEFT JOIN crew_members me ON me.channel_id = i.channel_id AND me.user_id = i.uploader_id
		WHERE i.uploader_id = ? AND i.message_id IS NOT NULL AND i.gone = '' ORDER BY i.size DESC, i.id LIMIT ? OFFSET ?`, userID, CrewFilePage+1, skip)
}

// ---- The storage itself

// CrewTrashed is a file to delete.
type CrewTrashed struct {
	Key   string `db:"storage_key"`
	Tries int    `db:"tries"`
}

func (r *CrewRepository) DueTrash(now time.Time, limit int) ([]CrewTrashed, error) {
	due := []CrewTrashed{}
	if err := r.db.Select(&due, `SELECT storage_key, tries FROM crew_trash WHERE next_try <= ? ORDER BY next_try, storage_key LIMIT ?`, now, limit); err != nil {
		return nil, fmt.Errorf("crew trash: %w", err)
	}
	return due, nil
}

// TrashDone is called when no version of the file is left.
func (r *CrewRepository) TrashDone(key string) error {
	if _, err := r.db.Exec(`DELETE FROM crew_trash WHERE storage_key = ?`, key); err != nil {
		return fmt.Errorf("crew trash done: %w", err)
	}
	return nil
}

func (r *CrewRepository) TrashLater(file CrewTrashed, now time.Time) error {
	if _, err := r.db.Exec(`UPDATE crew_trash SET tries = tries + 1, next_try = ? WHERE storage_key = ?`, now.Add(models.CrewRetryTrash(file.Tries)), file.Key); err != nil {
		return fmt.Errorf("crew trash later: %w", err)
	}
	return nil
}

// FilesUnder lists attachments whose files lie in a folder, in the order of their ids.
func (r *CrewRepository) FilesUnder(folder, after string, limit int) ([]models.CrewImage, error) {
	files := []models.CrewImage{}
	if err := r.db.Select(&files, `SELECT `+crewImageColumns+` FROM crew_images WHERE gone = '' AND storage_key LIKE ? AND id > ? ORDER BY id LIMIT ?`, folder+"%", after, limit); err != nil {
		return nil, fmt.Errorf("crew files under: %w", err)
	}
	return files, nil
}

// MoveFile points an attachment to its copy. The file before goes a little
// later, somebody may be loading it. False if it was deleted or moved meanwhile.
func (r *CrewRepository) MoveFile(file models.CrewImage, key string) (moved bool, err error) {
	err = r.inTx("move file", func(tx *sqlx.Tx) error {
		if _, err := lockChannel(tx, file.ChannelID); err != nil {
			if errors.Is(err, ErrCrewNotFound) {
				return nil
			}
			return err
		}
		result, err := tx.Exec(`UPDATE crew_images SET storage_key = ? WHERE id = ? AND storage_key = ? AND gone = ''`, key, file.ID, file.StorageKey)
		if err != nil {
			return err
		}
		if n, err := result.RowsAffected(); err != nil || n == 0 {
			return err
		}
		moved = true
		if _, err := tx.Exec(`DELETE FROM crew_trash WHERE storage_key = ?`, key); err != nil {
			return err
		}
		_, err = tx.Exec(crewTrash+`VALUES (?, ?)`+crewTrashAgain, file.StorageKey, time.Now().Add(crewUploadGrace))
		return err
	})
	return moved, err
}

// CrewStorage is what the superadmin sees of it.
type CrewStorage struct {
	models.CrewAmount
	// Moving still lies in the storage of before
	Moving int64 `json:"moving"`
	// Stuck could not be deleted so far, it is tried again
	Stuck int64 `json:"stuck"`
}

func (r *CrewRepository) Storage(before string) (CrewStorage, error) {
	state := CrewStorage{}
	err := r.db.Get(&state.CrewAmount, `SELECT `+crewAmount+` FROM crew_images WHERE gone = ''`)
	if err == nil && before != "" {
		err = r.db.Get(&state.Moving, `SELECT COUNT(*) FROM crew_images WHERE gone = '' AND storage_key LIKE ?`, before+"%")
	}
	if err == nil {
		err = r.db.Get(&state.Stuck, `SELECT COUNT(*) FROM crew_trash WHERE tries > 0`)
	}
	if err != nil {
		return state, fmt.Errorf("crew storage: %w", err)
	}
	return state, nil
}
