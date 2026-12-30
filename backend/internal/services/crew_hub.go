package services

import (
	"encoding/json"
	"log"
	"sync"
)

const (
	crewClientBuffer  = 64
	crewClientsByUser = 12
	crewClientsTotal  = 2000
)

// CrewHub knows the open live connections of Crew. It holds no messages: a
// device that misses one asks for the changes since the last number it knows.
type CrewHub struct {
	mu     sync.RWMutex
	users  map[string]map[*CrewClient]bool
	total  int
	closed bool
}

// CrewClient is one open connection.
type CrewClient struct {
	UserID string
	// looking is the channel on its screen, guarded by the lock of the hub
	looking string
	out     chan []byte
	done    chan struct{}
	end     sync.Once
}

func NewCrewHub() *CrewHub {
	return &CrewHub{users: map[string]map[*CrewClient]bool{}}
}

// Out delivers the events to write, Done closes when the connection has to end.
func (c *CrewClient) Out() <-chan []byte    { return c.out }
func (c *CrewClient) Done() <-chan struct{} { return c.done }
func (c *CrewClient) close()                { c.end.Do(func() { close(c.done) }) }

// Join returns nil if the account or the server has too many connections.
func (h *CrewHub) Join(userID string) *CrewClient {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.closed || h.total >= crewClientsTotal || len(h.users[userID]) >= crewClientsByUser {
		return nil
	}
	client := &CrewClient{UserID: userID, out: make(chan []byte, crewClientBuffer), done: make(chan struct{})}
	if h.users[userID] == nil {
		h.users[userID] = map[*CrewClient]bool{}
	}
	h.users[userID][client] = true
	h.total++
	return client
}

func (h *CrewHub) Leave(client *CrewClient) {
	client.close()
	h.mu.Lock()
	defer h.mu.Unlock()
	if !h.users[client.UserID][client] {
		return
	}
	delete(h.users[client.UserID], client)
	h.total--
	if len(h.users[client.UserID]) == 0 {
		delete(h.users, client.UserID)
	}
}

// push never waits. A device that does not keep up is cut off, reconnects and
// catches up: one slow phone must not hold up the others.
func (c *CrewClient) push(data []byte) {
	select {
	case c.out <- data:
	default:
		c.close()
	}
}

// offer is for what is worth nothing a moment later. A device that does not keep
// up misses it instead of being cut off, and messages always find room.
func (c *CrewClient) offer(data []byte) {
	if len(c.out) >= cap(c.out)/2 {
		return
	}
	select {
	case c.out <- data:
	default:
	}
}

func crewEvent(event any) []byte {
	data, err := json.Marshal(event)
	if err != nil {
		log.Printf("crew event: %v", err)
	}
	return data
}

// ToClient answers a single connection.
func (h *CrewHub) ToClient(client *CrewClient, event any) { client.push(crewEvent(event)) }

// ToUsers sends to every open device of the accounts.
func (h *CrewHub) ToUsers(userIDs []string, event any) {
	if len(userIDs) == 0 {
		return
	}
	data := crewEvent(event)
	h.mu.RLock()
	defer h.mu.RUnlock()
	for _, id := range userIDs {
		for client := range h.users[id] {
			client.push(data)
		}
	}
}

// Look remembers which channel a device has on screen, empty for none. It gives
// no rights, whoever sends something has to know who may get it.
func (h *CrewHub) Look(client *CrewClient, channelID string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	client.looking = channelID
}

// Offer reaches the devices of the accounts that have a channel on screen, and
// without a channel all of theirs. Nobody has to get it, see offer.
func (h *CrewHub) Offer(userIDs []string, channelID string, event any) {
	if len(userIDs) == 0 {
		return
	}
	data := crewEvent(event)
	h.mu.RLock()
	defer h.mu.RUnlock()
	for _, id := range userIDs {
		for client := range h.users[id] {
			if channelID == "" || client.looking == channelID {
				client.offer(data)
			}
		}
	}
}

// ToAll reaches every open device, for what concerns everybody.
func (h *CrewHub) ToAll(event any) {
	data := crewEvent(event)
	h.mu.RLock()
	defer h.mu.RUnlock()
	for _, clients := range h.users {
		for client := range clients {
			client.push(data)
		}
	}
}

// Dismiss ends every connection of an account that no longer exists.
func (h *CrewHub) Dismiss(userID string) {
	h.mu.RLock()
	defer h.mu.RUnlock()
	for client := range h.users[userID] {
		client.close()
	}
}

// Close ends all connections. A deploy waits for running requests, and these
// would never finish on their own.
func (h *CrewHub) Close() {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.closed = true
	for _, clients := range h.users {
		for client := range clients {
			client.close()
		}
	}
}
