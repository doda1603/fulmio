package repository

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jmoiron/sqlx"

	"fulmio/backend/internal/models"
)

var (
	ErrCrewMemoryOff  = errors.New("crew: memory switched off")
	ErrCrewMemoryFull = errors.New("crew: memory full")
	ErrCrewKnown      = errors.New("crew: known already")
	ErrCrewSkillTaken = errors.New("crew: skill name taken")
)

// Memory and skills of the channels, and what steps 1 to 3 did not have yet.
var crewNotesDDL = []string{`
	CREATE TABLE IF NOT EXISTS crew_memories (
		id CHAR(36) PRIMARY KEY,
		channel_id CHAR(36) NOT NULL,
		text VARCHAR(300) NOT NULL,
		by_id CHAR(36) NOT NULL DEFAULT '',
		agent_id CHAR(36) NOT NULL DEFAULT '',
		hidden BOOLEAN NOT NULL DEFAULT FALSE,
		created_at DATETIME(3) NOT NULL,
		KEY idx_crew_memory_channel (channel_id, created_at),
		KEY idx_crew_memory_by (by_id)
	)` + crewOptions, `
	CREATE TABLE IF NOT EXISTS crew_skills (
		id CHAR(36) PRIMARY KEY,
		channel_id CHAR(36) NOT NULL DEFAULT '',
		name VARCHAR(40) NOT NULL,
		note VARCHAR(200) NOT NULL,
		body TEXT NOT NULL,
		proposed BOOLEAN NOT NULL DEFAULT FALSE,
		by_id CHAR(36) NOT NULL DEFAULT '',
		agent_id CHAR(36) NOT NULL DEFAULT '',
		hidden BOOLEAN NOT NULL DEFAULT FALSE,
		updated_at DATETIME(3) NOT NULL,
		UNIQUE KEY uq_crew_skill (channel_id, name, proposed)
	)` + crewOptions,
	`CREATE TABLE IF NOT EXISTS crew_tempo (
		model_id VARCHAR(120) PRIMARY KEY,
		sentence_ms INT NOT NULL,
		measured_at DATETIME(3) NOT NULL
	)` + crewOptions,
	`ALTER TABLE crew_channels ADD COLUMN IF NOT EXISTS memory_on BOOLEAN NOT NULL DEFAULT TRUE`,
	`ALTER TABLE crew_messages ADD COLUMN IF NOT EXISTS notes TEXT NULL`,
	`ALTER TABLE crew_images ADD COLUMN IF NOT EXISTS name VARCHAR(130) NOT NULL DEFAULT ''`,
	`ALTER TABLE crew_images ADD INDEX IF NOT EXISTS idx_crew_image_uploader (uploader_id)`,
	// How long files stay, and what still has to be deleted, see crew_files_repository.go
	`ALTER TABLE crew_images ADD COLUMN IF NOT EXISTS gone VARCHAR(8) NOT NULL DEFAULT ''`,
	// Voice messages, see models.CrewRecording
	`ALTER TABLE crew_images ADD COLUMN IF NOT EXISTS length_ms INT NOT NULL DEFAULT 0`,
	`ALTER TABLE crew_images ADD COLUMN IF NOT EXISTS wave VARCHAR(64) NOT NULL DEFAULT ''`,
	`ALTER TABLE crew_channels ADD COLUMN IF NOT EXISTS keep_days INT NOT NULL DEFAULT 0`,
	`ALTER TABLE crew_channels ADD COLUMN IF NOT EXISTS keep_from DATETIME(3) NULL`,
	`CREATE TABLE IF NOT EXISTS crew_trash (
		storage_key VARCHAR(255) PRIMARY KEY,
		next_try DATETIME(3) NOT NULL,
		tries INT NOT NULL DEFAULT 0,
		KEY idx_crew_trash_next (next_try)
	)` + crewOptions,
	// Direct channels, see OpenDirect
	`ALTER TABLE crew_channels ADD COLUMN IF NOT EXISTS pair VARCHAR(80) NULL`,
	`ALTER TABLE crew_channels ADD UNIQUE INDEX IF NOT EXISTS uq_crew_pair (pair)`,
	`ALTER TABLE crew_members ADD COLUMN IF NOT EXISTS closed_at_id BIGINT NOT NULL DEFAULT -1`,
	`ALTER TABLE crew_agents ADD COLUMN IF NOT EXISTS owner_id CHAR(36) NOT NULL DEFAULT ''`,
	`ALTER TABLE crew_agents ADD INDEX IF NOT EXISTS idx_crew_agent_owner (owner_id)`,
	`ALTER TABLE crew_agents ADD COLUMN IF NOT EXISTS voice_model_id VARCHAR(120) NOT NULL DEFAULT ''`,
	// Every server with an account of its own can have an "Assistent"
	`ALTER TABLE crew_agents ADD COLUMN IF NOT EXISTS server_id CHAR(36) NOT NULL DEFAULT ''`,
	`ALTER TABLE crew_agents ADD UNIQUE INDEX IF NOT EXISTS uq_crew_agent_place (server_id, name)`,
	`ALTER TABLE crew_agents DROP INDEX IF EXISTS uq_crew_agent_name`,
	// Until December 2026 users could put their agent on any server. Only those
	// of its owner stand there. Where the name is taken nothing can be moved.
	`UPDATE IGNORE crew_agents SET server_id = '' WHERE owner_id <> '' AND server_id <> ''`,
	`DELETE FROM crew_agents WHERE owner_id <> '' AND server_id <> ''`,
	`ALTER TABLE crew_models ADD COLUMN IF NOT EXISTS score INT NOT NULL DEFAULT 0`,
	`ALTER TABLE crew_models ADD COLUMN IF NOT EXISTS top_score INT NOT NULL DEFAULT 0`,
	`ALTER TABLE crew_models ADD COLUMN IF NOT EXISTS expires VARCHAR(10) NOT NULL DEFAULT ''`,
	`ALTER TABLE crew_models ADD COLUMN IF NOT EXISTS gone BOOLEAN NOT NULL DEFAULT FALSE`,
	`ALTER TABLE crew_settings ADD COLUMN IF NOT EXISTS agents_per_user INT NOT NULL DEFAULT 3`,
	`ALTER TABLE crew_settings ADD COLUMN IF NOT EXISTS agent_model VARCHAR(120) NOT NULL DEFAULT ''`,
	`ALTER TABLE crew_settings ADD COLUMN IF NOT EXISTS agent_internet BOOLEAN NOT NULL DEFAULT TRUE`,
	`ALTER TABLE crew_settings ADD COLUMN IF NOT EXISTS own_keys BOOLEAN NOT NULL DEFAULT TRUE`,
}

