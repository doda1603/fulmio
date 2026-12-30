package services

import (
	"encoding/json"
	"errors"
	"sync/atomic"
	"testing"
	"time"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
)

func heard(c *CrewClient) []crewVoiceEvent {
	list := []crewVoiceEvent{}
	for {
		select {
		case data := <-c.out:
			var event crewVoiceEvent
			json.Unmarshal(data, &event)
			list = append(list, event)
		default:
			return list
		}
	}
}

func voiceTest() (*CrewVoice, *CrewHub, *atomic.Int32) {
	voice, last := NewCrewVoice(), &atomic.Int32{}
	voice.grace = 30 * time.Millisecond
	voice.OnChange(func(_ string, people []VoicePerson, _ *int64) { last.Store(int32(len(people))) })
	return voice, NewCrewHub(), last
}

func person(id, user string) VoicePerson { return VoicePerson{ID: id, UserID: user, Username: user} }

func TestCrewVoiceJoinAndSignal(t *testing.T) {
	voice, hub, _ := voiceTest()
	anna, ben, eva := hub.Join("anna"), hub.Join("ben"), hub.Join("eva")
	first, err := voice.Join(anna, "c", person("a1", "anna"), nil)
	if err != nil || !first {
		t.Fatalf("%v %v", first, err)
	}
	if first, _ := voice.Join(ben, "c", person("b1", "ben"), nil); first {
		t.Error("the second is not the first")
	}
	if events := heard(ben); events[0].Action != "joined" || !events[0].Fresh || len(events[0].People) != 2 || events[0].People[0].ID != "a1" {
		t.Errorf("%+v", events)
	}
	heard(anna)
	if err := voice.Signal(ben, "c", "b1", "a1", json.RawMessage(`{"kind":"again"}`)); err != nil {
		t.Error(err)
	}
	if events := heard(anna); len(events) != 1 || events[0].From != "b1" || string(events[0].Data) != `{"kind":"again"}` {
		t.Errorf("%+v", events)
	}
	own := json.RawMessage(`{"kind":"way","tag":"t","candidate":{"candidate":"candidate:1 1 udp 1 84.1.2.3 5000 typ srflx","sdpMid":"0","sdpMLineIndex":0}}`)
	if err := voice.Signal(ben, "c", "b1", "a1", own); err != nil {
		t.Error(err)
	}
	if events := heard(anna); len(events) != 0 {
		t.Errorf("anna learns the address of ben: %+v", events)
	}
	if err := voice.Signal(eva, "c", "b1", "a1", nil); !errors.Is(err, ErrVoiceUnknown) {
		t.Error("somebody speaks in the name of another device")
	}
	if err := voice.Signal(ben, "other", "b1", "a1", nil); !errors.Is(err, ErrVoiceUnknown) {
		t.Error("a signal leaves its conversation")
	}
	voice.Leave(eva, "c", "b1")
	if len(voice.People("c")) != 2 {
		t.Error("somebody was thrown out by a stranger")
	}
}

func TestCrewVoiceOneDevicePerAccount(t *testing.T) {
	voice, hub, _ := voiceTest()
	phone, mac := hub.Join("anna"), hub.Join("anna")
	voice.Join(phone, "c", person("a1", "anna"), nil)
	heard(phone)
	voice.Join(mac, "d", person("a2", "anna"), nil)
	if events := heard(phone); len(events) != 1 || events[0].Action != "replaced" || events[0].Channel != "c" {
		t.Errorf("%+v", events)
	}
	if len(voice.People("c")) != 0 || len(voice.People("d")) != 1 {
		t.Error("the account is in two conversations")
	}
}

func TestCrewVoiceSurvivesAShortBreak(t *testing.T) {
	voice, hub, last := voiceTest()
	before := hub.Join("anna")
	voice.Join(before, "c", person("a1", "anna"), nil)
	voice.Drop(before)
	after := hub.Join("anna")
	if first, err := voice.Join(after, "c", person("a1", "anna"), nil); err != nil || first {
		t.Errorf("%v %v", first, err)
	}
	if events := heard(after); len(events) != 1 || events[0].Fresh {
		t.Errorf("the connections between the devices would be torn down: %+v", events)
	}
	time.Sleep(60 * time.Millisecond)
	if len(voice.People("c")) != 1 {
		t.Error("thrown out although the device came back")
	}
	if err := voice.Signal(before, "c", "a1", "a1", nil); err == nil {
		t.Error("the old connection still counts")
	}
	voice.Drop(after)
	time.Sleep(60 * time.Millisecond)
	if len(voice.People("c")) != 0 || last.Load() != 0 {
		t.Error("a device that is gone stays forever")
	}
	if _, err := voice.Join(hub.Join("ben"), "c", person("a1", "ben"), nil); err != nil {
		t.Error("the id is free again", err)
	}
	if _, err := voice.Join(hub.Join("eva"), "c", person("a1", "eva"), nil); err == nil {
		t.Error("somebody took over the device of another account")
	}
}

