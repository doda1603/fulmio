package repository

import (
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jmoiron/sqlx"

	"fulmio/backend/internal/models"
)

// Agents, models and skills of a server with an account of its own. They stand
// beside those of the superadmin, never in their place: which ones are at work
// follows from whether the server has an account, so nothing has to be moved
// when it connects one or gives it back.

// crewWorksOn: an agent g is at work on a server, server is an expression with
// its id. With an account these are its own, and those of members if the owner
// allows it. A name of the server goes first, @ has to be clear. Everywhere else
// it is what the superadmin offers and what users have made.
func crewWorksOn(server string) string {
	return `COALESCE((SELECT g.server_id = k.server_id OR (k.guests AND g.server_id = '' AND g.owner_id <> ''
			AND NOT EXISTS (SELECT 1 FROM crew_agents n WHERE n.server_id = k.server_id AND n.name = g.name))
		FROM crew_server_ai k JOIN crew_server_members ko ON ko.server_id = k.server_id AND ko.user_id = k.owner_id AND ko.role = 'owner'
		WHERE k.server_id = ` + server + `), g.server_id = '')`
}

// furnish gives a server that begins with an account of its own copies of what
// the superadmin offers, so that nothing is missing in its channels: the models,
// the agents with their places and tasks, and the skills. From then on they
// belong to the server. Whoever has had them before keeps them as they were.
func furnish(tx *sqlx.Tx, serverID string) error {
	var known int
	if err := tx.Get(&known, `SELECT (SELECT COUNT(*) FROM crew_server_models WHERE server_id = ?) + (SELECT COUNT(*) FROM crew_agents WHERE server_id = ?)
		+ (SELECT COUNT(*) FROM crew_skills WHERE channel_id = ?)`, serverID, serverID, serverID); err != nil || known > 0 {
		return err
	}
	now := time.Now()
	if _, err := tx.Exec(`INSERT INTO crew_server_models (server_id, `+crewModelColumns+`, added_at) SELECT ?, `+crewModelColumns+`, ? FROM crew_models WHERE gone = FALSE`, serverID, now); err != nil {
		return err
	}
	if _, err := tx.Exec(`INSERT INTO crew_skills (id, channel_id, name, note, body, updated_at) SELECT UUID(), ?, name, note, body, ? FROM crew_skills WHERE channel_id = '' AND proposed = FALSE`, serverID, now); err != nil {
		return err
	}
	agents := []models.CrewAgent{}
	if err := tx.Select(&agents, `SELECT `+crewAgentColumns+` FROM crew_agents WHERE server_id = '' AND owner_id = '' AND active = TRUE ORDER BY created_at, name`); err != nil {
		return err
	}
	for _, agent := range agents {
		before := agent.ID
		agent.ID, agent.ServerID = uuid.New().String(), serverID
		// They follow the preset of the server until its owner chooses something else
		agent.ModelID, agent.FallbackID = "", ""
		if err := insertAgent(tx, agent); err != nil {
			return err
		}
		for _, query := range []string{
			`INSERT INTO crew_channel_agents (channel_id, agent_id, mode, model_id, persona_text, persona_name, persona_avatar, added_at)
				SELECT x.channel_id, ?, x.mode, x.model_id, x.persona_text, x.persona_name, x.persona_avatar, x.added_at
				FROM crew_channel_agents x JOIN crew_channels c ON c.id = x.channel_id WHERE x.agent_id = ? AND c.server_id = ?`,
			`INSERT INTO crew_jobs (id, channel_id, agent_id, created_by, prompt, days, run_time, run_date, active, next_run, created_at)
				SELECT UUID(), j.channel_id, ?, j.created_by, j.prompt, j.days, j.run_time, j.run_date, j.active, j.next_run, j.created_at
				FROM crew_jobs j JOIN crew_channels c ON c.id = j.channel_id WHERE j.agent_id = ? AND c.server_id = ?`,
		} {
			if _, err := tx.Exec(query, agent.ID, before, serverID); err != nil {
				return err
			}
		}
	}
	return nil
}

// furnishServers is for servers that had an account before they could have
// agents of their own.
func (r *CrewRepository) furnishServers() error {
	ids := []string{}
	if err := r.db.Select(&ids, `SELECT server_id FROM crew_server_ai WHERE server_id NOT IN (SELECT server_id FROM crew_server_models)`); err != nil {
		return fmt.Errorf("crew bare servers: %w", err)
	}
	for _, id := range ids {
		if err := r.inServerTx("furnish server", func(tx *sqlx.Tx) error {
			if err := lockServer(tx, id); err != nil {
				return err
			}
			return furnish(tx, id)
		}); err != nil && !errors.Is(err, ErrCrewNotFound) {
			return err
		}
	}
	return nil
}

// AccountOn is the server itself if it has an account of its own, otherwise
// empty: then what the superadmin offers counts there.
func (r *CrewRepository) AccountOn(serverID string) (string, error) {
	_, _, err := r.ServerAI(serverID)
	if errors.Is(err, ErrCrewNoAccount) {
		return "", nil
	}
	return serverID, err
}

// lockFurnished lets in the owner of a server with an account.
func lockFurnished(tx *sqlx.Tx, serverID, ownerID string) error {
	if _, err := lockServerAs(tx, serverID, ownerID, ownsServer); err != nil {
		return err
	}
	_, err := lockServerAI(tx, serverID)
	return err
}