// ---- Memory

const crewMemorySelect = `SELECT m.id, m.channel_id, m.text, m.by_id, COALESCE(u.username, '') AS by_name, m.agent_id, COALESCE(a.name, '') AS agent_name, m.hidden, m.created_at
	FROM crew_memories m LEFT JOIN users u ON u.id = m.by_id LEFT JOIN crew_agents a ON a.id = m.agent_id `

// Memories lists what a channel keeps, oldest first. Hidden ones only on request.
func (r *CrewRepository) Memories(channelID string, hidden bool) ([]models.CrewMemory, error) {
	list := []models.CrewMemory{}
	if err := r.db.Select(&list, crewMemorySelect+`WHERE m.channel_id = ? AND (? OR m.hidden = FALSE) ORDER BY m.created_at, m.id`, channelID, hidden); err != nil {
		return nil, fmt.Errorf("crew memories: %w", err)
	}
	return list, nil
}

func lockMemory(tx *sqlx.Tx, channel models.CrewChannel, userID, id string) (models.CrewMemory, error) {
	var memory models.CrewMemory
	err := tx.Get(&memory, crewMemorySelect+`WHERE m.id = ? AND m.channel_id = ?`, id, channel.ID)
	if errors.Is(err, sql.ErrNoRows) {
		return memory, ErrCrewNotFound
	}
	if err != nil {
		return memory, err
	}
	manages, _, err := managesTx(tx, channel, userID)
	if err == nil && !memory.MayChange(manages, userID) {
		err = ErrCrewForbidden
	}
	return memory, err
}

