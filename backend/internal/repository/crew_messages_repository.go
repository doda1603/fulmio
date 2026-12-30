package repository

import (
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/go-sql-driver/mysql"
	"github.com/jmoiron/sqlx"

	"fulmio/backend/internal/models"
)

const crewMessageColumns = `m.id, m.channel_id, m.author_id, COALESCE(m.author_label, u.username, '') AS author_name, m.author_kind,
	m.author_avatar, m.sources, m.spoken, m.notes, m.client_id, m.body, m.reply_to, m.rev, m.created_at, m.edited_at, m.deleted_at, m.sealed`

const crewMessageFrom = ` FROM crew_messages m LEFT JOIN users u ON u.id = m.author_id `

// CrewPage is a stretch of a channel, oldest message first.
type CrewPage struct {
	Messages   []models.CrewMessage `json:"messages"`
	Rev        int64                `json:"rev"`
	MoreBefore bool                 `json:"more_before"`
	MoreAfter  bool                 `json:"more_after"`
}

// older reads up to CrewPageSize messages below before, newest first.
func (r *CrewRepository) older(access models.CrewAccess, before int64) (messages []models.CrewMessage, more bool, err error) {
	where, args := `WHERE m.channel_id = ? AND m.id >= ? AND m.deleted_at IS NULL`, []any{access.Channel.ID, access.VisibleFrom}
	if before > 0 {
		where, args = where+` AND m.id < ?`, append(args, before)
	}
	return r.stretch(access.Channel, where+` ORDER BY m.id DESC`, args)
}

// stretch reads up to a page of messages, fewer if they are very large.
func (r *CrewRepository) stretch(channel models.CrewChannel, tail string, args []any) (messages []models.CrewMessage, more bool, err error) {
	fits, err := r.room(channel, models.CrewPageSize, tail, args...)
	if err != nil {
		return nil, false, err
	}
	err = r.db.Select(&messages, `SELECT `+crewMessageColumns+crewMessageFrom+tail+` LIMIT ?`, append(args, fits+1)...)
	if len(messages) > fits {
		messages, more = messages[:fits], true
	}
	return messages, more, err
}

func (r *CrewRepository) newer(access models.CrewAccess, after int64) (messages []models.CrewMessage, more bool, err error) {
	return r.stretch(access.Channel, `WHERE m.channel_id = ? AND m.id >= ? AND m.id > ? AND m.deleted_at IS NULL ORDER BY m.id`, []any{access.Channel.ID, access.VisibleFrom, after})
}

// Page reads the newest messages, or those before, after or around a message.
// Rev comes from the access check before: whatever changes meanwhile is asked
// for again instead of being missed.
func (r *CrewRepository) Page(access models.CrewAccess, before, after, around int64) (CrewPage, error) {
	page := CrewPage{Rev: access.Channel.Rev}
	fail := func(err error) (CrewPage, error) { return CrewPage{}, fmt.Errorf("crew page: %w", err) }
	var err error
	switch {
	case after > 0:
		page.Messages, page.MoreAfter, err = r.newer(access, after)
		page.MoreBefore = true
	case around > 0:
		var later []models.CrewMessage
		if page.Messages, page.MoreBefore, err = r.older(access, around+1); err != nil {
			return fail(err)
		}
		slices.Reverse(page.Messages)
		later, page.MoreAfter, err = r.newer(access, around)
		page.Messages = append(page.Messages, later...)
	default:
		page.Messages, page.MoreBefore, err = r.older(access, before)
		page.MoreAfter = before > 0
		slices.Reverse(page.Messages)
	}
	if err != nil {
		return fail(err)
	}
	if err := r.fillIn(page.Messages, access.VisibleFrom); err != nil {
		return fail(err)
	}
	if page.Messages == nil {
		page.Messages = []models.CrewMessage{}
	}
	return page, nil
}

// CrewChanges is everything that happened since a number. Reset means there is
// too much of it, the device starts over with the newest page.
type CrewChanges struct {
	Messages []models.CrewMessage `json:"messages"`
	Rev      int64                `json:"rev"`
	Reset    bool                 `json:"reset"`
}

