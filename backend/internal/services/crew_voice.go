package services

import (
	"encoding/json"
	"errors"
	"slices"
	"sync"
	"time"

	"github.com/google/uuid"

	"fulmio/backend/internal/models"
)

const (
	// Everybody sends their voice to everybody else, so the group has to stay small.
	CrewVoiceMax = 8
	// The same with pictures, and they weigh twenty times as much.
	CrewCamerasMax = 4
	// A phone that loses its connection for a moment stays in the conversation:
	// the sound goes over the relay and does not need the server.
	crewVoiceGrace = 15 * time.Second
)

var (
	ErrVoiceFull    = errors.New("crew voice: full")
	ErrVoiceUnknown = errors.New("crew voice: not in this conversation")
)

// VoicePerson is somebody in a voice channel. ID belongs to the device that
// joined, not to the account.
type VoicePerson struct {
	ID       string `json:"id"`
	UserID   string `json:"user_id"`
	Username string `json:"username"`
	Muted    bool   `json:"muted"`
	// What the others can see of somebody, next to hearing them
	Camera bool `json:"camera,omitempty"`
	Screen bool `json:"screen,omitempty"`
	// Pair: a call between two people, it is over when one of them hangs up
	Pair bool `json:"-"`
}

type voicePeer struct {
	VoicePerson
	client *CrewClient
	gone   *time.Timer
	seq    int
}

// CrewVoice knows who talks in which channel and passes on what the devices
// need to find each other. It never hears anything.
type CrewVoice struct {
	mu    sync.Mutex
	rooms map[string]map[string]*voicePeer // channel → device
	// calls has one for every room, with when it began and who was in it
	calls map[string]*models.CrewCall
	book  callBook
	// server names this process: after a restart another one takes the calls over
	server string
	seq    int
	grace  time.Duration
	// order keeps an older list from arriving after a newer one
	order sync.Mutex
	// changed is called without the lock whenever somebody comes or goes
	changed func(channelID string, people []VoicePerson, age *int64)
}

func NewCrewVoice() *CrewVoice {
	return &CrewVoice{rooms: map[string]map[string]*voicePeer{}, calls: map[string]*models.CrewCall{}, server: uuid.New().String(),
		grace: crewVoiceGrace, changed: func(string, []VoicePerson, *int64) {}}
}

// OnChange hears who is in a channel now. The age is that of the conversation in
// milliseconds, nil as long as a call only rings.
func (v *CrewVoice) OnChange(changed func(channelID string, people []VoicePerson, age *int64)) {
	v.changed = changed
}

func (v *CrewVoice) list(channelID string) []VoicePerson {
	peers := make([]*voicePeer, 0, len(v.rooms[channelID]))
	for _, p := range v.rooms[channelID] {
		peers = append(peers, p)
	}
	slices.SortFunc(peers, func(a, b *voicePeer) int { return a.seq - b.seq })
	people := make([]VoicePerson, len(peers))
	for i, p := range peers {
		people[i] = p.VoicePerson
	}
	return people
}

func (v *CrewVoice) announce(channelID string) {
	v.order.Lock()
	defer v.order.Unlock()
	v.mu.Lock()
	people, age := v.list(channelID), v.age(channelID)
	v.mu.Unlock()
	v.changed(channelID, people, age)
}

// People lists who is in a channel, the ones who came first at the top.
func (v *CrewVoice) People(channelID string) []VoicePerson {
	v.mu.Lock()
	defer v.mu.Unlock()
	return v.list(channelID)
}

// All lists every conversation there is.
func (v *CrewVoice) All() map[string][]VoicePerson {
	v.mu.Lock()
	defer v.mu.Unlock()
	all := map[string][]VoicePerson{}
	for id := range v.rooms {
		all[id] = v.list(id)
	}
	return all
}

