package repository

import (
	"testing"

	"fulmio/backend/internal/models"
)

func TestCrewMedia(t *testing.T) {
	f := crewTest(t, "anna", "ben", "eva")
	server := f.home("anna")
	f.role(server, "ben", models.CrewRoleMod)
	voice, err := f.repo.CreateChannel(server, f.users["anna"], models.CrewKindVoice, "Runde", "", true, 20)
	f.must(err)
	onServer := func(who string) models.CrewMedia {
		servers, err := f.repo.ServersFor(f.users[who])
		f.must(err)
		return servers[0].Media
	}
	f.equal("begins without a limit", []models.CrewMedia{onServer("eva"), f.view(voice, "eva").Media}, []models.CrewMedia{{}, {}})

	low := models.CrewMedia{Voice: 64, Camera: 720, Screen: 1080, Frames: 30}
	f.must(f.repo.SetServerMedia(server, f.users["anna"], low))
	f.equal("everybody sees that of the server", onServer("eva"), low)
	f.equal("the channel keeps its own", f.view(voice, "eva").Media, models.CrewMedia{})
	f.wants(f.repo.SetServerMedia(server, f.users["ben"], models.CrewMedia{}), ErrCrewForbidden)

	lower := models.CrewMedia{Camera: 360}
	f.must(f.repo.SetChannelMedia(voice, f.users["ben"], lower))
	f.equal("moderators limit a channel", f.view(voice, "eva").Media, lower)
	f.wants(f.repo.SetChannelMedia(voice, f.users["eva"], models.CrewMedia{}), ErrCrewForbidden)
	f.wants(f.repo.SetChannelMedia(f.channel("anna", true), f.users["anna"], lower), ErrCrewForbidden)
	secret, err := f.repo.CreateChannel(server, f.users["anna"], models.CrewKindVoice, "Zu zweit", "", false, 20)
	f.must(err)
	f.wants(f.repo.SetChannelMedia(secret, f.users["ben"], lower), ErrCrewNotFound)
	f.wants(f.repo.SetServerMedia(server, "fremd", low), ErrCrewNotFound)
}