func (r *CrewRepository) Changes(access models.CrewAccess, since int64) (CrewChanges, error) {
	changes := CrewChanges{Messages: []models.CrewMessage{}, Rev: access.Channel.Rev}
	if since >= access.Channel.Rev {
		return changes, nil
	}
	const tail = `WHERE m.channel_id = ? AND m.rev > ? AND m.id >= ? ORDER BY m.rev`
	fits, err := r.room(access.Channel, models.CrewMaxChanges, tail, access.Channel.ID, since, access.VisibleFrom)
	if err == nil {
		err = r.db.Select(&changes.Messages, `SELECT `+crewMessageColumns+crewMessageFrom+tail+` LIMIT ?`, access.Channel.ID, since, access.VisibleFrom, fits+1)
	}
	if err == nil && len(changes.Messages) > fits {
		changes.Messages, changes.Reset = []models.CrewMessage{}, true
	}
	if err == nil {
		err = r.fillIn(changes.Messages, access.VisibleFrom)
	}
	if err != nil {
		return CrewChanges{}, fmt.Errorf("crew changes: %w", err)
	}
	return changes, nil
}

// fillIn adds reactions, images and the shortened message an answer refers to.
func (r *CrewRepository) fillIn(messages []models.CrewMessage, visibleFrom int64) error {
	ids, replies, calls := []int64{}, []int64{}, []int64{}
	at := map[int64]int{}
	for i := range messages {
		m := &messages[i]
		m.Reactions, m.Images = []models.CrewReaction{}, []models.CrewImage{}
		if m.DeletedAt.Valid {
			m.Deleted, m.Body, m.Sealed, m.Sources, m.Notes = true, "", nil, nil, nil
			continue
		}
		at[m.ID] = i
		if m.AuthorKind != models.CrewAuthorSystem {
			ids = append(ids, m.ID)
		} else if models.IsCrewCall(m.Body) {
			calls = append(calls, m.ID)
		}
		if m.ReplyTo.Valid {
			m.ReplyGone = true
			if m.ReplyTo.Int64 >= visibleFrom {
				replies = append(replies, m.ReplyTo.Int64)
			}
		}
	}
	ended, err := r.callsOf(calls)
	if err != nil {
		return err
	}
	for id, call := range ended {
		messages[at[id]].Call = call
	}
	if len(ids) == 0 {
		return nil
	}

	var reactions []models.CrewReaction
	if err := r.selectIn(&reactions, `SELECT message_id, reaction, user_id FROM crew_reactions WHERE message_id IN (?) ORDER BY created_at, user_id`, ids); err != nil {
		return err
	}
	for _, reaction := range reactions {
		m := &messages[at[reaction.MessageID]]
		m.Reactions = append(m.Reactions, reaction)
	}
	var images []models.CrewImage
	if err := r.selectIn(&images, `SELECT id, message_id, mime, width, height, size, name, gone, length_ms, wave, sealed FROM crew_images WHERE message_id IN (?) ORDER BY created_at, id`, ids); err != nil {
		return err
	}
	for _, id := range ids {
		m := &messages[at[id]]
		if m.Sealed != nil {
			// The devices look themselves, here is nothing to find
			m.Body = models.CrewSealedBody
			continue
		}
		m.Veiled = models.CrewOffends(m.Body)
	}
	for _, image := range images {
		m := &messages[at[image.MessageID.Int64]]
		if image.IsFile() {
			m.Veiled = m.Veiled || !image.Sealed && models.CrewOffends(image.Name)
			m.Files = append(m.Files, models.CrewFile{ID: image.ID, Name: image.Name, Mime: image.Mime, Size: image.Size, Gone: image.Gone, Sealed: image.Sealed, CrewRecording: image.CrewRecording})
			continue
		}
		m.Images = append(m.Images, image)
	}
	if len(replies) == 0 {
		return nil
	}
	var quoted []models.CrewReply
	if err := r.selectIn(&quoted, crewReplyQuery+`m.id IN (?)`, replies); err != nil {
		return err
	}
	byID := map[int64]models.CrewReply{}
	for _, reply := range quoted {
		if reply.Sealed != nil {
			reply.Body = models.CrewSealedBody
		} else {
			reply.Veiled = models.CrewOffends(reply.Body)
			reply.Body = models.CrewPreview(reply.Body, 160)
		}
		byID[reply.ID] = reply
	}
	for i := range messages {
		if reply, ok := byID[messages[i].ReplyTo.Int64]; ok && messages[i].ReplyTo.Valid && messages[i].ReplyTo.Int64 >= visibleFrom {
			messages[i].Reply, messages[i].ReplyGone = &reply, false
		}
	}
	return nil
}

