package services

import (
	"log"
	"slices"
	"sync"
	"time"

	"fulmio/backend/internal/i18n"
	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
	"fulmio/backend/internal/safe"
)

const (
	// Whoever has the channel open reads within moments and needs no push.
	crewPushDelay = 4 * time.Second
	// In a lively conversation one push per channel and minute is enough.
	crewPushPause  = time.Minute
	crewPushMemory = 5000
	// A push message holds 4 KB, a tag cut short takes 16 bytes
	crewPushWaiting = 100
)

type crewUnreadStore interface {
	Unread(channelID string, messageID int64) (map[string]bool, error)
	ServerName(channelID string) (string, error)
	Waiting(userID string) (models.CrewWaiting, error)
	Unfiltered(userIDs []string) (map[string]bool, error)
}

// CrewPusher tells members about messages they have not read.
type CrewPusher struct {
	notifier *PushNotifier
	store    crewUnreadStore

	mu   sync.Mutex
	last map[string]time.Time
}

func NewCrewPusher(notifier *PushNotifier, store crewUnreadStore) *CrewPusher {
	return &CrewPusher{notifier: notifier, store: store, last: map[string]time.Time{}}
}

// crewPushTargets are the members who want to hear of a message.
func crewPushTargets(sent repository.CrewSent) []string {
	targets := []string{}
	for _, member := range sent.Members {
		if member.UserID == sent.Message.AuthorID || sent.Message.ID < member.VisibleFrom || sent.Deaf[member.UserID] {
			continue
		}
		if member.Notify == models.CrewNotifyAll ||
			(member.Notify == models.CrewNotifyMentions && slices.Contains(sent.Mentioned, member.UserID)) {
			targets = append(targets, member.UserID)
		}
	}
	return targets
}

// crewPlace names a channel with its server: every server has a channel "allgemein".
func crewPlace(name, server string) string {
	if server == "" {
		return name
	}
	return name + " (" + server + ")"
}

func (p *CrewPusher) serverOf(channelID string) string {
	name, err := p.store.ServerName(channelID)
	if err != nil {
		log.Printf("crew push: %v", err)
	}
	return name
}

// crewText writes a message once it is known who gets it, and so in which language.
type crewText func(say i18n.Say) NotificationPayload

// crewVeiled stands on the lock screen instead of what the filter has found.
var crewVeiled = i18n.Mark("Vom Filter verdeckt. Tippen, um sie zu lesen")

func crewPushPayload(say i18n.Say, sent repository.CrewSent, server string, veiled bool) NotificationPayload {
	body := models.CrewPreview(sent.Message.Body, 140)
	if sent.Message.Sealed != nil {
		body = ""
	}
	readable := func(f models.CrewFile) bool { return !f.Sealed }
	if sent.Message.Body == models.CrewSystemMissed {
		body = say("Verpasster Anruf")
	} else if body == "" && len(sent.Message.Images) == 0 && !slices.ContainsFunc(sent.Message.Files, readable) {
		// Only the two can read it, so this is all there is to say
		body = say("Neue Nachricht")
	} else if body == "" {
		body = say("Hat ein Bild geschickt")
		if len(sent.Message.Images) > 1 {
			body = say("Hat Bilder geschickt")
		}
		if files := sent.Message.Files; sent.Message.OnlyRecording() {
			body = say("Sprachnachricht (%s)", files[0].Clock())
		} else if len(files) > 0 && len(sent.Message.Images) == 0 {
			body = say("Hat eine Datei geschickt: %s", files[0].Name)
			if len(files) > 1 {
				body = say("Hat %d Dateien geschickt", len(files))
			}
		}
	}
	if veiled {
		body = say(crewVeiled)
	}
	title := sent.Message.AuthorName
	if sent.Channel.Kind != models.CrewKindDirect {
		title += " in #" + crewPlace(sent.Channel.Name, server)
	}
	// The newest message replaces the one before from the same channel, and a
	// missed call what said that it rings
	tag := models.CrewTagChannel
	if sent.Message.Body == models.CrewSystemMissed {
		tag = models.CrewTagVoice
	}
	return NotificationPayload{
		Title: title,
		Body:  body,
		Icon:  "/icon-192.png",
		Url:   "/crew?c=" + sent.Channel.ID,
		Tag:   tag + sent.Channel.ID,
		TTL:   pushKeepMessage,
	}
}

// due remembers the push. A mention always comes through.
func (p *CrewPusher) due(userID, channelID string, mentioned bool, now time.Time) bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	key := userID + "|" + channelID
	if last, ok := p.last[key]; ok && !mentioned && now.Sub(last) < crewPushPause {
		return false
	}
	if len(p.last) >= crewPushMemory {
		for k, at := range p.last {
			if now.Sub(at) >= crewPushPause {
				delete(p.last, k)
			}
		}
		if len(p.last) >= crewPushMemory {
			p.last = map[string]time.Time{}
		}
	}
	p.last[key] = now
	return true
}