// crewVoiceEvent is what the devices hear about conversations.
type crewVoiceEvent struct {
	Type    string `json:"t"`
	Action  string `json:"a"` // joined, signal, replaced, ended
	Channel string `json:"channel"`
	// Fresh: the server did not know the device, all its connections begin anew
	Fresh bool `json:"fresh,omitempty"`
	// HungUp: ended because the other person did, nothing went wrong
	HungUp bool            `json:"hung_up,omitempty"`
	People []VoicePerson   `json:"people,omitempty"`
	From   string          `json:"from,omitempty"`
	Data   json.RawMessage `json:"data,omitempty"`
}

func (v *CrewVoice) tell(client *CrewClient, event crewVoiceEvent) {
	event.Type = "voice"
	client.push(crewEvent(event))
}

// Join lets a device into the conversation, or back into it after its
// connection broke. An account is in one conversation with one device: joining
// somewhere else ends the other one. `left` is the call that went on here before
// the server was restarted, see entered. First is true if it begins with this.
func (v *CrewVoice) Join(client *CrewClient, channelID string, person VoicePerson, left *models.CrewCall) (first bool, err error) {
	v.mu.Lock()
	touched, fresh := []string{}, false
	if known := v.rooms[channelID][person.ID]; known != nil && known.UserID == person.UserID {
		if known.gone != nil {
			known.gone.Stop()
			known.gone = nil
		}
		known.client, known.Muted = client, person.Muted
		known.Camera, known.Screen = v.free(channelID, person.ID, person.Camera, person.Screen)
	} else {
		if known != nil || len(v.rooms[channelID]) >= CrewVoiceMax && !v.has(channelID, person.UserID) {
			v.mu.Unlock()
			return false, ErrVoiceFull
		}
		for id, room := range v.rooms {
			for key, other := range room {
				if other.UserID == person.UserID {
					v.tell(other.client, crewVoiceEvent{Action: "replaced", Channel: id})
					v.remove(id, key)
					touched = append(touched, id)
				}
			}
		}
		if v.rooms[channelID] == nil {
			v.rooms[channelID] = map[string]*voicePeer{}
		}
		v.seq++
		fresh = true
		person.Camera, person.Screen = v.free(channelID, person.ID, person.Camera, person.Screen)
		v.rooms[channelID][person.ID] = &voicePeer{VoicePerson: person, client: client, seq: v.seq}
		first = v.entered(channelID, person, left)
		for _, id := range touched {
			v.settle(id)
		}
	}
	v.tell(client, crewVoiceEvent{Action: "joined", Channel: channelID, Fresh: fresh, People: v.list(channelID)})
	v.mu.Unlock()
	for _, id := range touched {
		if id != channelID {
			v.announce(id)
		}
	}
	v.announce(channelID)
	return first, nil
}

func (v *CrewVoice) has(channelID, userID string) bool {
	for _, p := range v.rooms[channelID] {
		if p.UserID == userID {
			return true
		}
	}
	return false
}

func (v *CrewVoice) remove(channelID, id string) bool {
	peer := v.rooms[channelID][id]
	if peer == nil {
		return false
	}
	if peer.gone != nil {
		peer.gone.Stop()
	}
	delete(v.rooms[channelID], id)
	if len(v.rooms[channelID]) == 0 {
		delete(v.rooms, channelID)
	}
	return true
}

// Leave is for a device that hangs up.
func (v *CrewVoice) Leave(client *CrewClient, channelID, id string) {
	v.mu.Lock()
	peer := v.rooms[channelID][id]
	left := peer != nil && peer.UserID == client.UserID && v.remove(channelID, id)
	if left && peer.Pair {
		for other, rest := range v.rooms[channelID] {
			v.tell(rest.client, crewVoiceEvent{Action: "ended", Channel: channelID, HungUp: true})
			v.remove(channelID, other)
		}
	}
	v.settle(channelID)
	v.mu.Unlock()
	if left {
		v.announce(channelID)
	}
}