// Remember writes something down. A replaced entry goes, if its author or the
// owner of the channel asks for it. With an agent the channel decides whether
// agents may keep something at all.
func (r *CrewRepository) Remember(memory models.CrewMemory, replaces string, questionID int64) error {
	return r.inTx("remember", func(tx *sqlx.Tx) error {
		channel, err := lockChannel(tx, memory.ChannelID)
		if err != nil {
			return err
		}
		if memory.AgentID != "" {
			if !channel.MemoryOn {
				return ErrCrewMemoryOff
			}
			if err := belongs(tx, channel.ID, memory.AgentID); err != nil {
				return err
			}
			// Asked before the channel went public, so it is not for everybody
			memory.Hidden = questionID > 0 && questionID < channel.PublicFrom
		}
		// It is for agents, and those are not between two people any more. What is there can only go.
		if channel.Kind == models.CrewKindDirect {
			return ErrCrewForbidden
		}
		if replaces != "" {
			if _, err := lockMemory(tx, channel, memory.ByID, replaces); err != nil {
				return err
			}
			if _, err := tx.Exec(`DELETE FROM crew_memories WHERE id = ?`, replaces); err != nil {
				return err
			}
		}
		texts := []string{}
		if err := tx.Select(&texts, `SELECT text FROM crew_memories WHERE channel_id = ?`, channel.ID); err != nil {
			return err
		}
		for _, text := range texts {
			if strings.EqualFold(strings.TrimRight(text, "."), strings.TrimRight(memory.Text, ".")) {
				return ErrCrewKnown
			}
		}
		if len(texts) >= models.CrewMaxMemories {
			return ErrCrewMemoryFull
		}
		_, err = tx.Exec(`INSERT INTO crew_memories (id, channel_id, text, by_id, agent_id, hidden, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
			uuid.New().String(), channel.ID, memory.Text, memory.ByID, memory.AgentID, memory.Hidden, time.Now())
		return err
	})
}

func belongs(tx *sqlx.Tx, channelID, agentID string) error {
	var here int
	if err := tx.Get(&here, `SELECT COUNT(*) FROM crew_channel_agents WHERE channel_id = ? AND agent_id = ?`, channelID, agentID); err != nil {
		return err
	}
	if here == 0 {
		return ErrCrewNotFound
	}
	return nil
}

// ChangeMemory corrects an entry, or lets agents use one from the private time again.
func (r *CrewRepository) ChangeMemory(channelID, userID, id, text string, release bool) error {
	return r.inTx("change memory", func(tx *sqlx.Tx) error {
		channel, err := lockChannel(tx, channelID)
		if err != nil {
			return err
		}
		if channel.Kind == models.CrewKindDirect {
			return ErrCrewForbidden
		}
		if _, err := lockMemory(tx, channel, userID, id); err != nil {
			return err
		}
		if release {
			if manages, _, err := managesTx(tx, channel, userID); err != nil || !manages {
				return errors.Join(ErrCrewForbidden, err)
			}
		}
		_, err = tx.Exec(`UPDATE crew_memories SET text = ?, hidden = hidden AND NOT ? WHERE id = ?`, text, release, id)
		return err
	})
}

func (r *CrewRepository) Forget(channelID, userID, id string) error {
	return r.inTx("forget", func(tx *sqlx.Tx) error {
		channel, err := lockChannel(tx, channelID)
		if err != nil {
			return err
		}
		if _, err := lockMemory(tx, channel, userID, id); err != nil {
			return err
		}
		_, err = tx.Exec(`DELETE FROM crew_memories WHERE id = ?`, id)
		return err
	})
}

// SwitchMemory decides whether agents may keep and use something in a channel.
func (r *CrewRepository) SwitchMemory(channelID, ownerID string, on bool) error {
	return r.inTx("switch memory", func(tx *sqlx.Tx) error {
		if _, err := lockManaged(tx, channelID, ownerID); err != nil {
			return err
		}
		_, err := tx.Exec(`UPDATE crew_channels SET memory_on = ? WHERE id = ?`, on, channelID)
		return err
	})
}

// hideNotes keeps from newcomers what was learned while the channel was private.
func hideNotes(tx *sqlx.Tx, channelID string, hidden bool) error {
	for _, table := range []string{"crew_memories", "crew_skills"} {
		if _, err := tx.Exec(`UPDATE `+table+` SET hidden = ? WHERE channel_id = ?`, hidden, channelID); err != nil {
			return err
		}
	}
	return nil
}

// CrewNoteCounts is what the list of members shows about memory and skills.
type CrewNoteCounts struct {
	Memories  int `json:"memories" db:"memories"`
	Skills    int `json:"skills" db:"skills"`
	Proposals int `json:"proposals" db:"proposals"`
}

func (r *CrewRepository) NoteCounts(channelID string) (counts CrewNoteCounts, err error) {
	err = r.db.Get(&counts, `SELECT (SELECT COUNT(*) FROM crew_memories WHERE channel_id = ? AND hidden = FALSE) AS memories,
		(SELECT COUNT(*) FROM crew_skills WHERE channel_id = ? AND proposed = FALSE AND hidden = FALSE) AS skills,
		(SELECT COUNT(*) FROM crew_skills WHERE channel_id = ? AND proposed = TRUE) AS proposals`, channelID, channelID, channelID)
	if err != nil {
		err = fmt.Errorf("crew note counts: %w", err)
	}
	return counts, err
}

// ---- Skills

const crewSkillSelect = `SELECT s.id, s.channel_id, s.name, s.note, s.body, s.proposed, s.by_id, COALESCE(u.username, '') AS by_name, COALESCE(a.name, '') AS agent_name, s.hidden, s.updated_at
	FROM crew_skills s LEFT JOIN users u ON u.id = s.by_id LEFT JOIN crew_agents a ON a.id = s.agent_id `

// Skills lists those of a channel, proposals first. With the id of a server they
// are for all of its channels, without any the superadmin's for everybody.
func (r *CrewRepository) Skills(channelID string) ([]models.CrewSkill, error) {
	list := []models.CrewSkill{}
	if err := r.db.Select(&list, crewSkillSelect+`WHERE s.channel_id = ? ORDER BY s.proposed DESC, s.name`, channelID); err != nil {
		return nil, fmt.Errorf("crew skills: %w", err)
	}
	return list, nil
}

// mayEditSkills: those of a server are for its owner, those of a channel for
// whoever manages it. Without either they are for everybody, see SaveGlobalSkill.
func mayEditSkills(tx *sqlx.Tx, channelID, userID string) error {
	if channelID == "" {
		return ErrCrewNotFound
	}
	_, err := lockServerAs(tx, channelID, userID, ownsServer)
	if errors.Is(err, ErrCrewNotFound) {
		_, err = lockManaged(tx, channelID, userID)
	}
	return err
}

func skillTaken(err error) error {
	if errors.Is(crewNameTaken(err), ErrCrewNameTaken) {
		return ErrCrewSkillTaken
	}
	return err
}

// SaveSkill creates a skill without an id, or changes the one with it.
func (r *CrewRepository) SaveSkill(userID string, skill models.CrewSkill) (string, error) {
	return r.saveSkill(userID, skill, func(tx *sqlx.Tx) error { return mayEditSkills(tx, skill.ChannelID, userID) })
}

// SaveGlobalSkill does the same for the skills every agent of the superadmin
// has. The handler checks that it is them asking.
func (r *CrewRepository) SaveGlobalSkill(adminID string, skill models.CrewSkill) (string, error) {
	skill.ChannelID = ""
	return r.saveSkill(adminID, skill, func(*sqlx.Tx) error { return nil })
}

func (r *CrewRepository) saveSkill(userID string, skill models.CrewSkill, allowed func(tx *sqlx.Tx) error) (string, error) {
	err := r.inTx("save skill", func(tx *sqlx.Tx) error {
		if err := allowed(tx); err != nil {
			return err
		}
		if skill.ID != "" {
			var known int
			if err := tx.Get(&known, `SELECT COUNT(*) FROM crew_skills WHERE id = ? AND channel_id = ?`, skill.ID, skill.ChannelID); err != nil {
				return err
			}
			if known == 0 {
				return ErrCrewNotFound
			}
			_, err := tx.Exec(`UPDATE crew_skills SET name = ?, note = ?, body = ?, hidden = hidden AND NOT ?, updated_at = ? WHERE id = ?`,
				skill.Name, skill.Note, skill.Body, !skill.Hidden, time.Now(), skill.ID)
			return skillTaken(err)
		}
		if err := roomForSkill(tx, skill.ChannelID, false); err != nil {
			return err
		}
		skill.ID = uuid.New().String()
		_, err := tx.Exec(`INSERT INTO crew_skills (id, channel_id, name, note, body, by_id, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
			skill.ID, skill.ChannelID, skill.Name, skill.Note, skill.Body, userID, time.Now())
		return skillTaken(err)
	})
	return skill.ID, err
}

func roomForSkill(tx *sqlx.Tx, channelID string, proposed bool) error {
	var known int
	if err := tx.Get(&known, `SELECT COUNT(*) FROM crew_skills WHERE channel_id = ? AND proposed = ?`, channelID, proposed); err != nil {
		return err
	}
	most := models.CrewMaxSkills
	if proposed {
		most = models.CrewMaxProposals
	}
	if known >= most {
		return ErrCrewTooManyHere
	}
	return nil
}

// ProposeSkill keeps what an agent has worked out until the owner of the
// channel agrees. A second proposal under the same name replaces the first.
func (r *CrewRepository) ProposeSkill(skill models.CrewSkill, agentID string, questionID int64) error {
	return r.inTx("propose skill", func(tx *sqlx.Tx) error {
		channel, err := lockChannel(tx, skill.ChannelID)
		if err != nil {
			return err
		}
		if err := belongs(tx, channel.ID, agentID); err != nil {
			return err
		}
		if _, err := tx.Exec(`DELETE FROM crew_skills WHERE channel_id = ? AND name = ? AND proposed = TRUE`, channel.ID, skill.Name); err != nil {
			return err
		}
		if err := roomForSkill(tx, channel.ID, true); err != nil {
			return err
		}
		_, err = tx.Exec(`INSERT INTO crew_skills (id, channel_id, name, note, body, proposed, by_id, agent_id, hidden, updated_at) VALUES (?, ?, ?, ?, ?, TRUE, ?, ?, ?, ?)`,
			uuid.New().String(), channel.ID, skill.Name, skill.Note, skill.Body, skill.ByID, agentID, questionID > 0 && questionID < channel.PublicFrom, time.Now())
		return err
	})
}

// AcceptSkill puts a proposal to use, in place of the skill with the same name.
func (r *CrewRepository) AcceptSkill(channelID, ownerID, id string) error {
	return r.inTx("accept skill", func(tx *sqlx.Tx) error {
		if err := mayEditSkills(tx, channelID, ownerID); err != nil {
			return err
		}
		var name string
		err := tx.Get(&name, `SELECT name FROM crew_skills WHERE id = ? AND channel_id = ? AND proposed = TRUE`, id, channelID)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrCrewNotFound
		}
		if err != nil {
			return err
		}
		if _, err := tx.Exec(`DELETE FROM crew_skills WHERE channel_id = ? AND name = ? AND proposed = FALSE`, channelID, name); err != nil {
			return err
		}
		if err := roomForSkill(tx, channelID, false); err != nil {
			return err
		}
		_, err = tx.Exec(`UPDATE crew_skills SET proposed = FALSE, hidden = FALSE, updated_at = ? WHERE id = ?`, time.Now(), id)
		return err
	})
}