const crewReplyQuery = `SELECT m.id, m.client_id, m.sealed, m.author_id, m.author_kind, COALESCE(m.author_label, u.username, '') AS author_name, m.body,
	EXISTS (SELECT 1 FROM crew_images i WHERE i.message_id = m.id AND i.name = '') AS has_images,
	EXISTS (SELECT 1 FROM crew_images i WHERE i.message_id = m.id AND i.name <> '') AS has_files,
	EXISTS (SELECT 1 FROM crew_images i WHERE i.message_id = m.id AND i.length_ms > 0) AS has_voice` + crewMessageFrom + `WHERE m.deleted_at IS NULL AND `

// LastLines adds the last message somebody may read to each chat of the digest.
func (r *CrewRepository) LastLines(userID string, chats []models.CrewDigestChat) error {
	for i := range chats {
		var last models.CrewReply
		err := r.db.Get(&last, crewReplyQuery+`m.channel_id = ? AND `+crewSaid+`
			AND m.id >= (SELECT visible_from FROM crew_members WHERE channel_id = ? AND user_id = ?)
			AND m.author_id NOT IN (SELECT blocked_id FROM crew_blocks WHERE user_id = ?) ORDER BY m.id DESC LIMIT 1`, chats[i].ID, chats[i].ID, userID, userID)
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			return fmt.Errorf("crew last lines: %w", err)
		}
		if err := r.callsInto(&last); err != nil {
			return fmt.Errorf("crew last lines: %w", err)
		}
		if last.Sealed != nil {
			last.Body = models.CrewSealedBody
		} else if models.CrewOffends(last.Body) {
			filter, err := r.FilterOf(userID)
			if err != nil {
				return err
			}
			last.Veiled = filter.Texts
		}
		last.Body = models.CrewPreview(last.Body, 160)
		chats[i].Last = &last
	}
	return nil
}

// Lines finds the last message somebody may read in each of their conversations
// between two people, the latest first. All at once: one question per
// conversation would take seconds with a database that is far away.
func (r *CrewRepository) Lines(userID string) ([]models.CrewLine, error) {
	lines := []models.CrewLine{}
	found := []struct {
		ChannelID string `db:"channel_id"`
		Rev       int64  `db:"rev"`
		ID        int64  `db:"id"`
		Size      int    `db:"size"`
	}{}
	err := r.db.Select(&found, `SELECT t.channel_id, t.rev, m.id, COALESCE(LENGTH(m.sealed), 0) AS size FROM (
			SELECT c.id AS channel_id, c.rev, (SELECT m.id FROM crew_messages m
				WHERE m.channel_id = c.id AND m.id >= me.visible_from AND m.deleted_at IS NULL AND `+crewSaid+`
				ORDER BY m.id DESC LIMIT 1) AS last_id
			FROM crew_members me JOIN crew_channels c ON c.id = me.channel_id
			WHERE me.user_id = ? AND c.kind = 'direct' AND me.closed_at_id < c.last_message_id
			ORDER BY c.last_message_at DESC LIMIT ?
		) t JOIN crew_messages m ON m.id = t.last_id ORDER BY m.id DESC`, userID, models.CrewMaxLines)
	if err != nil {
		return nil, fmt.Errorf("crew lines: %w", err)
	}
	ids, room := []int64{}, models.CrewSealedRoom
	for _, line := range found {
		// Whoever makes theirs very large only loses the preview of it
		if room -= line.Size; room < 0 {
			break
		}
		ids = append(ids, line.ID)
	}
	if len(ids) == 0 {
		return lines, nil
	}
	var said []models.CrewReply
	if err := r.selectIn(&said, crewReplyQuery+`m.id IN (?)`, ids); err != nil {
		return nil, fmt.Errorf("crew lines: %w", err)
	}
	byID, those := map[int64]models.CrewReply{}, make([]*models.CrewReply, len(said))
	for i := range said {
		those[i] = &said[i]
	}
	if err := r.callsInto(those...); err != nil {
		return nil, fmt.Errorf("crew lines: %w", err)
	}
	for _, last := range said {
		byID[last.ID] = last
	}
	for _, line := range found[:len(ids)] {
		// Deleted in this very moment, the live connection tells about it
		last, ok := byID[line.ID]
		if !ok {
			continue
		}
		if last.Sealed != nil {
			last.Body = models.CrewSealedBody
		} else {
			last.Veiled = models.CrewOffends(last.Body)
			last.Body = models.CrewPreview(last.Body, 160)
		}
		lines = append(lines, models.CrewLine{ChannelID: line.ChannelID, Rev: line.Rev, Last: last})
	}
	return lines, nil
}

