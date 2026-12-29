package services

import (
	"encoding/json"
	"strings"
)

// voiceSignal is all that devices may tell each other to connect. What is not
// listed here does not get through.
type voiceSignal struct {
	Kind      string    `json:"kind"`
	Tag       string    `json:"tag,omitempty"`
	SDP       string    `json:"sdp,omitempty"`
	Candidate *voiceWay `json:"candidate,omitempty"`
	On        *bool     `json:"on,omitempty"`
}

type voiceWay struct {
	Candidate string  `json:"candidate"`
	Mid       *string `json:"sdpMid"`
	Line      *int    `json:"sdpMLineIndex"`
	Fragment  *string `json:"usernameFragment,omitempty"`
}

// cleanSignal takes every address of a device out of a signal, only those of the
// relay stay. The app does not send others in the first place, but an older one,
// a changed one or a careless browser might. False: nothing is left to pass on.
func cleanSignal(data json.RawMessage) (json.RawMessage, bool) {
	var in voiceSignal
	if json.Unmarshal(data, &in) != nil {
		return nil, false
	}
	out := voiceSignal{Kind: in.Kind, Tag: in.Tag}
	switch in.Kind {
	case "offer", "answer":
		out.SDP = cleanSDP(in.SDP)
	case "way":
		if in.Candidate == nil {
			return nil, false
		}
		way := *in.Candidate
		// An empty one says that there are no more
		if way.Candidate != "" {
			relayed, ok := relayedOnly(way.Candidate)
			if !ok {
				return nil, false
			}
			way.Candidate = relayed
		}
		out.Candidate = &way
	case "again":
	case "watch":
		out.On = in.On
	default:
		return nil, false
	}
	clean, err := json.Marshal(out)
	return clean, err == nil
}

// relayedOnly lets a way over the relay through, without the address behind it:
//
//	candidate:1 1 udp 41 104.30.1.2 5000 typ relay raddr 84.1.2.3 rport 6000 …
func relayedOnly(candidate string) (string, bool) {
	fields := strings.Fields(candidate)
	if len(fields) < 8 || fields[6] != "typ" || fields[7] != "relay" {
		return "", false
	}
	for i := 8; i+1 < len(fields); i += 2 {
		switch fields[i] {
		case "raddr":
			fields[i+1] = "0.0.0.0"
		case "rport":
			fields[i+1] = "0"
		}
	}
	return strings.Join(fields, " "), true
}

// cleanSDP does the same with a whole description. Browsers find each other by
// the candidates, the other addresses in it are only there for old devices.
func cleanSDP(sdp string) string {
	lines := strings.Split(strings.ReplaceAll(sdp, "\r\n", "\n"), "\n")
	kept := lines[:0]
	for _, line := range lines {
		switch {
		case strings.HasPrefix(line, "a=candidate:"):
			relayed, ok := relayedOnly(strings.TrimPrefix(line, "a="))
			if !ok {
				continue
			}
			line = "a=" + relayed
		case strings.HasPrefix(line, "a=remote-candidates:"):
			continue
		case strings.HasPrefix(line, "c="):
			line = "c=IN IP4 0.0.0.0"
		case strings.HasPrefix(line, "a=rtcp:"):
			line = "a=rtcp:9 IN IP4 0.0.0.0"
		case strings.HasPrefix(line, "o="):
			if fields := strings.Fields(line); len(fields) == 6 {
				line = strings.Join(fields[:3], " ") + " IN IP4 127.0.0.1"
			}
		}
		kept = append(kept, line)
	}
	return strings.Join(kept, "\r\n")
}