// DeleteGlobalSkill: the handler checks that the superadmin is asking.
func (r *CrewRepository) DeleteGlobalSkill(id string) error {
	if _, err := r.db.Exec(`DELETE FROM crew_skills WHERE id = ? AND channel_id = ''`, id); err != nil {
		return fmt.Errorf("delete global skill: %w", err)
	}
	return nil
}

func (r *CrewRepository) DeleteSkill(channelID, userID, id string) error {
	return r.inTx("delete skill", func(tx *sqlx.Tx) error {
		if err := mayEditSkills(tx, channelID, userID); err != nil {
			return err
		}
		_, err := tx.Exec(`DELETE FROM crew_skills WHERE id = ? AND channel_id = ?`, id, channelID)
		return err
	})
}

// ---- Agents of users

// SaveOwnAgent creates or changes an agent of a user. Length, limits and
// whether it is switched on stay as the superadmin has set them.
func (r *CrewRepository) SaveOwnAgent(ownerID string, agent models.CrewAgent, most int) (string, error) {
	// Who pays follows from the server, so that is nothing a user may say
	agent.OwnerID, agent.ServerID = ownerID, ""
	if agent.ID == "" {
		agent.MaxTokens, agent.AutoDaily, agent.Active = models.CrewOwnAgentTokens, models.CrewOwnAgentAuto, true
		agent.FallbackID, agent.PersonaLocked = "", false
		return r.saveAgent(agent, func(tx *sqlx.Tx) error {
			ids := []string{}
			if err := tx.Select(&ids, `SELECT id FROM crew_agents WHERE owner_id = ? FOR UPDATE`, ownerID); err != nil {
				return err
			}
			if len(ids) >= most {
				return ErrCrewTooManyAgents
			}
			return nil
		})
	}
	return agent.ID, r.inTx("save own agent", func(tx *sqlx.Tx) error {
		var known int
		if err := tx.Get(&known, `SELECT COUNT(*) FROM crew_agents WHERE id = ? AND owner_id = ?`, agent.ID, ownerID); err != nil {
			return err
		}
		if known == 0 {
			return ErrCrewNotFound
		}
		if err := agentNameFree(tx, agent.Name); err != nil {
			return err
		}
		_, err := tx.Exec(`UPDATE crew_agents SET name = ?, description = ?, role = ?, model_id = ?, internet = ?, persona_text = ?, persona_name = ?, persona_avatar = ?, voice = ?,
			voice_model_id = ? WHERE id = ?`, agent.Name, agent.Description, agent.Role, agent.ModelID, agent.Internet, agent.PersonaText, agent.PersonaName, agent.PersonaAvatar, agent.Voice, agent.VoiceModelID, agent.ID)
		return crewNameTaken(err)
	})
}