func (r *CrewRepository) selectIn(into any, query string, values any) error {
	expanded, args, err := sqlx.In(query, values)
	if err != nil {
		return err
	}
	return r.db.Select(into, expanded, args...)
}

// message loads one message with its quote, whoever asks. Not every member may
// read both: the handler decides that per member (see crewAnnounce).
func (r *CrewRepository) message(id int64) (models.CrewMessage, error) {
	messages := []models.CrewMessage{}
	if err := r.db.Select(&messages, `SELECT `+crewMessageColumns+crewMessageFrom+`WHERE m.id = ?`, id); err != nil {
		return models.CrewMessage{}, err
	}
	if len(messages) == 0 {
		return models.CrewMessage{}, ErrCrewNotFound
	}
	return messages[0], r.fillIn(messages, 0)
}

// CrewDraft is a message on its way in.
type CrewDraft struct {
	ChannelID string
	AuthorID  string
	ClientID  string
	Body      string
	ReplyTo   int64
	ImageIDs  []string
	FileIDs   []string
	Spoken    bool
	// Sealed takes the place of the body between two people who have keys
	Sealed *models.CrewEnvelope
	// Asked: the words of a stranger that become the first message
	Asked bool
}

// CrewSent is a stored change and who has to hear of it.
type CrewSent struct {
	// Deaf have blocked the author: they get the message, but nothing about it rings
	Deaf map[string]bool
	// Quiet: part of a conversation with an agent, no push message for each sentence
	Quiet     bool
	Message   models.CrewMessage
	Channel   models.CrewChannel
	Members   []CrewReader
	Mentioned []string
	// Fresh is false if the same draft had arrived before.
	Fresh bool
}

// CrewReader is a member with what decides about a live or push message.
type CrewReader struct {
	UserID      string `db:"user_id"`
	Username    string `db:"username"`
	Notify      string `db:"notify"`
	VisibleFrom int64  `db:"visible_from"`
}

const crewReadersQuery = `SELECT m.user_id, u.username, m.notify, m.visible_from
	FROM crew_members m JOIN users u ON u.id = m.user_id WHERE m.channel_id = ?`

// Readers lists the members with what decides about push messages.
func (r *CrewRepository) Readers(channelID string) ([]CrewReader, error) {
	readers := []CrewReader{}
	if err := r.db.Select(&readers, crewReadersQuery, channelID); err != nil {
		return nil, fmt.Errorf("crew readers: %w", err)
	}
	return readers, nil
}

func readerOf(readers []CrewReader, userID string) (CrewReader, bool) {
	for _, reader := range readers {
		if reader.UserID == userID {
			return reader, true
		}
	}
	return CrewReader{}, false
}