// Drop is for a connection that ended. The device may come back within the grace.
func (v *CrewVoice) Drop(client *CrewClient) {
	v.mu.Lock()
	defer v.mu.Unlock()
	for channelID, room := range v.rooms {
		for id, peer := range room {
			if peer.client != client || peer.gone != nil {
				continue
			}
			peer.gone = time.AfterFunc(v.grace, func() {
				v.mu.Lock()
				still := v.rooms[channelID][id] == peer && peer.gone != nil && v.remove(channelID, id)
				v.settle(channelID)
				v.mu.Unlock()
				if still {
					v.announce(channelID)
				}
			})
		}
	}
}

// Kick ends the conversation for an account that lost the channel, or for all
// without a user.
func (v *CrewVoice) Kick(channelID, userID string) {
	v.mu.Lock()
	out := false
	for id, peer := range v.rooms[channelID] {
		if userID == "" || peer.UserID == userID {
			v.tell(peer.client, crewVoiceEvent{Action: "ended", Channel: channelID})
			out = v.remove(channelID, id) || out
		}
	}
	v.settle(channelID)
	v.mu.Unlock()
	if out {
		v.announce(channelID)
	}
}

// Mute only shows the others that somebody is silent. The device does the rest.
func (v *CrewVoice) Mute(client *CrewClient, channelID, id string, muted bool) {
	v.mu.Lock()
	peer := v.rooms[channelID][id]
	changed := peer != nil && peer.client == client && peer.Muted != muted
	if changed {
		peer.Muted = muted
	}
	v.mu.Unlock()
	if changed {
		v.announce(channelID)
	}
}

// free says what of it still fits next to the others: some cameras, one screen.
func (v *CrewVoice) free(channelID, id string, camera, screen bool) (bool, bool) {
	cameras := 0
	for other, peer := range v.rooms[channelID] {
		if other == id {
			continue
		}
		if peer.Camera {
			cameras++
		}
		screen = screen && !peer.Screen
	}
	return camera && cameras < CrewCamerasMax, screen
}

// Show tells the others that a device now sends its camera or its screen, or no
// longer does. Whatever does not fit any more comes back as false.
func (v *CrewVoice) Show(client *CrewClient, channelID, id string, camera, screen bool) (bool, bool, error) {
	v.mu.Lock()
	peer := v.rooms[channelID][id]
	if peer == nil || peer.client != client {
		v.mu.Unlock()
		return false, false, ErrVoiceUnknown
	}
	camera, screen = v.free(channelID, id, camera, screen)
	changed := peer.Camera != camera || peer.Screen != screen
	peer.Camera, peer.Screen = camera, screen
	v.mu.Unlock()
	if changed {
		v.announce(channelID)
	}
	return camera, screen, nil
}

// Signal passes an offer, an answer or a way over the relay from one device to
// another. Both have to be in the same conversation, and neither learns the IP
// address of the other, see cleanSignal.
func (v *CrewVoice) Signal(client *CrewClient, channelID, from, to string, data json.RawMessage) error {
	v.mu.Lock()
	defer v.mu.Unlock()
	sender, receiver := v.rooms[channelID][from], v.rooms[channelID][to]
	if sender == nil || sender.client != client || receiver == nil {
		return ErrVoiceUnknown
	}
	if clean, ok := cleanSignal(data); ok {
		v.tell(receiver.client, crewVoiceEvent{Action: "signal", Channel: channelID, From: from, Data: clean})
	}
	return nil
}

// Has tells whether an account is in the conversation of a channel.
func (v *CrewVoice) Has(channelID, userID string) bool {
	v.mu.Lock()
	defer v.mu.Unlock()
	return v.has(channelID, userID)
}

// ToRoom reaches the devices of a conversation, for what the agents say.
func (v *CrewVoice) ToRoom(channelID string, event any) {
	data := crewEvent(event)
	v.mu.Lock()
	defer v.mu.Unlock()
	for _, peer := range v.rooms[channelID] {
		peer.client.push(data)
	}
}