// ---- Models

func (r *CrewRepository) ServerModels(serverID string) ([]models.CrewModel, error) {
	list := []models.CrewModel{}
	if err := r.db.Select(&list, `SELECT `+crewModelColumns+`, COALESCE((SELECT sentence_ms FROM crew_tempo WHERE model_id = id), 0) AS sentence_ms
		FROM crew_server_models WHERE server_id = ? ORDER BY name`, serverID); err != nil {
		return nil, fmt.Errorf("crew server models: %w", err)
	}
	return list, nil
}

// ModelsOn is what there is to choose from on a server.
func (r *CrewRepository) ModelsOn(serverID string) ([]models.CrewModel, error) {
	account, err := r.AccountOn(serverID)
	if err != nil {
		return nil, err
	}
	if account == "" {
		return r.Models()
	}
	return r.ServerModels(serverID)
}

func offeredOn(tx *sqlx.Tx, serverID, modelID string) (bool, error) {
	var offered bool
	err := tx.Get(&offered, `SELECT IF(EXISTS (SELECT 1`+crewServerAIFrom+` WHERE a.server_id = ?),
		EXISTS (SELECT 1 FROM crew_server_models WHERE server_id = ? AND id = ? AND user_choice = TRUE),
		EXISTS (SELECT 1 FROM crew_models WHERE id = ? AND user_choice = TRUE))`, serverID, serverID, modelID, modelID)
	return offered, err
}

// SaveServerModels replaces the list of a server. One an agent has been given
// cannot go, a channel that chose one that went follows its agent again.
func (r *CrewRepository) SaveServerModels(serverID, ownerID string, list []models.CrewModel) error {
	return r.inServerTx("save server models", func(tx *sqlx.Tx) error {
		if err := lockFurnished(tx, serverID, ownerID); err != nil {
			return err
		}
		used := []string{}
		if err := tx.Select(&used, `SELECT model_id FROM crew_agents WHERE server_id = ? AND model_id <> '' UNION SELECT fallback_id FROM crew_agents WHERE server_id = ? AND fallback_id <> ''
			UNION SELECT voice_model_id FROM crew_agents WHERE server_id = ? AND voice_model_id <> ''`, serverID, serverID, serverID); err != nil {
			return err
		}
		before := []string{}
		if err := tx.Select(&before, `SELECT id FROM crew_server_models WHERE server_id = ?`, serverID); err != nil {
			return err
		}
		has := func(id string) bool {
			return slices.ContainsFunc(list, func(m models.CrewModel) bool { return m.ID == id })
		}
		if len(list) == 0 || slices.ContainsFunc(used, func(id string) bool { return slices.Contains(before, id) && !has(id) }) {
			return ErrCrewModelUsed
		}
		if _, err := tx.Exec(`DELETE FROM crew_server_models WHERE server_id = ?`, serverID); err != nil {
			return err
		}
		for _, m := range list {
			if _, err := tx.Exec(`INSERT INTO crew_server_models (server_id, `+crewModelColumns+`, added_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				serverID, m.ID, m.Name, m.PromptPrice, m.CompletionPrice, m.ContextLength, m.Images, m.UserChoice, m.Score, m.TopScore, m.Expires, m.Gone, time.Now()); err != nil {
				return err
			}
		}
		_, err := tx.Exec(`UPDATE crew_channel_agents x JOIN crew_channels c ON c.id = x.channel_id JOIN crew_agents g ON g.id = x.agent_id SET x.model_id = ''
			WHERE c.server_id = ? AND x.model_id <> '' AND (g.server_id <> '' OR g.owner_id <> '')
				AND x.model_id NOT IN (SELECT id FROM crew_server_models WHERE server_id = ? AND user_choice = TRUE)`, serverID, serverID)
		return err
	})
}

// ---- Agents

// SaveServerAgent creates or changes an agent of a server, for its owner.
func (r *CrewRepository) SaveServerAgent(serverID, ownerID string, agent models.CrewAgent) (string, error) {
	fresh := agent.ID == ""
	agent.ServerID, agent.OwnerID = serverID, ""
	return r.saveAgent(agent, func(tx *sqlx.Tx) error {
		if err := lockFurnished(tx, serverID, ownerID); err != nil {
			return err
		}
		ids := []string{}
		if err := tx.Select(&ids, `SELECT id FROM crew_agents WHERE server_id = ?`, serverID); err != nil {
			return err
		}
		switch {
		case fresh && len(ids) >= models.CrewMaxServerAgent:
			return ErrCrewTooManyAgents
		case !fresh && !slices.Contains(ids, agent.ID):
			return ErrCrewNotFound
		}
		return nil
	})
}

// DeleteServerAgent takes it out of all channels, and names them.
func (r *CrewRepository) DeleteServerAgent(serverID, ownerID, id string) ([]string, error) {
	err := r.inServerTx("delete server agent", func(tx *sqlx.Tx) error {
		if err := lockFurnished(tx, serverID, ownerID); err != nil {
			return err
		}
		var place string
		err := tx.Get(&place, `SELECT server_id FROM crew_agents WHERE id = ?`, id)
		if errors.Is(err, sql.ErrNoRows) || err == nil && !strings.EqualFold(place, serverID) {
			return ErrCrewNotFound
		}
		return err
	})
	if err != nil {
		return nil, err
	}
	return r.DeleteAgent(id)
}