// Announce sends the push messages for a new message a few seconds later.
func (p *CrewPusher) Announce(sent repository.CrewSent) {
	targets := crewPushTargets(sent)
	if len(targets) == 0 {
		return
	}
	time.AfterFunc(crewPushDelay, func() {
		safe.Func("crew push", func() { p.deliver(sent, targets) })
	})
}

func crewVoiceTargets(members []repository.CrewReader, callerID string, present map[string]bool) []string {
	targets := []string{}
	for _, member := range members {
		if member.UserID != callerID && !present[member.UserID] && member.Notify == models.CrewNotifyAll {
			targets = append(targets, member.UserID)
		}
	}
	return targets
}

// AnnounceVoice tells the members that somebody waits in a voice channel. It is
// for those who hear of every message there.
func (p *CrewPusher) AnnounceVoice(channel models.CrewChannel, caller string, callerID string, members []repository.CrewReader, there func() map[string]bool) {
	time.AfterFunc(crewPushDelay, func() {
		safe.Func("crew voice push", func() {
			present := there()
			if len(present) == 0 {
				return // hung up again
			}
			targets := crewVoiceTargets(members, callerID, present)
			if len(targets) == 0 {
				return
			}
			prefs, err := p.notifier.pushRepo.GetPreferencesForUsers(targets)
			if err != nil {
				log.Printf("crew push: %v", err)
				return
			}
			place := crewPlace(channel.Name, p.serverOf(channel.ID))
			text := func(say i18n.Say) NotificationPayload {
				payload := NotificationPayload{Title: say("%s ist in %s", caller, place), Body: say("Tippen, um mitzureden"), Icon: "/icon-192.png",
					Url: "/crew?c=" + channel.ID, Tag: models.CrewTagVoice + channel.ID, TTL: 10 * time.Minute}
				if channel.Kind == models.CrewKindDirect {
					payload.Title, payload.Body = say("%s ruft an", caller), say("Tippen, um anzunehmen")
					payload.TTL, payload.Urgent = pushKeepCall, true
				}
				return payload
			}
			for _, userID := range targets {
				p.tell(userID, prefs[userID], false, "voice-"+channel.ID, text)
			}
		})
	})
}

// tellOne sends something that is for one person and belongs to no channel.
func (p *CrewPusher) tellOne(userID, kind, id, url string, words func(say i18n.Say) (title, body string)) {
	safe.Go("crew push to one", func() {
		prefs, err := p.notifier.pushRepo.GetPreferencesForUsers([]string{userID})
		if err != nil {
			log.Printf("crew push: %v", err)
			return
		}
		p.tell(userID, prefs[userID], false, kind+id, func(say i18n.Say) NotificationPayload {
			title, body := words(say)
			return NotificationPayload{Title: title, Body: body, Icon: "/icon-192.png", Url: url, Tag: kind + id, TTL: pushKeepMessage}
		})
	})
}

// AnnounceInvitation tells somebody that they are asked into a server.
func (p *CrewPusher) AnnounceInvitation(userID, by string, invitation models.CrewInvitation) {
	p.tellOne(userID, models.CrewTagInvitation, invitation.ServerID, "/crew?einladungen=1", func(say i18n.Say) (string, string) {
		return say("%s lädt dich ein", by), say("Server „%s“ in Crew", invitation.Name)
	})
}

// AnnounceRequest does not repeat what the stranger has written.
func (p *CrewPusher) AnnounceRequest(userID, fromID, from string) {
	p.tellOne(userID, models.CrewTagRequest, fromID, "/crew?einladungen=1", func(say i18n.Say) (string, string) {
		return say("%s möchte dir schreiben", from), say("Tippen, um die Anfrage zu lesen")
	})
}

func (p *CrewPusher) AnnounceAccepted(userID, by, channelID string) {
	p.tellOne(userID, models.CrewTagAccepted, channelID, "/crew?c="+channelID, func(say i18n.Say) (string, string) {
		return say("%s hat deine Anfrage angenommen", by), say("Ihr könnt euch jetzt schreiben")
	})
}

// AnnounceReport tells the operator that something waits. Several reports are one message.
func (p *CrewPusher) AnnounceReport(userID string) {
	p.tellOne(userID, models.CrewTagReport, "open", "/crew?verwaltung=meldungen", func(say i18n.Say) (string, string) {
		return say("Neue Meldung in Crew"), say("Tippen, um sie zu prüfen")
	})
}

// RemindReports repeats it once a day while something is open: what comes in
// during the quiet hours is not told at all.
func (p *CrewPusher) RemindReports(userID string, open int) {
	p.tellOne(userID, models.CrewTagReport, "open", "/crew?verwaltung=meldungen", func(say i18n.Say) (string, string) {
		title := say("Eine Meldung wartet auf dich")
		if open > 1 {
			title = say("%d Meldungen warten auf dich", open)
		}
		return title, say("Tippen, um sie zu prüfen")
	})
}

