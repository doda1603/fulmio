package api

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"time"

	"github.com/coder/websocket"
	"github.com/gin-gonic/gin"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/safe"
	"fulmio/backend/internal/services"
)

const (
	crewHelloTimeout = 10 * time.Second
	crewWriteTimeout = 15 * time.Second
	crewPingEvery    = 25 * time.Second
	// Every fourth ping the token is checked again: whoever was logged out
	// everywhere or lost the module must not go on listening.
	crewRecheckPings = 4
)

// Reasons for closing that the page tells apart. Below 4000 it reconnects.
const (
	crewCloseAuth websocket.StatusCode = 4401
	crewCloseFull websocket.StatusCode = 4429
)

type crewFrame struct {
	Type    string `json:"t"`
	Token   string `json:"token"`
	Channel string `json:"channel"`
	// For conversations: join, leave, mute, show or signal
	Action string          `json:"a"`
	ID     string          `json:"id"`
	To     string          `json:"to"`
	Muted  bool            `json:"muted"`
	Camera bool            `json:"camera"`
	Screen bool            `json:"screen"`
	Data   json.RawMessage `json:"data"`
	// For typing: whether somebody still is, and whether they speak instead
	On    bool `json:"on"`
	Voice bool `json:"voice"`
}

// An ID of a channel, anything longer is none
const crewChannelIDLength = 36

// A device that sends more than this in ten seconds is not setting up a call.
const crewFramesMax = 400

func (h *CrewHandler) userOf(token string) (*models.User, error) {
	claims, err := h.auth.ValidateToken(token)
	if err != nil {
		return nil, err
	}
	user, err := h.users.GetUserByID(claims.UserID)
	if err != nil {
		return nil, err
	}
	if user == nil || claims.TokenVersion != user.TokenVersion || !user.EffectiveModules().Crew {
		return nil, errCrewTurnedAway
	}
	return user, nil
}

var errCrewTurnedAway = errors.New("crew: not allowed to listen")

func readCrewFrame(ctx context.Context, conn *websocket.Conn) (crewFrame, error) {
	var frame crewFrame
	_, data, err := conn.Read(ctx)
	if err == nil {
		err = json.Unmarshal(data, &frame)
	}
	return frame, err
}

// Live is the connection every open device keeps. The token comes as the first
// message: a browser cannot send headers here, and in the address it would end
// up in the logs.
// GET /api/crew/live
func (h *CrewHandler) Live(c *gin.Context) {
	conn, err := websocket.Accept(c.Writer, c.Request, &websocket.AcceptOptions{OriginPatterns: h.origins})
	if err != nil {
		return // Accept has answered
	}
	defer conn.CloseNow()
	conn.SetReadLimit(64 << 10) // the description of a connection takes a few KB
	ctx, cancel := context.WithCancel(c.Request.Context())
	defer cancel()

	hello, stop := context.WithTimeout(ctx, crewHelloTimeout)
	frame, err := readCrewFrame(hello, conn)
	stop()
	if err != nil || frame.Type != "auth" {
		conn.Close(crewCloseAuth, "")
		return
	}
	user, err := h.userOf(frame.Token)
	if err != nil {
		conn.Close(crewCloseAuth, "")
		return
	}
	client := h.hub.Join(user.ID)
	if client == nil {
		conn.Close(crewCloseFull, "")
		return
	}
	defer h.hub.Leave(client)
	defer h.voice.Drop(client)

	safe.Go("crew live", func() {
		defer cancel()
		h.write(ctx, conn, client, frame.Token)
	})
	typist := services.NewCrewTypist(h.hub, h.repo, user.ID, user.Username)
	defer typist.Stop()
	frames, since := 0, time.Now()
	for {
		frame, err := readCrewFrame(ctx, conn)
		if err != nil {
			return
		}
		if frames++; time.Since(since) > 10*time.Second {
			frames, since = 0, time.Now()
		} else if frames > crewFramesMax {
			log.Printf("crew live: too many frames from %s", user.ID)
			return
		}
		if len(frame.Channel) > crewChannelIDLength {
			continue
		}
		switch frame.Type {
		case "voice":
			h.voiceFrame(client, user, frame)
		case "look":
			h.hub.Look(client, frame.Channel)
		case "typing":
			typist.Say(frame.Channel, frame.On, frame.Voice, time.Now())
		}
	}
}

func (h *CrewHandler) write(ctx context.Context, conn *websocket.Conn, client *services.CrewClient, token string) {
	send := func(data []byte) bool {
		ctx, stop := context.WithTimeout(ctx, crewWriteTimeout)
		defer stop()
		return conn.Write(ctx, websocket.MessageText, data) == nil
	}
	if !send([]byte(`{"t":"ready"}`)) {
		return
	}
	ticker := time.NewTicker(crewPingEvery)
	defer ticker.Stop()
	for pings := 1; ; {
		select {
		case <-ctx.Done():
			return
		case <-client.Done():
			conn.Close(websocket.StatusGoingAway, "")
			return
		case data := <-client.Out():
			if !send(data) {
				return
			}
		case <-ticker.C:
			ping, stop := context.WithTimeout(ctx, crewWriteTimeout)
			err := conn.Ping(ping)
			stop()
			if err != nil {
				return
			}
			if pings++; pings%crewRecheckPings == 0 {
				if _, err := h.userOf(token); err != nil {
					log.Printf("crew live: closing for %s: %v", client.UserID, err)
					conn.Close(crewCloseAuth, "")
					return
				}
			}
		}
	}
}