func mentionedReaders(body string, readers []CrewReader, author string, deaf map[string]bool) []string {
	members := make([]models.CrewMember, 0, len(readers))
	for _, reader := range readers {
		if reader.UserID != author && !deaf[reader.UserID] {
			members = append(members, models.CrewMember{UserID: reader.UserID, Username: reader.Username})
		}
	}
	return models.CrewMentioned(body, members)
}

func saveMentions(tx *sqlx.Tx, channelID string, messageID int64, userIDs []string) error {
	if len(userIDs) == 0 {
		return nil
	}
	args := make([]any, 0, len(userIDs)*3)
	for _, id := range userIDs {
		args = append(args, id, channelID, messageID)
	}
	_, err := tx.Exec(`INSERT IGNORE INTO crew_mentions (user_id, channel_id, message_id) VALUES `+
		strings.TrimSuffix(strings.Repeat("(?, ?, ?),", len(userIDs)), ","), args...)
	return err
}

// Send stores a message. The device names it (ClientID): if the answer got
// lost and it sends again, it gets the message that is already there.
func (r *CrewRepository) Send(draft CrewDraft) (CrewSent, error) {
	sent := CrewSent{Fresh: true}
	var id int64
	err := r.inTx("send", func(tx *sqlx.Tx) error {
		channel, err := lockChannel(tx, draft.ChannelID)
		if err != nil {
			return err
		}
		if err := tx.Select(&sent.Members, crewReadersQuery, draft.ChannelID); err != nil {
			return err
		}
		author, member := readerOf(sent.Members, draft.AuthorID)
		if !member {
			return ErrCrewNotFound
		}
		if channel.Kind == models.CrewKindDirect {
			if blocked, err := pairBlocked(tx, channel.ID); err != nil || blocked {
				return errors.Join(ErrCrewBlocked, err)
			}
		}
		if err := sealing(tx, &channel, draft.AuthorID, draft.Sealed, draft.Asked); err != nil {
			return err
		}
		if err := refuses(tx, channel.ServerID, draft.Body); err != nil {
			return err
		}
		if sent.Deaf, err = blockersOf(tx, draft.AuthorID); err != nil {
			return err
		}
		var replyTo sql.NullInt64
		if draft.ReplyTo > 0 && draft.ReplyTo >= author.VisibleFrom {
			// An answer to a message that is gone meanwhile still goes out, without the quote
			err := tx.Get(&replyTo, `SELECT id FROM crew_messages WHERE id = ? AND channel_id = ? AND deleted_at IS NULL AND author_kind <> 'system'`, draft.ReplyTo, draft.ChannelID)
			if err != nil && !errors.Is(err, sql.ErrNoRows) {
				return err
			}
		}
		channel.Rev++
		now := time.Now()
		result, err := tx.Exec(`INSERT INTO crew_messages (channel_id, author_id, author_kind, client_id, body, reply_to, rev, created_at, spoken, sealed)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, draft.ChannelID, draft.AuthorID, models.CrewAuthorUser, draft.ClientID, draft.Body, replyTo, channel.Rev, now, draft.Spoken, draft.Sealed.JSON())
		if err != nil {
			return err
		}
		if id, err = result.LastInsertId(); err != nil {
			return err
		}
		for _, attached := range []struct {
			ids  []string
			file bool
		}{{draft.ImageIDs, false}, {draft.FileIDs, true}} {
			if err := attach(tx, draft, id, attached.ids, attached.file); err != nil {
				return err
			}
		}
		if err := sealedAlike(tx, id, draft.Sealed != nil); err != nil {
			return err
		}
		if len(draft.FileIDs) > 0 {
			names := []string{}
			if err := tx.Select(&names, `SELECT name FROM crew_images WHERE message_id = ? AND name <> ''`, id); err != nil {
				return err
			}
			if err := refuses(tx, channel.ServerID, names...); err != nil {
				return err
			}
		}
		sent.Mentioned = mentionedReaders(draft.Body, sent.Members, draft.AuthorID, sent.Deaf)
		if err := saveMentions(tx, draft.ChannelID, id, sent.Mentioned); err != nil {
			return err
		}
		channel.LastMessageID = id
		sent.Channel = channel
		_, err = tx.Exec(`UPDATE crew_channels SET rev = ?, last_message_id = ?, last_message_at = ? WHERE id = ?`, channel.Rev, id, now, draft.ChannelID)
		return err
	})
	var duplicate *mysql.MySQLError
	if errors.As(err, &duplicate) && duplicate.Number == 1062 {
		sent.Fresh, sent.Mentioned = false, nil
		if err := r.db.Get(&id, `SELECT id FROM crew_messages WHERE author_id = ? AND client_id = ? AND channel_id = ?`, draft.AuthorID, draft.ClientID, draft.ChannelID); err != nil {
			return CrewSent{}, fmt.Errorf("crew send again: %w", err)
		}
	} else if err != nil {
		return CrewSent{}, err
	}
	if sent.Message, err = r.message(id); err != nil {
		return CrewSent{}, fmt.Errorf("crew sent message: %w", err)
	}
	return sent, nil
}

// attach gives uploads to their message. Only the own ones, of this channel, and each once.
func attach(tx *sqlx.Tx, draft CrewDraft, messageID int64, ids []string, file bool) error {
	if len(ids) == 0 {
		return nil
	}
	query, args, err := sqlx.In(`UPDATE crew_images SET message_id = ? WHERE id IN (?) AND uploader_id = ? AND channel_id = ? AND message_id IS NULL AND (name <> '') = ?`,
		messageID, ids, draft.AuthorID, draft.ChannelID, file)
	if err != nil {
		return err
	}
	result, err := tx.Exec(query, args...)
	if err != nil {
		return err
	}
	if n, err := result.RowsAffected(); err != nil || int(n) != len(ids) {
		return errors.Join(ErrCrewBadImage, err)
	}
	return nil
}

// touch gives changed messages the next numbers of their channel.
func touch(tx *sqlx.Tx, channel *models.CrewChannel, messageIDs ...int64) error {
	for _, id := range messageIDs {
		channel.Rev++
		if _, err := tx.Exec(`UPDATE crew_messages SET rev = ? WHERE id = ?`, channel.Rev, id); err != nil {
			return err
		}
	}
	_, err := tx.Exec(`UPDATE crew_channels SET rev = ? WHERE id = ?`, channel.Rev, channel.ID)
	return err
}

// change edits one message under the lock of its channel and gives it the next number.
func (r *CrewRepository) change(what string, messageID int64, userID string,
	apply func(tx *sqlx.Tx, sent *CrewSent, message models.CrewMessage) (changed bool, err error)) (CrewSent, error) {
	sent := CrewSent{}
	var channelID string
	err := r.db.Get(&channelID, `SELECT channel_id FROM crew_messages WHERE id = ?`, messageID)
	if errors.Is(err, sql.ErrNoRows) {
		return sent, ErrCrewNotFound
	}
	if err != nil {
		return sent, fmt.Errorf("crew %s: %w", what, err)
	}
	err = r.inTx(what, func(tx *sqlx.Tx) error {
		channel, err := lockChannel(tx, channelID)
		if err != nil {
			return err
		}
		if err := tx.Select(&sent.Members, crewReadersQuery, channelID); err != nil {
			return err
		}
		reader, member := readerOf(sent.Members, userID)
		if !member || messageID < reader.VisibleFrom {
			return ErrCrewNotFound
		}
		var message models.CrewMessage
		if err := tx.Get(&message, `SELECT `+crewMessageColumns+crewMessageFrom+`WHERE m.id = ?`, messageID); err != nil {
			return err
		}
		if message.DeletedAt.Valid || message.AuthorKind == models.CrewAuthorSystem {
			return ErrCrewNotFound
		}
		// Not a way around a block: what was written stays as it is, only deleting still works
		if channel.Kind == models.CrewKindDirect && what != "delete" {
			if blocked, err := pairBlocked(tx, channel.ID); err != nil || blocked {
				return errors.Join(ErrCrewBlocked, err)
			}
		}
		if sent.Deaf, err = blockersOf(tx, userID); err != nil {
			return err
		}
		sent.Channel = channel
		changed, err := apply(tx, &sent, message)
		if err != nil || !changed {
			return err
		}
		sent.Fresh = true
		return touch(tx, &sent.Channel, messageID)
	})
	if err != nil {
		return CrewSent{}, err
	}
	if sent.Message, err = r.message(messageID); err != nil {
		return CrewSent{}, fmt.Errorf("crew %s: %w", what, err)
	}
	return sent, nil
}

// Edit replaces the text, with `sealed` instead of the body where texts are encrypted.
func (r *CrewRepository) Edit(messageID int64, userID, body string, sealed *models.CrewEnvelope) (CrewSent, error) {
	return r.change("edit", messageID, userID, func(tx *sqlx.Tx, sent *CrewSent, message models.CrewMessage) (bool, error) {
		if message.AuthorID != userID {
			return false, ErrCrewForbidden
		}
		// What was readable stays as it is: its attachments and reactions are readable
		// too, and the devices take the first encrypted message for the beginning
		if sealed != nil && message.Sealed == nil {
			return false, ErrCrewPlain
		}
		if err := sealing(tx, &sent.Channel, userID, sealed, false); err != nil {
			return false, err
		}
		if sealed == nil && message.Body == body {
			return false, nil
		}
		if err := refuses(tx, sent.Channel.ServerID, body); err != nil {
			return false, err
		}
		if _, err := tx.Exec(`UPDATE crew_messages SET body = ?, sealed = ?, edited_at = ? WHERE id = ?`, body, sealed.JSON(), time.Now(), messageID); err != nil {
			return false, err
		}
		if _, err := tx.Exec(`DELETE FROM crew_mentions WHERE message_id = ?`, messageID); err != nil {
			return false, err
		}
		return true, saveMentions(tx, message.ChannelID, messageID, mentionedReaders(body, sent.Members, userID, sent.Deaf))
	})
}

// Delete empties a message for good. The row stays, so that devices that were
// offline learn that it is gone. Whoever runs the channel may delete all of them.
func (r *CrewRepository) Delete(messageID int64, userID string) (CrewSent, error) {
	return r.change("delete", messageID, userID, func(tx *sqlx.Tx, sent *CrewSent, message models.CrewMessage) (bool, error) {
		if message.AuthorID != userID {
			if manages, _, err := managesTx(tx, sent.Channel, userID); err != nil || !manages {
				return false, errors.Join(ErrCrewForbidden, err)
			}
		}
		return true, wipe(tx, messageID)
	})
}

func wipe(tx *sqlx.Tx, messageID int64) error {
	if err := dropFiles(tx, `message_id = ?`, messageID); err != nil {
		return err
	}
	for _, query := range []string{
		`DELETE FROM crew_reactions WHERE message_id = ?`,
		`DELETE FROM crew_mentions WHERE message_id = ?`,
	} {
		if _, err := tx.Exec(query, messageID); err != nil {
			return err
		}
	}
	_, err := tx.Exec(`UPDATE crew_messages SET body = '', sealed = NULL, deleted_at = ? WHERE id = ?`, time.Now(), messageID)
	return err
}

func (r *CrewRepository) React(messageID int64, userID, reaction string, on bool) (CrewSent, error) {
	return r.change("react", messageID, userID, func(tx *sqlx.Tx, _ *CrewSent, message models.CrewMessage) (bool, error) {
		// As open or closed as the message itself
		if models.ValidCrewMark(reaction) != (message.Sealed != nil) {
			return false, ErrCrewPlain
		}
		var before int
		if err := tx.Get(&before, `SELECT COUNT(*) FROM crew_reactions WHERE message_id = ? AND user_id = ?`, messageID, userID); err != nil {
			return false, err
		}
		if on && before >= models.CrewMaxReactions {
			return false, nil
		}
		query, args := `DELETE FROM crew_reactions WHERE message_id = ? AND user_id = ? AND reaction = ?`, []any{messageID, userID, reaction}
		if on {
			query, args = `INSERT IGNORE INTO crew_reactions (message_id, user_id, reaction, created_at) VALUES (?, ?, ?, ?)`, append(args, time.Now())
		}
		result, err := tx.Exec(query, args...)
		if err != nil {
			return false, err
		}
		n, err := result.RowsAffected()
		return n > 0, err
	})
}

// CrewHit is a message found by the search.
type CrewHit struct {
	ID         int64     `json:"id" db:"id"`
	ChannelID  string    `json:"channel_id" db:"channel_id"`
	AuthorName string    `json:"author_name" db:"author_name"`
	Body       string    `json:"body" db:"body"`
	File       string    `json:"file,omitempty" db:"file"` // name of an attachment that was found
	CreatedAt  time.Time `json:"created_at" db:"created_at"`
	Veiled     bool      `json:"veiled,omitempty" db:"-"`
}

var crewLikeEscape = strings.NewReplacer(`!`, `!!`, `%`, `!%`, `_`, `!_`)

// What of the messages m an account may find that is a member as me.
const crewFindable = ` AND m.id >= me.visible_from AND m.deleted_at IS NULL AND m.author_kind <> 'system'
	AND m.author_id NOT IN (SELECT b.blocked_id FROM crew_blocks b WHERE b.user_id = me.user_id)`

// Search looks through the channels the account is a member of, newest first.
// It walks back from the newest message until it has enough. Left to itself the
// database goes through channel after channel and sorts everything at the end,
// which took 520 instead of 36 ms with 130,000 messages. Voice messages all have
// the same name, that is nothing to find.
func (r *CrewRepository) Search(userID, text, channelID string) ([]CrewHit, error) {
	const most = 40
	hits := []CrewHit{}
	like := "%" + crewLikeEscape.Replace(text) + "%"
	index, where, args := `PRIMARY`, ``, []any{userID, like}
	if channelID != "" {
		index, where, args = `idx_crew_message_channel`, ` AND m.channel_id = ?`, append(args, channelID)
	}
	query := `SELECT m.id, m.channel_id, COALESCE(m.author_label, u.username, '') AS author_name, m.body, m.created_at,
			COALESCE((SELECT i.name FROM crew_images i WHERE i.message_id = m.id AND i.name <> '' AND i.length_ms = 0 AND NOT i.sealed AND i.name LIKE ? ESCAPE '!' ORDER BY i.created_at LIMIT 1), '') AS file
		FROM (
			(SELECT m.id FROM crew_messages m FORCE INDEX (` + index + `) STRAIGHT_JOIN crew_members me ON me.channel_id = m.channel_id
				WHERE me.user_id = ? AND m.body LIKE ? ESCAPE '!'` + where + crewFindable + ` ORDER BY m.id DESC LIMIT ?)
			UNION
			(SELECT m.id FROM crew_images i JOIN crew_messages m ON m.id = i.message_id JOIN crew_members me ON me.channel_id = m.channel_id
				WHERE me.user_id = ? AND i.length_ms = 0 AND NOT i.sealed AND i.name LIKE ? ESCAPE '!'` + where + crewFindable + ` ORDER BY m.id DESC LIMIT ?)
		) found JOIN crew_messages m ON m.id = found.id LEFT JOIN users u ON u.id = m.author_id ORDER BY m.id DESC LIMIT ?`
	args = append(args, most)
	if err := r.db.Select(&hits, query, slices.Concat([]any{like}, args, args, []any{most})...); err != nil {
		return nil, fmt.Errorf("crew search: %w", err)
	}
	for i := range hits {
		hits[i].Veiled = models.CrewOffends(hits[i].Body) || models.CrewOffends(hits[i].File)
	}
	return hits, nil
}

// Unread answers whether a member has not read up to a message yet, for push messages.
func (r *CrewRepository) Unread(channelID string, messageID int64) (map[string]bool, error) {
	ids := []string{}
	if err := r.db.Select(&ids, `SELECT user_id FROM crew_members WHERE channel_id = ? AND last_read_id < ?`, channelID, messageID); err != nil {
		return nil, fmt.Errorf("crew unread: %w", err)
	}
	unread := map[string]bool{}
	for _, id := range ids {
		unread[id] = true
	}
	return unread, nil
}
