package models

import (
	"bytes"
	"database/sql"
	"path/filepath"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

// Crew: channels for people, later also for AI agents. The module stands on
// its own, it reads nothing of the other modules.

const (
	CrewKindText  = "text"
	CrewKindVoice = "voice" // people talk here, next to its messages
	// Between two people. Nobody owns it, so nobody can invite, rename or open
	// it: every right of that kind hangs on the owner.
	CrewKindDirect = "direct"

	CrewAuthorUser   = "user"
	CrewAuthorSystem = "system"

	CrewMaxName     = 60
	CrewMaxTopic    = 300
	CrewMaxBody     = 4000
	CrewMaxImages   = 6
	CrewMaxFiles    = 6
	CrewMaxFileSize = 25 << 20
	CrewMaxFileName = 120
	// What one account may have lying around in attachments
	CrewMaxStorage = 1 << 30
	CrewMaxMembers = 200
	// From so many people on a server on, newcomers only hear of mentions until they choose otherwise
	CrewLargeServer = 25
	CrewPageSize    = 50
	CrewMaxChanges  = 200
	// CrewMaxLines is for how many conversations the list shows what was said last
	CrewMaxLines    = 300
	CrewInviteHours = 7 * 24
)

// What a system message says. The page turns it into a sentence.
const (
	CrewSystemJoined  = "joined"
	CrewSystemLeft    = "left"
	CrewSystemRemoved = "removed"
	CrewSystemPublic  = "public" // open for the whole server
	CrewSystemPrivate = "private"
	CrewSystemHistory = "history" // the owner released the earlier messages
	// Followed by the name of the agent
	CrewSystemAgentIn  = "agent_in:"
	CrewSystemAgentOut = "agent_out:"
)

// Notify levels of a membership.
const (
	CrewNotifyAll      = "all"
	CrewNotifyMentions = "mentions"
	CrewNotifyNone     = "none"
)

func ValidCrewNotify(level string) bool {
	return level == CrewNotifyAll || level == CrewNotifyMentions || level == CrewNotifyNone
}

// crewReactions are the keys of the reactions on offer. Keys instead of the
// emojis themselves: under the collation of the database many emojis are equal.
var crewReactions = map[string]bool{
	"thumb": true, "heart": true, "laugh": true, "party": true, "wow": true, "sad": true,
	"eyes": true, "check": true, "cross": true, "fire": true, "thanks": true, "think": true,
}

func ValidCrewReaction(key string) bool { return crewReactions[key] }

// CrewChannel is a row of crew_channels.
type CrewChannel struct {
	ID string `db:"id"`
	// ServerID is empty for a direct channel
	ServerID string `db:"server_id"`
	Kind     string `db:"kind"`
	Name     string `db:"name"`
	Topic    string `db:"topic"`
	// IsPublic: open, everybody in the server is in it
	IsPublic bool `db:"is_public"`
	// PublicFrom is the first message newcomers may read. It rises when a
	// private channel is opened, so its earlier messages stay with the members.
	PublicFrom int64 `db:"public_from"`
	// OwnerID has made the channel and pays for what its agents do by themselves
	OwnerID       string    `db:"owner_id"`
	Rev           int64     `db:"rev"`
	LastMessageID int64     `db:"last_message_id"`
	LastMessageAt NullTime  `db:"last_message_at"`
	CreatedAt     time.Time `db:"created_at"`
	// MemoryOn: agents may keep something here and use it
	MemoryOn bool `db:"memory_on"`
	// KeepDays: pictures and files go after that many days, 0 keeps them. None
	// of them goes before KeepFrom, whatever its age.
	KeepDays int      `db:"keep_days"`
	KeepFrom NullTime `db:"keep_from"`
	// Sealed: between these two people only encrypted texts any more
	Sealed bool `db:"sealed"`
}

// CrewAccess is what one account may do in one channel.
type CrewAccess struct {
	Channel CrewChannel
	// Member is false where the server itself opens the channel, see Whole
	Member bool
	// Manages: see CrewManages
	Manages     bool
	VisibleFrom int64
}

// KnowsPast: whoever has been there from the start. When a private channel is
// opened, moderators and the owner of the server come in and manage it at once.
// What was said before stays closed to them, and not theirs to release.
func (a CrewAccess) KnowsPast() bool { return a.VisibleFrom == 0 }

// CrewTalks says whether people can call each other in a channel of this kind.
func CrewTalks(kind string) bool { return kind == CrewKindVoice || kind == CrewKindDirect }

// CrewPair names two people regardless of their order, for the one direct
// channel they share.
func CrewPair(a, b string) string {
	if b < a {
		a, b = b, a
	}
	return a + ":" + b
}

// CrewChannelView is a channel as one account sees it.
type CrewChannelView struct {
	ID            string `json:"id" db:"id"`
	ServerID      string `json:"server_id" db:"server_id"`
	ServerName    string `json:"server_name" db:"server_name"`
	Kind          string `json:"kind" db:"kind"`
	Name          string `json:"name" db:"name"`
	Topic         string `json:"topic" db:"topic"`
	IsPublic      bool   `json:"is_public" db:"is_public"`
	HistoryHidden bool   `json:"history_hidden" db:"history_hidden"`
	// KnowsPast: this person has been there from the start, see CrewAccess
	KnowsPast     bool     `json:"knows_past" db:"knows_past"`
	OwnerID       string   `json:"owner_id" db:"owner_id"`
	OwnerName     string   `json:"owner_name" db:"owner_name"`
	Member        bool     `json:"member" db:"member"`
	Manages       bool     `json:"manages" db:"manages"`
	MemberCount   int      `json:"member_count" db:"member_count"`
	Rev           int64    `json:"rev" db:"rev"`
	LastMessageID int64    `json:"last_message_id" db:"last_message_id"`
	LastMessageAt NullTime `json:"last_message_at" db:"last_message_at"`
	LastReadID    int64    `json:"last_read_id" db:"last_read_id"`
	Notify        string   `json:"notify" db:"notify"`
	Unread        int      `json:"unread" db:"unread"`
	Mentions      int      `json:"mentions" db:"mentions"`
	KeepDays      int      `json:"keep_days" db:"keep_days"`
	KeepFrom      NullTime `json:"keep_from" db:"keep_from"`
	// Media only matters in a voice channel, next to that of its server
	Media CrewMedia `json:"media" db:"media"`
	// Only for direct channels: the other person, empty if the account is gone,
	// and whether this account has put it away until the next message
	PeerID string `json:"peer_id,omitempty" db:"peer_id"`
	// PeerReadID is the last message the other person has read, as far as both
	// let each other see it. 0 if not.
	PeerReadID int64 `json:"peer_read_id,omitempty" db:"peer_read_id"`
	Closed     bool  `json:"closed,omitempty" db:"closed"`
	// Stranger: the two share no server. ShowPictures: this account wants to see
	// the pictures here whatever its filter says.
	Stranger     bool `json:"stranger,omitempty" db:"stranger"`
	ShowPictures bool `json:"show_pictures,omitempty" db:"show_pictures"`
	// OwnKey: the server has an account of its own, and its owner does not read
	// all of this private channel. "ask": agents wait for the consent, "yes":
	// somebody has given it, see KeyMayRead.
	OwnKey string `json:"own_key,omitempty" db:"own_key"`
	// Sealed: only for direct channels, the texts are encrypted
	Sealed bool `json:"sealed,omitempty" db:"sealed"`
}

// CrewDigest is Crew at a glance, for the card on the dashboard. Muted channels
// do not count, somebody has asked them to be quiet.
type CrewDigest struct {
	Unread   int `json:"unread"`
	Mentions int `json:"mentions"`
	// Busy: in how many channels something is unread, Member: how many there are
	Busy   int `json:"busy"`
	Member int `json:"member"`
	// Chats are the few that matter most right now
	Chats []CrewDigestChat `json:"chats"`
	Talks []CrewDigestTalk `json:"talks"`
	// Invitations wait for an answer
	Invitations []CrewInvitation `json:"invitations"`
	Requests    []CrewRequest    `json:"requests"`
	// Filter: hide what it finds. For encrypted lines the device has to look itself.
	Filter bool `json:"filter"`
}

type CrewDigestChat struct {
	ID            string     `json:"id"`
	Kind          string     `json:"kind"`
	Name          string     `json:"name"`
	ServerName    string     `json:"server_name,omitempty"`
	IsPublic      bool       `json:"is_public"`
	PeerID        string     `json:"peer_id,omitempty"`
	Unread        int        `json:"unread"`
	Mentions      int        `json:"mentions"`
	Muted         bool       `json:"muted,omitempty"`
	LastMessageAt NullTime   `json:"last_message_at"`
	Last          *CrewReply `json:"last"`
}

// CrewLine is the last message of a conversation between two people, for the
// list of them. Rev is the state of the conversation it was read from.
type CrewLine struct {
	ChannelID string    `json:"channel_id"`
	Rev       int64     `json:"rev"`
	Last      CrewReply `json:"last"`
}

// CrewDigestTalk is a conversation going on in a channel of the account.
type CrewDigestTalk struct {
	ID     string       `json:"id"`
	Kind   string       `json:"kind"`
	Name   string       `json:"name"`
	People []CrewPerson `json:"people"`
}

// CrewWaiting is what of Crew still waits for an account: for the number at the
// icon of the app, and to tell which push messages have become pointless.
type CrewWaiting struct {
	// Count is what is meant for this one person: direct messages, mentions,
	// requests and invitations. The same as the coloured numbers on the page.
	Count int `json:"count"`
	// Tags of the push messages that still say something new
	Tags []string `json:"tags"`
}

// CrewNews is a channel with something unread, see CrewRepository.Waiting.
type CrewNews struct {
	ID       string `db:"id"`
	Kind     string `db:"kind"`
	Unread   int    `db:"unread"`
	Mentions int    `db:"mentions"`
}

// Tags of the push messages. A new one replaces the one before with the same tag.
const (
	CrewTagChannel    = "crew-"
	CrewTagVoice      = "crew-voice-"
	CrewTagInvitation = "crew-invitation-"
	CrewTagRequest    = "crew-request-"
	CrewTagAccepted   = "crew-accepted-"
)

func CrewWaitingOf(news []CrewNews, invitations []CrewInvitation, requests []CrewRequest) CrewWaiting {
	waiting := CrewWaiting{Tags: []string{}, Count: len(invitations) + len(requests)}
	for _, channel := range news {
		if channel.Unread == 0 {
			continue
		}
		waiting.Tags = append(waiting.Tags, CrewTagChannel+channel.ID)
		if channel.Kind == CrewKindDirect {
			waiting.Count += channel.Unread
		} else {
			waiting.Count += channel.Mentions
		}
	}
	for _, invitation := range invitations {
		waiting.Tags = append(waiting.Tags, CrewTagInvitation+invitation.ServerID)
	}
	for _, request := range requests {
		waiting.Tags = append(waiting.Tags, CrewTagRequest+request.FromID)
	}
	return waiting
}

// urgency sorts the chats of the digest: what is meant for one person first.
func (c CrewChannelView) urgency() int {
	switch {
	case c.Notify == CrewNotifyNone || c.Unread == 0:
		return 0
	case c.Mentions > 0 || c.Kind == CrewKindDirect:
		return 2
	default:
		return 1
	}
}

// CrewDigestOf sums up the channels of an account and picks the chats to show.
// Their last messages and who talks where are added by the caller.
func CrewDigestOf(channels []CrewChannelView, most int) CrewDigest {
	digest := CrewDigest{Chats: []CrewDigestChat{}, Talks: []CrewDigestTalk{}, Invitations: []CrewInvitation{}, Requests: []CrewRequest{}}
	chats := []CrewChannelView{}
	for _, channel := range channels {
		if !channel.Member || channel.Closed {
			continue
		}
		digest.Member++
		if channel.urgency() > 0 {
			digest.Busy++
			digest.Unread += channel.Unread
			digest.Mentions += channel.Mentions
		}
		if channel.LastMessageAt.Valid {
			chats = append(chats, channel)
		}
	}
	slices.SortStableFunc(chats, func(a, b CrewChannelView) int {
		if by := b.urgency() - a.urgency(); by != 0 {
			return by
		}
		return b.LastMessageAt.Time.Compare(a.LastMessageAt.Time)
	})
	for _, c := range chats[:min(most, len(chats))] {
		digest.Chats = append(digest.Chats, CrewDigestChat{ID: c.ID, Kind: c.Kind, Name: c.Name, ServerName: c.ServerName, IsPublic: c.IsPublic, PeerID: c.PeerID,
			Unread: c.Unread, Mentions: c.Mentions, Muted: c.Notify == CrewNotifyNone, LastMessageAt: c.LastMessageAt})
	}
	return digest
}

// CrewPerson is somebody to write to.
type CrewPerson struct {
	UserID   string `json:"user_id" db:"user_id"`
	Username string `json:"username" db:"username"`
}

type CrewMember struct {
	UserID   string `json:"user_id" db:"user_id"`
	Username string `json:"username" db:"username"`
	// Role in the server, empty between two people
	Role string `json:"role" db:"role"`
}

// CrewRecipient is a member as the push message sees it.
type CrewRecipient struct {
	UserID string `db:"user_id"`
	Notify string `db:"notify"`
}

type CrewReaction struct {
	MessageID int64  `json:"-" db:"message_id"`
	Key       string `json:"key" db:"reaction"`
	UserID    string `json:"user_id" db:"user_id"`
}

type CrewImage struct {
	ID         string        `json:"id" db:"id"`
	ChannelID  string        `json:"-" db:"channel_id"`
	UploaderID string        `json:"-" db:"uploader_id"`
	MessageID  sql.NullInt64 `json:"-" db:"message_id"`
	StorageKey string        `json:"-" db:"storage_key"`
	Mime       string        `json:"mime" db:"mime"`
	Width      int           `json:"width" db:"width"`
	Height     int           `json:"height" db:"height"`
	Size       int64         `json:"size" db:"size"`
	CreatedAt  time.Time     `json:"-" db:"created_at"`
	// Name is empty for a picture. Other files share the table: rights, deleting
	// and forgetting what was never sent are the same for both.
	Name string `json:"-" db:"name"`
	// Gone says why it is no longer there, empty as long as it is
	Gone string `json:"gone,omitempty" db:"gone"`
	// Sealed: encrypted on the device, the server does not know what it is
	Sealed bool `json:"sealed,omitempty" db:"sealed"`
	CrewRecording
}

func (i CrewImage) IsFile() bool { return i.Name != "" }

// CrewFile is any attachment that is not shown as a picture.
type CrewFile struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Mime string `json:"mime"`
	Size int64  `json:"size"`
	Gone string `json:"gone,omitempty"`
	// Sealed: see CrewImage
	Sealed bool `json:"sealed,omitempty"`
	CrewRecording
}