func TestCrewVoiceFullAndKick(t *testing.T) {
	voice, hub, _ := voiceTest()
	for i := range CrewVoiceMax {
		name := string(rune('a' + i))
		if _, err := voice.Join(hub.Join(name), "c", person(name+"1", name), nil); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := voice.Join(hub.Join("z"), "c", person("z1", "z"), nil); !errors.Is(err, ErrVoiceFull) {
		t.Error(err)
	}
	if _, err := voice.Join(hub.Join("a"), "c", person("a2", "a"), nil); err != nil {
		t.Error("changing the device needs no free place", err)
	}
	voice.Kick("c", "b")
	if len(voice.People("c")) != CrewVoiceMax-1 {
		t.Error("removed from the channel, but still in the conversation")
	}
	voice.Kick("c", "")
	if len(voice.All()) != 0 {
		t.Error("the channel is gone, the conversation goes on")
	}
}

func TestCrewVoicePictures(t *testing.T) {
	voice, hub, _ := voiceTest()
	devices := map[string]*CrewClient{}
	for _, name := range []string{"a", "b", "c", "d", "e"} {
		devices[name] = hub.Join(name)
		voice.Join(devices[name], "c", person(name+"1", name), nil)
	}
	for i, name := range []string{"a", "b", "c", "d", "e"} {
		camera, screen, err := voice.Show(devices[name], "c", name+"1", true, false)
		if err != nil || camera != (i < CrewCamerasMax) || screen {
			t.Errorf("%s: %v %v %v", name, camera, screen, err)
		}
	}
	if _, screen, _ := voice.Show(devices["a"], "c", "a1", true, true); !screen {
		t.Error("nobody shares yet")
	}
	if camera, screen, _ := voice.Show(devices["b"], "c", "b1", true, true); !camera || screen {
		t.Error("two screens at once, or the camera went with it")
	}
	if camera, screen, _ := voice.Show(devices["a"], "c", "a1", true, true); !camera || !screen {
		t.Error("somebody stands in their own way")
	}
	if _, _, err := voice.Show(devices["b"], "c", "a1", false, false); !errors.Is(err, ErrVoiceUnknown) {
		t.Error("somebody switches off the camera of another device")
	}

	// Back after a short break it all goes on, but not in the place of somebody else
	voice.Drop(devices["a"])
	again := hub.Join("a")
	back := person("a1", "a")
	back.Camera, back.Screen = true, true
	voice.Join(again, "c", back, nil)
	if me := voice.People("c")[0]; !me.Camera || !me.Screen {
		t.Errorf("%+v", me)
	}
	voice.Leave(again, "c", "a1")
	if _, screen, _ := voice.Show(devices["b"], "c", "b1", false, true); !screen {
		t.Error("the screen of somebody who left still counts")
	}
	late := person("a2", "a")
	late.Screen = true
	voice.Join(again, "c", late, nil)
	if people := voice.People("c"); people[len(people)-1].Screen {
		t.Error("two screens after coming back")
	}
}

func TestCrewVoicePairHangsUpTogether(t *testing.T) {
	voice, hub, last := voiceTest()
	anna, ben := hub.Join("anna"), hub.Join("ben")
	for client, p := range map[*CrewClient]VoicePerson{anna: person("a1", "anna"), ben: person("b1", "ben")} {
		p.Pair = true
		voice.Join(client, "zwei", p, nil)
	}
	heard(anna)
	heard(ben)
	voice.Leave(anna, "zwei", "a1")
	if events := heard(ben); len(events) != 1 || events[0].Action != "ended" || !events[0].HungUp {
		t.Errorf("%+v", events)
	}
	if len(voice.All()) != 0 || last.Load() != 0 {
		t.Error("somebody still sits in a call that is over")
	}
	// In a channel the others go on talking
	voice.Join(anna, "runde", person("a2", "anna"), nil)
	voice.Join(ben, "runde", person("b2", "ben"), nil)
	voice.Leave(anna, "runde", "a2")
	if len(voice.People("runde")) != 1 {
		t.Error("the whole channel hung up")
	}
}

func TestCrewVoiceTargets(t *testing.T) {
	members := []repository.CrewReader{{UserID: "anna", Notify: models.CrewNotifyAll}, {UserID: "ben", Notify: models.CrewNotifyAll},
		{UserID: "eva", Notify: models.CrewNotifyMentions}, {UserID: "chef", Notify: models.CrewNotifyNone}, {UserID: "tom", Notify: models.CrewNotifyAll}}
	if got := crewVoiceTargets(members, "anna", map[string]bool{"anna": true, "ben": true}); len(got) != 1 || got[0] != "tom" {
		t.Errorf("%v", got)
	}
}
