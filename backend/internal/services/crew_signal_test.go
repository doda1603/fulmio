package services

import (
	"encoding/json"
	"strings"
	"testing"
)

// Every address of a device begins like this, those of the relay with 104.
var ownAddresses = []string{"84.1.2.3", "192.168.", "2003:", "9f0c.local"}

func leaks(text string) string {
	for _, address := range ownAddresses {
		if strings.Contains(text, address) {
			return address
		}
	}
	return ""
}

func TestCrewSignalOnlyRelayedWays(t *testing.T) {
	way := func(candidate string) json.RawMessage {
		data, _ := json.Marshal(map[string]any{"kind": "way", "tag": "t", "candidate": map[string]any{"candidate": candidate, "sdpMid": "0", "sdpMLineIndex": 0, "usernameFragment": "uf"}})
		return data
	}
	for _, own := range []string{
		"candidate:1 1 udp 2122260223 192.168.1.7 5000 typ host generation 0",
		"candidate:1 1 udp 2122260223 9f0c.local 5000 typ host generation 0",
		"candidate:2 1 udp 1686052607 84.1.2.3 5000 typ srflx raddr 192.168.1.7 rport 5000",
		"candidate:3 1 udp 1686052607 2003::1 5000 typ prflx raddr :: rport 0",
		"candidate:4 1 tcp 1518280447 192.168.1.7 9 typ host tcptype active",
		// Somebody tries to hide it behind the word
		"candidate:5 1 udp 1 84.1.2.3 5000 typ host typ relay",
		"typ relay", "84.1.2.3",
	} {
		if data, ok := cleanSignal(way(own)); ok {
			t.Errorf("%s came through: %s", own, data)
		}
	}
	data, ok := cleanSignal(way("candidate:6 1 udp 41885695 104.30.1.2 5000 typ relay raddr 84.1.2.3 rport 6000 generation 0 ufrag uf network-id 1"))
	var got struct {
		Kind, Tag string
		Candidate struct {
			Candidate, SdpMid, UsernameFragment string
			SdpMLineIndex                       *int
		}
	}
	if !ok || json.Unmarshal(data, &got) != nil {
		t.Fatal("the relayed way is lost")
	}
	if got.Candidate.Candidate != "candidate:6 1 udp 41885695 104.30.1.2 5000 typ relay raddr 0.0.0.0 rport 0 generation 0 ufrag uf network-id 1" {
		t.Error(got.Candidate.Candidate)
	}
	if got.Kind != "way" || got.Tag != "t" || got.Candidate.SdpMid != "0" || got.Candidate.SdpMLineIndex == nil || got.Candidate.UsernameFragment != "uf" {
		t.Errorf("%s", data)
	}
	if data, ok := cleanSignal(way("")); !ok || !strings.Contains(string(data), `"candidate":""`) {
		t.Error("the end of the list has to get through")
	}
}

func TestCrewSignalDescription(t *testing.T) {
	sdp := strings.Join([]string{
		"v=0", "o=- 4611731400430051336 2 IN IP4 84.1.2.3", "s=-", "t=0 0", "a=group:BUNDLE 0", "m=audio 5000 UDP/TLS/RTP/SAVPF 111",
		"c=IN IP6 2003::1", "a=rtcp:5001 IN IP4 84.1.2.3", "a=candidate:1 1 udp 2122260223 192.168.1.7 5000 typ host", "a=candidate:2 1 udp 41 104.30.1.2 5000 typ relay raddr 84.1.2.3 rport 6000",
		"a=remote-candidates:1 84.1.2.3 5000", "a=ice-ufrag:uf", "a=rtcp-mux", "a=rtcp-fb:111 transport-cc", "a=fingerprint:sha-256 AA:BB", "",
	}, "\r\n")
	in, _ := json.Marshal(map[string]string{"kind": "offer", "tag": "t", "sdp": sdp, "ip": "84.1.2.3"})
	data, ok := cleanSignal(in)
	var got struct{ SDP string }
	if !ok || json.Unmarshal(data, &got) != nil {
		t.Fatal("the offer is lost")
	}
	if address := leaks(string(data)); address != "" {
		t.Errorf("%s is still in it:\n%s", address, got.SDP)
	}
	want := strings.Join([]string{
		"v=0", "o=- 4611731400430051336 2 IN IP4 127.0.0.1", "s=-", "t=0 0", "a=group:BUNDLE 0", "m=audio 5000 UDP/TLS/RTP/SAVPF 111",
		"c=IN IP4 0.0.0.0", "a=rtcp:9 IN IP4 0.0.0.0", "a=candidate:2 1 udp 41 104.30.1.2 5000 typ relay raddr 0.0.0.0 rport 0",
		"a=ice-ufrag:uf", "a=rtcp-mux", "a=rtcp-fb:111 transport-cc", "a=fingerprint:sha-256 AA:BB", "",
	}, "\r\n")
	if got.SDP != want {
		t.Errorf("got\n%s\nwant\n%s", got.SDP, want)
	}
}

func TestCrewSignalKnowsItsKinds(t *testing.T) {
	for in, want := range map[string]string{
		`{"kind":"again","note":"84.1.2.3"}`:          `{"kind":"again"}`,
		`{"kind":"watch","on":false,"ip":"84.1.2.3"}`: `{"kind":"watch","on":false}`,
		`{"kind":"hello","ip":"84.1.2.3"}`:            "",
		`{"kind":"way","tag":"t"}`:                    "",
		`"84.1.2.3"`:                                  "",
		`null`:                                        "",
	} {
		if data, ok := cleanSignal(json.RawMessage(in)); string(data) != want || ok != (want != "") {
			t.Errorf("%s: %s %v", in, data, ok)
		}
	}
}
