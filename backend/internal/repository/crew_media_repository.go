package repository

import (
	"github.com/jmoiron/sqlx"

	"fulmio/backend/internal/models"
)

const (
	crewServerMedia  = "s.max_voice AS `media.voice`, s.max_camera AS `media.camera`, s.max_screen AS `media.screen`, s.max_frames AS `media.frames`"
	crewChannelMedia = "c.max_voice AS `media.voice`, c.max_camera AS `media.camera`, c.max_screen AS `media.screen`, c.max_frames AS `media.frames`"
)

func saveMedia(tx *sqlx.Tx, table, id string, m models.CrewMedia) error {
	_, err := tx.Exec(`UPDATE `+table+` SET max_voice = ?, max_camera = ?, max_screen = ?, max_frames = ? WHERE id = ?`, m.Voice, m.Camera, m.Screen, m.Frames, id)
	return err
}

// SetServerMedia limits every voice channel of a server.
func (r *CrewRepository) SetServerMedia(serverID, ownerID string, media models.CrewMedia) error {
	return r.inServerTx("set server media", func(tx *sqlx.Tx) error {
		if _, err := lockServerAs(tx, serverID, ownerID, ownsServer); err != nil {
			return err
		}
		return saveMedia(tx, "crew_servers", serverID, media)
	})
}

// SetChannelMedia limits one voice channel. It never allows more than the
// server does, the lower of the two counts.
func (r *CrewRepository) SetChannelMedia(channelID, userID string, media models.CrewMedia) error {
	return r.inTx("set channel media", func(tx *sqlx.Tx) error {
		channel, err := lockManaged(tx, channelID, userID)
		if err != nil {
			return err
		}
		if channel.Kind != models.CrewKindVoice {
			return ErrCrewForbidden
		}
		return saveMedia(tx, "crew_channels", channelID, media)
	})
}