func (r *CrewRepository) DeleteOwnAgent(ownerID, id string) ([]string, error) {
	agent, err := r.Agent(id)
	if err != nil {
		return nil, err
	}
	if ownerID == "" || agent.OwnerID != ownerID {
		return nil, ErrCrewNotFound
	}
	return r.DeleteAgent(id)
}

// AgentsWithin lists the agents that belong to channels an account is in.
func (r *CrewRepository) AgentsWithin(userID string) (map[string]bool, error) {
	ids := []string{}
	err := r.db.Select(&ids, `SELECT DISTINCT x.agent_id FROM crew_channel_agents x
		JOIN crew_members m ON m.channel_id = x.channel_id WHERE m.user_id = ?`, userID)
	if err != nil {
		return nil, fmt.Errorf("crew agents within: %w", err)
	}
	set := make(map[string]bool, len(ids))
	for _, id := range ids {
		set[id] = true
	}
	return set, nil
}

// takeAgentsAlong removes the agents of somebody who leaves: their owner could
// still change what they do in a channel that is none of their business any more.
func takeAgentsAlong(tx *sqlx.Tx, channel *models.CrewChannel, userID string) error {
	agents := []models.CrewAgent{}
	if err := tx.Select(&agents, `SELECT a.id, a.name FROM crew_agents a JOIN crew_channel_agents x ON x.agent_id = a.id WHERE x.channel_id = ? AND a.owner_id = ?`, channel.ID, userID); err != nil {
		return err
	}
	for _, agent := range agents {
		for _, query := range []string{`DELETE FROM crew_jobs WHERE channel_id = ? AND agent_id = ?`, `DELETE FROM crew_channel_agents WHERE channel_id = ? AND agent_id = ?`} {
			if _, err := tx.Exec(query, channel.ID, agent.ID); err != nil {
				return err
			}
		}
		if err := addSystem(tx, channel, userID, models.CrewSystemAgentOut+agent.Name); err != nil {
			return err
		}
	}
	return nil
}