// AnnounceSettled tells somebody what came of their report.
func (p *CrewPusher) AnnounceSettled(userID, decision string) {
	p.tellOne(userID, models.CrewTagReport, "answer", "/crew?meldungen=1", func(say i18n.Say) (string, string) {
		if decision == models.CrewDecisionNone {
			return say("Deine Meldung ist geprüft"), say("Es war kein Verstoß. Tippen, um es zu lesen")
		}
		return say("Deine Meldung ist geprüft"), say("Wir haben etwas unternommen. Tippen, um es zu lesen")
	})
}

// AnnounceConsequence tells somebody what was done because of them, and where the reason is.
func (p *CrewPusher) AnnounceConsequence(userID, decision string) {
	if decision == models.CrewDecisionRemoved {
		p.tellOne(userID, models.CrewTagReport, "about", "/crew?meldungen=1", func(say i18n.Say) (string, string) {
			return say("Eine Nachricht von dir wurde gelöscht"), say("Tippen, um den Grund zu lesen")
		})
		return
	}
	// The one message for somebody without the module. Nothing of Crew waits for them any more.
	safe.Go("crew push to one", func() {
		devices, err := p.notifier.pushRepo.GetByUser(userID)
		if err != nil {
			log.Printf("crew push: %v", err)
			return
		}
		prefs, err := p.notifier.pushRepo.GetPreferencesForUsers([]string{userID})
		if err != nil {
			log.Printf("crew push: %v", err)
			return
		}
		devices = slices.DeleteFunc(devices, func(sub models.PushSubscription) bool { return !sub.Enabled })
		// During the quiet hours the page has to do, it says the same
		if len(devices) > 0 && !prefs[userID].InQuietHours(localTime(devices[0])) {
			p.notifier.sendToDevices(devices, crewLockedPayload(sayFor(devices)), "crew")
		}
	})
}

func crewLockedPayload(say i18n.Say) NotificationPayload {
	payload := NotificationPayload{Title: say("Du kannst Crew nicht mehr nutzen"), Body: say("Tippen, um den Grund zu lesen"), Icon: "/icon-192.png", Url: "/crew", Tag: models.CrewTagReport + "about", TTL: pushKeepMessage}
	payload.addWaiting(models.CrewWaiting{})
	return payload
}

func (p *CrewPusher) deliver(sent repository.CrewSent, targets []string) {
	unread, err := p.store.Unread(sent.Channel.ID, sent.Message.ID)
	if err != nil {
		log.Printf("crew push: %v", err)
		return
	}
	prefs, err := p.notifier.pushRepo.GetPreferencesForUsers(targets)
	if err != nil {
		log.Printf("crew push: %v", err)
		return
	}
	server := p.serverOf(sent.Channel.ID)
	var unfiltered map[string]bool
	if sent.Message.Veiled {
		if unfiltered, err = p.store.Unfiltered(targets); err != nil {
			log.Printf("crew push: %v", err)
		}
	}
	for _, userID := range targets {
		if unread[userID] {
			// Between two people every message is meant for the other one
			meant := sent.Channel.Kind == models.CrewKindDirect || slices.Contains(sent.Mentioned, userID)
			p.tell(userID, prefs[userID], meant, sent.Channel.ID, func(say i18n.Say) NotificationPayload {
				payload := crewPushPayload(say, sent, server, sent.Message.Veiled && !unfiltered[userID])
				payload.Urgent = meant
				return payload
			})
		}
	}
}

func (p *CrewPusher) tell(userID string, prefs models.PushPreferences, mentioned bool, channelID string, text crewText) {
	stored, err := p.notifier.pushRepo.GetByUser(userID)
	if err != nil {
		log.Printf("crew push user=%s: %v", userID, err)
		return
	}
	devices := slices.DeleteFunc(stored, func(sub models.PushSubscription) bool { return !sub.Enabled })
	if len(devices) == 0 || prefs.InQuietHours(localTime(devices[0])) {
		return
	}
	user, err := p.notifier.userRepo.GetUserByID(userID)
	if err != nil || user == nil || !user.EffectiveModules().Crew {
		return
	}
	if !p.due(userID, channelID, mentioned, time.Now()) {
		return
	}
	payload := text(sayFor(devices))
	if waiting, err := p.store.Waiting(userID); err != nil {
		log.Printf("crew push: %v", err)
	} else {
		payload.addWaiting(waiting)
	}
	p.notifier.sendToDevices(devices, payload, "crew")
}

func (p *NotificationPayload) addWaiting(waiting models.CrewWaiting) {
	p.AppBadge = &waiting.Count
	// An incomplete list would close what is still unread
	if len(waiting.Tags) > crewPushWaiting {
		return
	}
	p.Waiting = make([]string, len(waiting.Tags))
	for i, tag := range waiting.Tags {
		// The first 8 of the 36 characters of an ID tell the channels of one account apart
		p.Waiting[i] = tag[:max(0, len(tag)-28)]
	}
}