// Of all types only PDF is named, and only because its content says so. The
// rest is a download: nothing somebody sends may run as a page of the app.
const (
	CrewMimePDF  = "application/pdf"
	CrewMimeFile = "application/octet-stream"
)

func CrewFileMime(head []byte) string {
	if bytes.HasPrefix(head, []byte("%PDF-")) {
		return CrewMimePDF
	}
	return CrewMimeFile
}

// CleanCrewFileName takes folders and invisible characters out of a name. Some
// of them turn the direction of writing around, so that "exe.pdf" ends in .exe.
func CleanCrewFileName(name string) string {
	name = strings.ToValidUTF8(name, "")
	name = name[strings.LastIndexAny(name, `/\`)+1:]
	name = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || unicode.Is(unicode.Cf, r) {
			return -1
		}
		return r
	}, name)
	name = strings.TrimRight(strings.Join(strings.Fields(name), " "), ". ")
	if name == "" {
		return "Datei"
	}
	runes := []rune(name)
	if len(runes) <= CrewMaxFileName {
		return name
	}
	// The ending says what it is, so the shortening happens before it
	ending := []rune(filepath.Ext(name))
	if len(ending) > 12 {
		ending = nil
	}
	return strings.TrimSpace(string(runes[:CrewMaxFileName-1-len(ending)])) + "…" + string(ending)
}

// CrewReply is the message an answer refers to, shortened.
type CrewReply struct {
	ID         int64  `json:"id" db:"id"`
	ClientID   string `json:"client_id" db:"client_id"`
	AuthorID   string `json:"author_id" db:"author_id"`
	AuthorKind string `json:"-" db:"author_kind"`
	AuthorName string `json:"author_name" db:"author_name"`
	Body       string `json:"body" db:"body"`
	HasImages  bool   `json:"has_images" db:"has_images"`
	HasFiles   bool   `json:"has_files,omitempty" db:"has_files"`
	// HasVoice: the file is a voice message
	HasVoice bool          `json:"has_voice,omitempty" db:"has_voice"`
	Veiled   bool          `json:"veiled,omitempty" db:"-"`
	Sealed   *CrewEnvelope `json:"sealed,omitempty" db:"sealed"`
	// Call: no message but a conversation, only in lists of what was last
	Call *CrewCallLine `json:"call,omitempty" db:"-"`
}

type CrewMessage struct {
	ID         int64         `json:"id" db:"id"`
	ChannelID  string        `json:"channel_id" db:"channel_id"`
	AuthorID   string        `json:"author_id" db:"author_id"`
	AuthorName string        `json:"author_name" db:"author_name"`
	AuthorKind string        `json:"author_kind" db:"author_kind"`
	ClientID   string        `json:"client_id" db:"client_id"`
	Body       string        `json:"body" db:"body"`
	ReplyTo    sql.NullInt64 `json:"-" db:"reply_to"`
	Rev        int64         `json:"rev" db:"rev"`
	CreatedAt  time.Time     `json:"created_at" db:"created_at"`
	EditedAt   NullTime      `json:"edited_at" db:"edited_at"`
	DeletedAt  NullTime      `json:"-" db:"deleted_at"`

	// AuthorAvatar and Sources only for agents. Name and picture are those the
	// agent had when it wrote, a later persona does not rewrite the past.
	AuthorAvatar string      `json:"author_avatar,omitempty" db:"author_avatar"`
	Sources      CrewSources `json:"sources,omitempty" db:"sources"`
	// Spoken to an agent and written down by a model, there may be mistakes in it
	Spoken bool `json:"spoken,omitempty" db:"spoken"`
	// Notes: what the agent has kept or used for this message
	Notes CrewNotes `json:"notes,omitempty" db:"notes"`
	// Sealed: the text, encrypted between two people. Body then says so to old apps.
	Sealed *CrewEnvelope `json:"sealed,omitempty" db:"sealed"`
	// Call belongs to a line of the system about a conversation that is over
	Call *CrewCallLine `json:"call,omitempty" db:"-"`

	Deleted bool `json:"deleted,omitempty" db:"-"`
	// Veiled: the filter has found something in it. What that means is up to the reader.
	Veiled    bool           `json:"veiled,omitempty" db:"-"`
	Reply     *CrewReply     `json:"reply,omitempty" db:"-"`
	ReplyGone bool           `json:"reply_gone,omitempty" db:"-"`
	Reactions []CrewReaction `json:"reactions" db:"-"`
	Images    []CrewImage    `json:"images" db:"-"`
	Files     []CrewFile     `json:"files,omitempty" db:"-"`
}

// OnlyRecording: a voice message with nothing to read next to it.
func (m CrewMessage) OnlyRecording() bool {
	return (m.Body == "" || m.Sealed != nil) && len(m.Files) > 0 && m.Files[0].IsRecording()
}

// CleanCrewLine makes a name or topic one line without control characters.
// ok is false if it is longer than max.
func CleanCrewLine(text string, max int) (line string, ok bool) {
	line = strings.Join(strings.FieldsFunc(text, func(r rune) bool {
		return unicode.IsSpace(r) || unicode.IsControl(r)
	}), " ")
	return line, utf8.ValidString(line) && utf8.RuneCountInString(line) <= max
}

// CleanCrewBody trims a message and drops control characters except line
// breaks and tabs. ok is false if it is too long.
func CleanCrewBody(text string) (body string, ok bool) {
	body = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) && r != '\n' && r != '\t' {
			return -1
		}
		return r
	}, strings.ToValidUTF8(text, ""))
	body = strings.TrimSpace(body)
	return body, utf8.RuneCountInString(body) <= CrewMaxBody
}

func crewNameRune(r rune) bool {
	return r == '_' || r == '-' || r == '.' || unicode.IsLetter(r) || unicode.IsDigit(r)
}

// CrewMentioned returns the ids of the members a message names with @. A mail
// address is no mention, and a full stop behind the name does not belong to it.
func CrewMentioned(body string, members []CrewMember) []string {
	ids := map[string]string{}
	for _, m := range members {
		ids[strings.ToLower(m.Username)] = m.UserID
	}
	found, seen := []string{}, map[string]bool{}
	runes := []rune(body)
	for i, r := range runes {
		if r != '@' || (i > 0 && crewNameRune(runes[i-1])) {
			continue
		}
		end := i + 1
		for end < len(runes) && crewNameRune(runes[end]) {
			end++
		}
		for name := strings.ToLower(string(runes[i+1 : end])); name != ""; {
			if id, ok := ids[name]; ok {
				if !seen[id] {
					seen[id] = true
					found = append(found, id)
				}
				break
			}
			shorter := strings.TrimRight(name, ".-_")
			if shorter == name {
				break
			}
			name = shorter
		}
	}
	return found
}

// CrewPreview is a message in one short line, for answers and push messages.
func CrewPreview(body string, max int) string {
	line := strings.Join(strings.Fields(body), " ")
	if utf8.RuneCountInString(line) <= max {
		return line
	}
	return strings.TrimSpace(string([]rune(line)[:max-1])) + "…"
}
