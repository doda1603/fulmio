package repository

import (
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/go-sql-driver/mysql"
	"github.com/google/uuid"
	"github.com/jmoiron/sqlx"

	"fulmio/backend/internal/i18n"
	"fulmio/backend/internal/models"
)

// Reasons why an agent does not start. The page says them in plain words.
var (
	ErrCrewPaused        = errors.New("crew: agents are paused")
	ErrCrewBudget        = errors.New("crew: daily budget used up")
	ErrCrewUserBudget    = errors.New("crew: daily budget of the account used up")
	ErrCrewAutoLimit     = errors.New("crew: daily limit of the agent reached")
	ErrCrewChannelLimit  = errors.New("crew: daily limit of the channel reached")
	ErrCrewBusy          = errors.New("crew: too much to do")
	ErrCrewNameTaken     = errors.New("crew: name taken")
	ErrCrewModelUsed     = errors.New("crew: model in use")
	ErrCrewBadModel      = errors.New("crew: model not on offer")
	ErrCrewTooManyAgents = errors.New("crew: too many own agents")
	ErrCrewTooManyHere   = errors.New("crew: too many in this channel")
)

// Agents, models and settings. The money of a run is reserved when it starts
// and replaced by what it really cost, so runs at the same time cannot
// overdraw the budget together.
var crewAgentDDL = []string{`
	CREATE TABLE IF NOT EXISTS crew_models (
		id VARCHAR(120) PRIMARY KEY,
		name VARCHAR(160) NOT NULL,
		prompt_price DOUBLE NOT NULL DEFAULT 0,
		completion_price DOUBLE NOT NULL DEFAULT 0,
		context_length INT NOT NULL DEFAULT 0,
		images BOOLEAN NOT NULL DEFAULT FALSE,
		user_choice BOOLEAN NOT NULL DEFAULT FALSE,
		added_at DATETIME(3) NOT NULL
	)` + crewOptions, `
	CREATE TABLE IF NOT EXISTS crew_agents (
		id CHAR(36) PRIMARY KEY,
		name VARCHAR(24) NOT NULL,
		description VARCHAR(140) NOT NULL DEFAULT '',
		role TEXT NOT NULL,
		model_id VARCHAR(120) NOT NULL,
		fallback_id VARCHAR(120) NOT NULL DEFAULT '',
		internet BOOLEAN NOT NULL DEFAULT FALSE,
		persona_text TEXT NOT NULL,
		persona_name VARCHAR(40) NOT NULL DEFAULT '',
		persona_avatar VARCHAR(64) NOT NULL DEFAULT '',
		persona_locked BOOLEAN NOT NULL DEFAULT FALSE,
		max_tokens INT NOT NULL DEFAULT 1200,
		auto_daily INT NOT NULL DEFAULT 10,
		active BOOLEAN NOT NULL DEFAULT TRUE,
		created_at DATETIME(3) NOT NULL
	)` + crewOptions, `
	CREATE TABLE IF NOT EXISTS crew_channel_agents (
		channel_id CHAR(36) NOT NULL,
		agent_id CHAR(36) NOT NULL,
		mode VARCHAR(8) NOT NULL DEFAULT 'mention',
		model_id VARCHAR(120) NOT NULL DEFAULT '',
		persona_text TEXT NOT NULL,
		persona_name VARCHAR(40) NOT NULL DEFAULT '',
		persona_avatar VARCHAR(64) NOT NULL DEFAULT '',
		auto_daily INT NULL,
		added_at DATETIME(3) NOT NULL,
		PRIMARY KEY (channel_id, agent_id),
		KEY idx_crew_channel_agent (agent_id)
	)` + crewOptions, `
	CREATE TABLE IF NOT EXISTS crew_settings (
		id TINYINT PRIMARY KEY,
		paused BOOLEAN NOT NULL,
		daily_total_usd DOUBLE NOT NULL,
		daily_user_usd DOUBLE NOT NULL,
		others_auto_daily INT NOT NULL,
		channels_per_user INT NOT NULL,
		zdr_only BOOLEAN NOT NULL
	)` + crewOptions, `
	CREATE TABLE IF NOT EXISTS crew_jobs (
		id CHAR(36) PRIMARY KEY,
		channel_id CHAR(36) NOT NULL,
		agent_id CHAR(36) NOT NULL,
		created_by CHAR(36) NOT NULL,
		prompt TEXT NOT NULL,
		days TINYINT UNSIGNED NOT NULL DEFAULT 0,
		run_time CHAR(5) NOT NULL,
		run_date VARCHAR(10) NOT NULL DEFAULT '',
		active BOOLEAN NOT NULL DEFAULT TRUE,
		next_run DATETIME NULL,
		last_run DATETIME NULL,
		last_error VARCHAR(255) NOT NULL DEFAULT '',
		created_at DATETIME(3) NOT NULL,
		KEY idx_crew_job_channel (channel_id),
		KEY idx_crew_job_next (active, next_run)
	)` + crewOptions, `
	CREATE TABLE IF NOT EXISTS crew_runs (
		id CHAR(36) PRIMARY KEY,
		channel_id CHAR(36) NOT NULL,
		agent_id CHAR(36) NOT NULL,
		job_id CHAR(36) NOT NULL DEFAULT '',
		cause VARCHAR(8) NOT NULL,
		asked_by CHAR(36) NOT NULL DEFAULT '',
		payer CHAR(36) NOT NULL,
		message_id BIGINT NOT NULL DEFAULT 0,
		autonomous BOOLEAN NOT NULL DEFAULT FALSE,
		prompt TEXT NOT NULL,
		status VARCHAR(8) NOT NULL,
		day DATE NOT NULL,
		reserved DOUBLE NOT NULL DEFAULT 0,
		cost DOUBLE NOT NULL DEFAULT 0,
		model VARCHAR(120) NOT NULL DEFAULT '',
		prompt_tokens INT NOT NULL DEFAULT 0,
		completion_tokens INT NOT NULL DEFAULT 0,
		searches INT NOT NULL DEFAULT 0,
		reply_id BIGINT NOT NULL DEFAULT 0,
		error VARCHAR(255) NOT NULL DEFAULT '',
		created_at DATETIME(3) NOT NULL,
		finished_at DATETIME(3) NULL,
		KEY idx_crew_run_day (day, status),
		KEY idx_crew_run_channel (channel_id, day),
		KEY idx_crew_run_status (status)
	)` + crewOptions, `
	CREATE TABLE IF NOT EXISTS crew_avatars (
		id VARCHAR(64) PRIMARY KEY,
		mime VARCHAR(40) NOT NULL,
		data MEDIUMBLOB NOT NULL,
		created_by CHAR(36) NOT NULL,
		created_at DATETIME(3) NOT NULL
	)` + crewOptions,
}

// What a new installation starts with. Every price is refreshed when the
// superadmin saves the list.
var crewFirstModels = []models.CrewModel{
	{ID: "anthropic/claude-haiku-5.5", Name: "Anthropic: Claude Haiku 5.5", PromptPrice: 0.0000001, CompletionPrice: 0.0000005, ContextLength: 1000000, Images: true, UserChoice: true},
	{ID: "openai/gpt-6-luna", Name: "OpenAI: GPT-6 Luna", PromptPrice: 0.0000001, CompletionPrice: 0.0000005, ContextLength: 1050000, Images: true, UserChoice: true},
	{ID: "mistralai/mistral-5-flash", Name: "Mistral: Mistral 5 Flash", PromptPrice: 0.000000105, CompletionPrice: 0.0000003, ContextLength: 1048576, Images: true, UserChoice: true},
	{ID: "anthropic/claude-sonnet-5.6", Name: "Anthropic: Claude Sonnet 5.6", PromptPrice: 0.000002, CompletionPrice: 0.00001, ContextLength: 1000000, Images: true},
}

var crewFirstAgents = []models.CrewAgent{
	{Name: "Assistent", Description: "Hilft beim Formulieren, Planen und Zusammenfassen", ModelID: "anthropic/claude-haiku-5.5", FallbackID: "openai/gpt-6-luna",
		Role:      "Du hilfst den Menschen in diesem Kanal bei allem, was im Gespräch aufkommt: zusammenfassen, planen, Texte schreiben, Ideen sammeln, Entscheidungen vorbereiten. Halte fest, was offen ist und wer etwas übernommen hat, wenn danach gefragt wird.",
		MaxTokens: 1200, AutoDaily: 10, Active: true},
	{Name: "Recherche", Description: "Sucht im Internet und nennt die Quellen", ModelID: "anthropic/claude-haiku-5.5", FallbackID: "openai/gpt-6-luna", Internet: true,
		Role:      "Du recherchierst im Internet. Suche immer, bevor du etwas behauptest, das sich ändern kann: Preise, Termine, Öffnungszeiten, Nachrichten, Versionen. Nenne das Wichtigste zuerst, dann die Quellen als Links. Sag klar, wenn du nichts Verlässliches findest oder Quellen sich widersprechen.",
		MaxTokens: 1600, AutoDaily: 10, Active: true},
}

// ensureAgentSchema creates the tables for agents.
func (r *CrewRepository) ensureAgentSchema() error {
	for _, ddl := range crewAgentDDL {
		if _, err := r.db.Exec(ddl); err != nil {
			return fmt.Errorf("failed to ensure crew agent schema: %w", err)
		}
	}
	for _, column := range []string{
		`author_label VARCHAR(40) NULL`, `author_avatar VARCHAR(64) NOT NULL DEFAULT ''`, `sources TEXT NULL`,
		`spoken BOOLEAN NOT NULL DEFAULT FALSE`,
	} {
		if _, err := r.db.Exec(`ALTER TABLE crew_messages ADD COLUMN IF NOT EXISTS ` + column); err != nil {
			return fmt.Errorf("failed to extend crew_messages: %w", err)
		}
	}
	if _, err := r.db.Exec(`ALTER TABLE crew_agents ADD COLUMN IF NOT EXISTS voice VARCHAR(16) NOT NULL DEFAULT 'mia'`); err != nil {
		return fmt.Errorf("failed to extend crew_agents: %w", err)
	}
	for _, ddl := range crewNotesDDL {
		if _, err := r.db.Exec(ddl); err != nil {
			return fmt.Errorf("failed to ensure crew notes schema: %w", err)
		}
	}
	return nil
}

// fillFirst gives a new installation two agents and a few models. They cost
// nothing until somebody calls them.
func (r *CrewRepository) fillFirst() error {
	var known int
	if err := r.db.Get(&known, `SELECT COUNT(*) FROM crew_settings`); err != nil {
		return fmt.Errorf("failed to read crew_settings: %w", err)
	}
	if known > 0 {
		return nil
	}
	if err := r.SaveSettings(models.DefaultCrewSettings()); err != nil {
		return err
	}
	if err := r.SaveModels(crewFirstModels); err != nil {
		return err
	}
	for _, agent := range crewFirstAgents {
		if _, err := r.SaveAgent(agent); err != nil {
			return err
		}
	}
	return nil
}

func (r *CrewRepository) Settings() (models.CrewSettings, error) {
	settings := models.DefaultCrewSettings()
	err := r.db.Get(&settings, `SELECT paused, daily_total_usd, daily_user_usd, others_auto_daily, channels_per_user, zdr_only, agents_per_user, agent_model, agent_internet, own_keys FROM crew_settings WHERE id = 1`)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return settings, fmt.Errorf("crew settings: %w", err)
	}
	return settings, nil
}

func (r *CrewRepository) SaveSettings(s models.CrewSettings) error {
	_, err := r.db.NamedExec(`REPLACE INTO crew_settings (id, paused, daily_total_usd, daily_user_usd, others_auto_daily, channels_per_user, zdr_only, agents_per_user, agent_model, agent_internet, own_keys)
		VALUES (1, :paused, :daily_total_usd, :daily_user_usd, :others_auto_daily, :channels_per_user, :zdr_only, :agents_per_user, :agent_model, :agent_internet, :own_keys)`, s)
	if err != nil {
		return fmt.Errorf("crew save settings: %w", err)
	}
	return nil
}

const crewModelColumns = `id, name, prompt_price, completion_price, context_length, images, user_choice, score, top_score, expires, gone`

func (r *CrewRepository) Models() ([]models.CrewModel, error) {
	list := []models.CrewModel{}
	if err := r.db.Select(&list, `SELECT `+crewModelColumns+`, COALESCE((SELECT sentence_ms FROM crew_tempo WHERE model_id = id), 0) AS sentence_ms FROM crew_models ORDER BY name`); err != nil {
		return nil, fmt.Errorf("crew models: %w", err)
	}
	return list, nil
}

// SaveModels replaces the list. A model an agent works with cannot go, a
// channel that chose one that went falls back to the agent's, an agent of a
// user to the one for all of them.
func (r *CrewRepository) SaveModels(list []models.CrewModel) error {
	return r.inTx("save models", func(tx *sqlx.Tx) error {
		used := []string{}
		if err := tx.Select(&used, `SELECT model_id FROM crew_agents WHERE owner_id = '' AND server_id = '' UNION SELECT fallback_id FROM crew_agents WHERE fallback_id <> '' AND server_id = ''
			UNION SELECT voice_model_id FROM crew_agents WHERE owner_id = '' AND server_id = '' AND voice_model_id <> ''
			UNION SELECT agent_model FROM crew_settings WHERE agent_model <> ''`); err != nil {
			return err
		}
		ids := make([]string, len(list))
		for i, model := range list {
			ids[i] = model.ID
		}
		for _, id := range used {
			if !slices.Contains(ids, id) {
				return ErrCrewModelUsed
			}
		}
		if _, err := tx.Exec(`DELETE FROM crew_models`); err != nil {
			return err
		}
		for _, model := range list {
			if _, err := tx.Exec(`INSERT INTO crew_models (`+crewModelColumns+`, added_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				model.ID, model.Name, model.PromptPrice, model.CompletionPrice, model.ContextLength, model.Images, model.UserChoice,
				model.Score, model.TopScore, model.Expires, model.Gone, time.Now()); err != nil {
				return err
			}
		}
		for _, column := range []string{"model_id", "voice_model_id"} {
			if _, err := tx.Exec(`UPDATE crew_agents SET ` + column + ` = '' WHERE owner_id <> '' AND ` + column + ` NOT IN (SELECT id FROM crew_models WHERE user_choice = TRUE)`); err != nil {
				return err
			}
		}
		// Servers with an account have a list of their own
		_, err := tx.Exec(`UPDATE crew_channel_agents SET model_id = '' WHERE model_id <> '' AND model_id NOT IN (SELECT id FROM crew_models WHERE user_choice = TRUE)
			AND channel_id NOT IN (SELECT c.id FROM crew_channels c JOIN crew_server_ai k ON k.server_id = c.server_id)`)
		return err
	})
}

// NoteTempo keeps how long a model took for its first sentence. Single answers
// vary, so a new one only moves the value a little.
func (r *CrewRepository) NoteTempo(modelID string, ms int, fresh bool) error {
	keep := 4
	if fresh {
		keep = 0
	}
	_, err := r.db.Exec(`INSERT INTO crew_tempo (model_id, sentence_ms, measured_at) VALUES (?, ?, ?)
		ON DUPLICATE KEY UPDATE sentence_ms = (sentence_ms * ? + VALUES(sentence_ms)) DIV (? + 1), measured_at = VALUES(measured_at)`, modelID, ms, time.Now(), keep, keep)
	if err != nil {
		return fmt.Errorf("crew tempo: %w", err)
	}
	return nil
}

// Tempo lists what has been measured, also of models nobody has added.
func (r *CrewRepository) Tempo() (map[string]int, error) {
	rows := []struct {
		ID string `db:"model_id"`
		MS int    `db:"sentence_ms"`
	}{}
	if err := r.db.Select(&rows, `SELECT model_id, sentence_ms FROM crew_tempo`); err != nil {
		return nil, fmt.Errorf("crew tempo: %w", err)
	}
	tempo := make(map[string]int, len(rows))
	for _, row := range rows {
		tempo[row.ID] = row.MS
	}
	return tempo, nil
}

// RefreshModels brings prices, ratings and the rest of the chosen models up to
// date, also in the lists of the servers. Which ones there are and who may
// choose them stays as it is. One the catalog no longer has keeps its data and
// is marked.
func (r *CrewRepository) RefreshModels(catalog []models.CrewModel) error {
	for _, table := range []string{"crew_models", "crew_server_models"} {
		if err := r.refreshModels(table, catalog); err != nil {
			return err
		}
	}
	return nil
}

func (r *CrewRepository) refreshModels(table string, catalog []models.CrewModel) error {
	return r.inTx("refresh models", func(tx *sqlx.Tx) error {
		ids := []string{}
		if err := tx.Select(&ids, `SELECT id FROM `+table+` FOR UPDATE`); err != nil {
			return err
		}
		slices.Sort(ids)
		for _, id := range slices.Compact(ids) {
			i := slices.IndexFunc(catalog, func(m models.CrewModel) bool { return m.ID == id })
			if i < 0 {
				if _, err := tx.Exec(`UPDATE `+table+` SET gone = TRUE WHERE id = ?`, id); err != nil {
					return err
				}
				continue
			}
			m := catalog[i]
			if _, err := tx.Exec(`UPDATE `+table+` SET name = ?, prompt_price = ?, completion_price = ?, context_length = ?, images = ?, score = ?, top_score = ?,
				expires = ?, gone = FALSE WHERE id = ?`,
				m.Name, m.PromptPrice, m.CompletionPrice, m.ContextLength, m.Images, m.Score, m.TopScore, m.Expires, id); err != nil {
				return err
			}
		}
		return nil
	})
}

const crewAgentColumns = `id, name, description, role, model_id, fallback_id, internet, persona_text, persona_name, persona_avatar,
	persona_locked, max_tokens, auto_daily, active, voice, owner_id, voice_model_id, server_id`

// Agents lists those that work on a server, also the ones that are switched
// off. Without a server it is what the superadmin offers and what users have made.
func (r *CrewRepository) Agents(serverID string) ([]models.CrewAgent, error) {
	agents := []models.CrewAgent{}
	if err := r.db.Select(&agents, `SELECT `+crewAgentColumns+` FROM crew_agents g WHERE `+crewWorksOn("?")+` ORDER BY created_at, name`, serverID); err != nil {
		return nil, fmt.Errorf("crew agents: %w", err)
	}
	return agents, nil
}

// AgentsSeenBy adds to those without a server the ones of the servers an account
// is on.
func (r *CrewRepository) AgentsSeenBy(userID string) ([]models.CrewAgent, error) {
	agents := []models.CrewAgent{}
	err := r.db.Select(&agents, `SELECT `+crewAgentColumns+` FROM crew_agents g WHERE g.server_id = '' OR g.server_id IN (SELECT server_id FROM crew_server_members WHERE user_id = ?)
		ORDER BY created_at, name`, userID)
	if err != nil {
		return nil, fmt.Errorf("crew agents seen: %w", err)
	}
	return agents, nil
}

func (r *CrewRepository) Agent(id string) (models.CrewAgent, error) {
	var agent models.CrewAgent
	err := r.db.Get(&agent, `SELECT `+crewAgentColumns+` FROM crew_agents WHERE id = ?`, id)
	if errors.Is(err, sql.ErrNoRows) {
		return agent, ErrCrewNotFound
	}
	if err != nil {
		return agent, fmt.Errorf("crew agent: %w", err)
	}
	return agent, nil
}

func crewNameTaken(err error) error {
	var known *mysql.MySQLError
	if errors.As(err, &known) && known.Number == 1062 {
		return ErrCrewNameTaken
	}
	return err
}

// agentNameFree: @name has to be clear, so an agent does not share it with a person.
func agentNameFree(tx *sqlx.Tx, name string) error {
	var person int
	if err := tx.Get(&person, `SELECT COUNT(*) FROM users WHERE username = ?`, name); err != nil {
		return err
	}
	if person > 0 {
		return ErrCrewNameTaken
	}
	return nil
}

// SaveAgent creates an agent without an id, or changes the one with it. Whose
// agent it is does not change.
func (r *CrewRepository) SaveAgent(agent models.CrewAgent) (string, error) {
	return r.saveAgent(agent, func(*sqlx.Tx) error { return nil })
}

func insertAgent(tx *sqlx.Tx, agent models.CrewAgent) error {
	_, err := tx.Exec(`INSERT INTO crew_agents (`+crewAgentColumns+`, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		agent.ID, agent.Name, agent.Description, agent.Role, agent.ModelID, agent.FallbackID, agent.Internet, agent.PersonaText, agent.PersonaName,
		agent.PersonaAvatar, agent.PersonaLocked, agent.MaxTokens, agent.AutoDaily, agent.Active, agent.Voice, agent.OwnerID, agent.VoiceModelID, agent.ServerID, time.Now())
	return crewNameTaken(err)
}

func (r *CrewRepository) saveAgent(agent models.CrewAgent, allowed func(tx *sqlx.Tx) error) (string, error) {
	begin := r.inTx
	if agent.ServerID != "" {
		begin = r.inServerTx
	}
	err := begin("save agent", func(tx *sqlx.Tx) error {
		if err := allowed(tx); err != nil {
			return err
		}
		if err := agentNameFree(tx, agent.Name); err != nil {
			return err
		}
		if agent.ID == "" {
			agent.ID = uuid.New().String()
			return insertAgent(tx, agent)
		}
		result, err := tx.Exec(`UPDATE crew_agents SET name = ?, description = ?, role = ?, model_id = ?, fallback_id = ?, internet = ?, persona_text = ?,
			persona_name = ?, persona_avatar = ?, persona_locked = ?, max_tokens = ?, auto_daily = ?, active = ?, voice = ?, voice_model_id = ? WHERE id = ?`,
			agent.Name, agent.Description, agent.Role, agent.ModelID, agent.FallbackID, agent.Internet, agent.PersonaText, agent.PersonaName,
			agent.PersonaAvatar, agent.PersonaLocked, agent.MaxTokens, agent.AutoDaily, agent.Active, agent.Voice, agent.VoiceModelID, agent.ID)
		if err != nil {
			return crewNameTaken(err)
		}
		if n, _ := result.RowsAffected(); n > 0 {
			return nil
		}
		var known int
		if err := tx.Get(&known, `SELECT COUNT(*) FROM crew_agents WHERE id = ?`, agent.ID); err != nil || known > 0 {
			return err
		}
		return ErrCrewNotFound
	})
	return agent.ID, err
}

// DeleteAgent takes it out of all channels. What it wrote stays.
func (r *CrewRepository) DeleteAgent(id string) (channels []string, err error) {
	err = r.inTx("delete agent", func(tx *sqlx.Tx) error {
		if err := tx.Select(&channels, `SELECT channel_id FROM crew_channel_agents WHERE agent_id = ?`, id); err != nil {
			return err
		}
		for _, query := range []string{
			`DELETE FROM crew_jobs WHERE agent_id = ?`, `DELETE FROM crew_channel_agents WHERE agent_id = ?`, `DELETE FROM crew_agents WHERE id = ?`,
		} {
			if _, err := tx.Exec(query, id); err != nil {
				return err
			}
		}
		return nil
	})
	return channels, err
}

const crewChannelAgentColumns = `x.channel_id, x.agent_id, x.mode, x.model_id, x.persona_text, x.persona_name, x.persona_avatar, x.auto_daily`

// ChannelAgents lists the agents that belong to a channel. Switched off ones are
// left out, and those that do not work on its server right now.
func (r *CrewRepository) ChannelAgents(channelID string) ([]models.CrewChannelAgent, error) {
	list := []models.CrewChannelAgent{}
	err := r.db.Select(&list, `SELECT `+crewChannelAgentColumns+` FROM crew_channel_agents x JOIN crew_agents g ON g.id = x.agent_id JOIN crew_channels c ON c.id = x.channel_id
		WHERE x.channel_id = ? AND g.active = TRUE AND `+crewWorksOn("c.server_id")+` ORDER BY x.added_at`, channelID)
	if err != nil {
		return nil, fmt.Errorf("crew channel agents: %w", err)
	}
	return list, nil
}

// PutChannelAgent brings an agent into a channel or changes how it takes part.
// The owner decides, joined says whether it is new there.
func (r *CrewRepository) PutChannelAgent(ownerID string, own models.CrewChannelAgent) (joined bool, err error) {
	err = r.inTx("put channel agent", func(tx *sqlx.Tx) error {
		channel, err := lockManaged(tx, own.ChannelID, ownerID)
		if err != nil {
			return err
		}
		var agent models.CrewAgent
		err = tx.Get(&agent, `SELECT `+crewAgentColumns+` FROM crew_agents g WHERE id = ? AND active = TRUE AND `+crewWorksOn("?"), own.AgentID, channel.ServerID)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrCrewNotFound
		}
		if err != nil {
			return err
		}
		// Somebody else's agent stays unknown
		if agent.OwnerID != "" && agent.OwnerID != ownerID {
			if err := belongs(tx, own.ChannelID, own.AgentID); err != nil {
				return err
			}
		}
		if own.ModelID != "" {
			offered, err := offeredOn(tx, channel.ServerID, own.ModelID)
			if err != nil {
				return err
			}
			if !offered {
				return ErrCrewBadModel
			}
		}
		if agent.PersonaLocked {
			own.PersonaText, own.PersonaName, own.PersonaAvatar = "", "", ""
		}
		here := []string{}
		if err := tx.Select(&here, `SELECT x.agent_id FROM crew_channel_agents x JOIN crew_agents g ON g.id = x.agent_id WHERE x.channel_id = ? AND `+crewWorksOn("?"), own.ChannelID, channel.ServerID); err != nil {
			return err
		}
		joined = !slices.Contains(here, own.AgentID)
		if joined && len(here) >= models.CrewMaxAgents {
			return ErrCrewTooManyHere
		}
		if _, err := tx.Exec(`INSERT INTO crew_channel_agents (channel_id, agent_id, mode, model_id, persona_text, persona_name, persona_avatar, added_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?)
			ON DUPLICATE KEY UPDATE mode = VALUES(mode), model_id = VALUES(model_id), persona_text = VALUES(persona_text),
				persona_name = VALUES(persona_name), persona_avatar = VALUES(persona_avatar)`,
			own.ChannelID, own.AgentID, own.Mode, own.ModelID, own.PersonaText, own.PersonaName, own.PersonaAvatar, time.Now()); err != nil {
			return err
		}
		if joined {
			return addSystem(tx, &channel, ownerID, models.CrewSystemAgentIn+agent.Name)
		}
		return nil
	})
	return joined, err
}

func (r *CrewRepository) RemoveChannelAgent(channelID, ownerID, agentID string) error {
	return r.inTx("remove channel agent", func(tx *sqlx.Tx) error {
		channel, err := lockManaged(tx, channelID, ownerID)
		if err != nil {
			return err
		}
		result, err := tx.Exec(`DELETE FROM crew_channel_agents WHERE channel_id = ? AND agent_id = ?`, channelID, agentID)
		if err != nil {
			return err
		}
		if n, err := result.RowsAffected(); err != nil || n == 0 {
			return err
		}
		if _, err := tx.Exec(`DELETE FROM crew_jobs WHERE channel_id = ? AND agent_id = ?`, channelID, agentID); err != nil {
			return err
		}
		var name string
		if err := tx.Get(&name, `SELECT name FROM crew_agents WHERE id = ?`, agentID); err != nil {
			return err
		}
		return addSystem(tx, &channel, ownerID, models.CrewSystemAgentOut+name)
	})
}

// SetAutoLimit is for the superadmin. A negative number returns to the limit of the agent.
func (r *CrewRepository) SetAutoLimit(channelID, agentID string, limit int) error {
	value := sql.NullInt64{Int64: int64(limit), Valid: limit >= 0}
	if _, err := r.db.Exec(`UPDATE crew_channel_agents SET auto_daily = ? WHERE channel_id = ? AND agent_id = ?`, value, channelID, agentID); err != nil {
		return fmt.Errorf("crew auto limit: %w", err)
	}
	return nil
}

// ---- Jobs

const crewJobColumns = `id, channel_id, agent_id, created_by, prompt, days, run_time, run_date, active, next_run, last_run, last_error, created_at`

// crewJobCounts: the agent works on the server of the channel right now. Others
// wait until it has changed its account back.
var crewJobCounts = `EXISTS (SELECT 1 FROM crew_agents g JOIN crew_channels c ON c.id = crew_jobs.channel_id WHERE g.id = crew_jobs.agent_id AND ` + crewWorksOn("c.server_id") + `)`

func (r *CrewRepository) Jobs(channelID string) ([]models.CrewJob, error) {
	jobs := []models.CrewJob{}
	if err := r.db.Select(&jobs, `SELECT `+crewJobColumns+` FROM crew_jobs WHERE channel_id = ? AND `+crewJobCounts+` ORDER BY created_at`, channelID); err != nil {
		return nil, fmt.Errorf("crew jobs: %w", err)
	}
	return jobs, nil
}

// SaveJob creates a job without an id, or changes the one with it. The agent
// has to belong to the channel.
func (r *CrewRepository) SaveJob(ownerID string, job models.CrewJob) (string, error) {
	err := r.inTx("save job", func(tx *sqlx.Tx) error {
		if _, err := lockManaged(tx, job.ChannelID, ownerID); err != nil {
			return err
		}
		var state struct {
			Here bool `db:"here"`
			Jobs int  `db:"jobs"`
		}
		if err := tx.Get(&state, `SELECT EXISTS (SELECT 1 FROM crew_channel_agents WHERE channel_id = ? AND agent_id = ?) AS here,
			(SELECT COUNT(*) FROM crew_jobs WHERE channel_id = ? AND `+crewJobCounts+`) AS jobs`, job.ChannelID, job.AgentID, job.ChannelID); err != nil {
			return err
		}
		if !state.Here {
			return ErrCrewNotFound
		}
		if job.ID == "" {
			if state.Jobs >= models.CrewMaxJobs {
				return ErrCrewTooManyHere
			}
			job.ID = uuid.New().String()
			_, err := tx.Exec(`INSERT INTO crew_jobs (id, channel_id, agent_id, created_by, prompt, days, run_time, run_date, active, next_run, created_at)
				VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, job.ID, job.ChannelID, job.AgentID, ownerID, job.Prompt, job.Days, job.RunTime, job.RunDate, job.Active, job.NextRun, time.Now())
			return err
		}
		_, err := tx.Exec(`UPDATE crew_jobs SET agent_id = ?, prompt = ?, days = ?, run_time = ?, run_date = ?, active = ?, next_run = ?, last_error = ''
			WHERE id = ? AND channel_id = ?`, job.AgentID, job.Prompt, job.Days, job.RunTime, job.RunDate, job.Active, job.NextRun, job.ID, job.ChannelID)
		return err
	})
	return job.ID, err
}

func (r *CrewRepository) DeleteJob(channelID, ownerID, jobID string) error {
	return r.inTx("delete job", func(tx *sqlx.Tx) error {
		if _, err := lockManaged(tx, channelID, ownerID); err != nil {
			return err
		}
		_, err := tx.Exec(`DELETE FROM crew_jobs WHERE id = ? AND channel_id = ?`, jobID, channelID)
		return err
	})
}

func (r *CrewRepository) DueJobs(now time.Time) ([]models.CrewJob, error) {
	jobs := []models.CrewJob{}
	if err := r.db.Select(&jobs, `SELECT `+crewJobColumns+` FROM crew_jobs WHERE active = TRUE AND next_run <= ? AND `+crewJobCounts+` ORDER BY next_run LIMIT 50`, now); err != nil {
		return nil, fmt.Errorf("crew due jobs: %w", err)
	}
	return jobs, nil
}

// AdvanceJob claims a due job by moving it to its next time. False means that
// it was changed or claimed meanwhile.
func (r *CrewRepository) AdvanceJob(job models.CrewJob, now time.Time) (bool, error) {
	var next models.NullTime
	next.Time, next.Valid = job.Next(now)
	result, err := r.db.Exec(`UPDATE crew_jobs SET next_run = ?, active = ?, last_run = ?, last_error = '' WHERE id = ? AND active = TRUE AND next_run = ?`,
		next, next.Valid, now, job.ID, job.NextRun)
	if err != nil {
		return false, fmt.Errorf("crew advance job: %w", err)
	}
	n, err := result.RowsAffected()
	return n > 0, err
}

func (r *CrewRepository) JobFailed(jobID, problem string) error {
	if jobID == "" {
		return nil
	}
	_, err := r.db.Exec(`UPDATE crew_jobs SET last_error = ? WHERE id = ?`, models.CrewPreview(problem, 250), jobID)
	return err
}

// ---- Pictures of agents

func (r *CrewRepository) SaveAvatar(id, mime string, data []byte, userID string) error {
	_, err := r.db.Exec(`INSERT IGNORE INTO crew_avatars (id, mime, data, created_by, created_at) VALUES (?, ?, ?, ?, ?)`, id, mime, data, userID, time.Now())
	if err != nil {
		return fmt.Errorf("crew save avatar: %w", err)
	}
	return nil
}

func (r *CrewRepository) Avatar(id string) (mime string, data []byte, err error) {
	var row struct {
		Mime string `db:"mime"`
		Data []byte `db:"data"`
	}
	err = r.db.Get(&row, `SELECT mime, data FROM crew_avatars WHERE id = ?`, id)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil, ErrCrewNotFound
	}
	if err != nil {
		return "", nil, fmt.Errorf("crew avatar: %w", err)
	}
	return row.Mime, row.Data, nil
}

// ---- Runs

// CrewRunLimits is what QueueRun checks before an agent may start.
type CrewRunLimits struct {
	Settings models.CrewSettings
	// PayerExempt: the superadmin only has the total budget
	PayerExempt bool
	// AutoDaily is the limit of the agent in this channel
	AutoDaily int
	// OthersChannel: the channel does not belong to the superadmin
	OthersChannel bool
}

const (
	crewMaxWaiting = 6 // runs at a time per channel
	// And per server with an account of its own: there the money of the
	// superadmin is no limit, the memory of the machine still is
	crewMaxServerWaiting = 8
)

// A run counts against the daily messages while it is under way and once it has
// written something. Reading along in silence does not.
const crewCounts = `autonomous = TRUE AND (status IN ('queued', 'running', 'stopped') OR (status = 'done' AND reply_id > 0))`

// QueueRun reserves the money and the message of a run, or says why not. The
// lock on the channel makes counting and entering one step. Accounts do not mix:
// what a server pays itself does not touch the budget of the superadmin, and the
// other way round.
func (r *CrewRepository) QueueRun(run models.CrewRun, limits CrewRunLimits, now time.Time) error {
	if limits.Settings.Paused {
		return ErrCrewPaused
	}
	day := models.CrewDay(now)
	// Two rows are locked, so every look has to be at the newest state
	return r.inServerTx("queue run", func(tx *sqlx.Tx) error {
		// The money is counted over all channels, so whoever pays is locked first.
		// With the lock of the channel alone, runs in several channels at once
		// each found the same money still there.
		if run.KeyServer == "" {
			var id int
			if err := tx.Get(&id, `SELECT id FROM crew_settings WHERE id = 1 FOR UPDATE`); err != nil {
				return err
			}
		} else {
			own, err := lockServerAI(tx, run.KeyServer)
			if err != nil {
				return err
			}
			if limits.Settings = own.Over(limits.Settings); own.Paused {
				return ErrCrewPaused
			}
		}
		if run.ChannelID != "" {
			if _, err := lockChannel(tx, run.ChannelID); err != nil {
				return err
			}
		}
		var spent struct {
			Total   float64 `db:"total"`
			Payer   float64 `db:"payer"`
			Waiting int     `db:"waiting"`
			Agent   int     `db:"agent"`
			Channel int     `db:"channel"`
			Server  int     `db:"server"`
		}
		err := tx.Get(&spent, `SELECT
				COALESCE(SUM(IF(key_server = ?, IF(status IN ('queued', 'running'), reserved, cost), 0)), 0) AS total,
				COALESCE(SUM(IF(key_server = ? AND payer = ?, IF(status IN ('queued', 'running'), reserved, cost), 0)), 0) AS payer,
				COALESCE(SUM(key_server = ? AND status IN ('queued', 'running')), 0) AS server,
				COALESCE(SUM(channel_id = ? AND status IN ('queued', 'running')), 0) AS waiting,
				COALESCE(SUM(channel_id = ? AND agent_id = ? AND `+crewCounts+`), 0) AS agent,
				COALESCE(SUM(channel_id = ? AND `+crewCounts+`), 0) AS channel
			FROM crew_runs WHERE day = ?`, run.KeyServer, run.KeyServer, run.Payer, run.KeyServer, run.ChannelID, run.ChannelID, run.AgentID, run.ChannelID, day)
		if err != nil {
			return err
		}
		switch {
		case spent.Total+run.Reserved > limits.Settings.DailyTotalUSD:
			return ErrCrewBudget
		case !limits.PayerExempt && spent.Payer+run.Reserved > limits.Settings.DailyUserUSD:
			return ErrCrewUserBudget
		case spent.Waiting >= crewMaxWaiting, run.KeyServer != "" && spent.Server >= crewMaxServerWaiting:
			return ErrCrewBusy
		case run.Autonomous && spent.Agent >= limits.AutoDaily:
			return ErrCrewAutoLimit
		case run.Autonomous && limits.OthersChannel && spent.Channel >= limits.Settings.OthersAutoDaily:
			return ErrCrewChannelLimit
		}
		_, err = tx.Exec(`INSERT INTO crew_runs (id, channel_id, agent_id, job_id, cause, asked_by, payer, message_id, autonomous, prompt, status, day, reserved, key_server, created_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, run.ID, run.ChannelID, run.AgentID, run.JobID, run.Trigger, run.AskedBy, run.Payer,
			run.MessageID, run.Autonomous, run.Prompt, models.CrewRunQueued, day, run.Reserved, run.KeyServer, now)
		return err
	})
}

func (r *CrewRepository) SetRunStatus(id, status string) error {
	if _, err := r.db.Exec(`UPDATE crew_runs SET status = ? WHERE id = ?`, status, id); err != nil {
		return fmt.Errorf("crew run status: %w", err)
	}
	return nil
}

// CrewRunResult is what a run came to.
type CrewRunResult struct {
	Status           string
	Cost             float64
	Model            string
	PromptTokens     int
	CompletionTokens int
	Searches         int
	ReplyID          int64
	Problem          string
}

func (r *CrewRepository) FinishRun(id string, result CrewRunResult) error {
	_, err := r.db.Exec(`UPDATE crew_runs SET status = ?, cost = ?, model = ?, prompt_tokens = ?, completion_tokens = ?, searches = ?, reply_id = ?, error = ?, finished_at = ? WHERE id = ?`,
		result.Status, result.Cost, result.Model, result.PromptTokens, result.CompletionTokens, result.Searches, result.ReplyID, models.CrewPreview(result.Problem, 250), time.Now(), id)
	if err != nil {
		return fmt.Errorf("crew finish run: %w", err)
	}
	return nil
}

const crewRunColumns = `id, channel_id, agent_id, job_id, cause, asked_by, payer, message_id, autonomous, prompt, status, reserved, key_server`

// OpenRuns returns what a restart interrupted, the recent ones to go on with.
// Older ones are given up: nobody waits for that answer any more.
func (r *CrewRepository) OpenRuns(since time.Time) ([]models.CrewRun, error) {
	if _, err := r.db.Exec(`UPDATE crew_runs SET status = 'failed', error = 'Neustart', finished_at = ? WHERE status IN ('queued', 'running') AND (created_at < ? OR cause IN ('try', 'voice'))`, time.Now(), since); err != nil {
		return nil, fmt.Errorf("crew open runs: %w", err)
	}
	runs := []models.CrewRun{}
	if err := r.db.Select(&runs, `SELECT `+crewRunColumns+` FROM crew_runs WHERE status IN ('queued', 'running') ORDER BY created_at`); err != nil {
		return nil, fmt.Errorf("crew open runs: %w", err)
	}
	return runs, nil
}

// AutoToday counts what the agents of a channel wrote on their own today, per agent.
func (r *CrewRepository) AutoToday(channelID string, now time.Time) (map[string]int, error) {
	rows := []struct {
		AgentID string `db:"agent_id"`
		Count   int    `db:"n"`
	}{}
	if err := r.db.Select(&rows, `SELECT agent_id, COUNT(*) AS n FROM crew_runs WHERE channel_id = ? AND day = ? AND `+crewCounts+` GROUP BY agent_id`, channelID, models.CrewDay(now)); err != nil {
		return nil, fmt.Errorf("crew auto today: %w", err)
	}
	counts := map[string]int{}
	for _, row := range rows {
		counts[row.AgentID] = row.Count
	}
	return counts, nil
}

// ListenedToday counts how often an agent only looked whether it has to say something.
func (r *CrewRepository) ListenedToday(channelID, agentID string, now time.Time) (int, error) {
	var n int
	err := r.db.Get(&n, `SELECT COUNT(*) FROM crew_runs WHERE channel_id = ? AND agent_id = ? AND day = ? AND status = 'silent'`, channelID, agentID, models.CrewDay(now))
	if err != nil {
		return 0, fmt.Errorf("crew listened today: %w", err)
	}
	return n, nil
}

// AgentOf returns the agent that wrote a message, empty if it was a person.
func (r *CrewRepository) AgentOf(messageID int64) (string, error) {
	var id string
	err := r.db.Get(&id, `SELECT author_id FROM crew_messages WHERE id = ? AND author_kind = 'agent'`, messageID)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return "", fmt.Errorf("crew agent of message: %w", err)
	}
	return id, nil
}

// AgentsInARow counts the messages of agents since a person last wrote.
func (r *CrewRepository) AgentsInARow(channelID string) (int, error) {
	kinds := []string{}
	if err := r.db.Select(&kinds, `SELECT author_kind FROM crew_messages WHERE channel_id = ? AND deleted_at IS NULL AND author_kind <> 'system' ORDER BY id DESC LIMIT ?`, channelID, models.CrewChainMax+1); err != nil {
		return 0, fmt.Errorf("crew agents in a row: %w", err)
	}
	for i, kind := range kinds {
		if kind != models.CrewAuthorAgent {
			return i, nil
		}
	}
	return len(kinds), nil
}

// CrewContext is what an agent reads before it answers, oldest message first.
func (r *CrewRepository) CrewContext(channelID string, limit int) (models.CrewChannel, []models.CrewMessage, error) {
	access, err := r.Whole(channelID)
	if err != nil {
		return models.CrewChannel{}, nil, err
	}
	// Not the history that only the old members may read: the agent would tell it to everybody
	access.VisibleFrom = access.Channel.PublicFrom
	messages, _, err := r.older(access, 0)
	if err != nil {
		return access.Channel, nil, fmt.Errorf("crew context: %w", err)
	}
	messages = slices.DeleteFunc(messages, func(m models.CrewMessage) bool { return m.AuthorKind == models.CrewAuthorSystem })
	messages = messages[:min(limit, len(messages))]
	slices.Reverse(messages)
	if err := r.fillIn(messages, access.VisibleFrom); err != nil {
		return access.Channel, nil, fmt.Errorf("crew context: %w", err)
	}
	return access.Channel, messages, nil
}

// CrewAnswer is a message an agent has written.
type CrewAnswer struct {
	Run     models.CrewRun
	Label   string
	Avatar  string
	Body    string
	Sources models.CrewSources
	Notes   models.CrewNotes
	ReplyTo int64
}

// SendAsAgent stores the answer. The run is its client id: a run that is
// repeated after a restart cannot write twice.
func (r *CrewRepository) SendAsAgent(answer CrewAnswer) (CrewSent, error) {
	sent := CrewSent{Fresh: true}
	var id int64
	err := r.inTx("send as agent", func(tx *sqlx.Tx) error {
		channel, err := lockChannel(tx, answer.Run.ChannelID)
		if err != nil {
			return err
		}
		if channel.Kind == models.CrewKindDirect {
			return ErrCrewForbidden // asked before agents left the conversations between two
		}
		if err := tx.Select(&sent.Members, crewReadersQuery, channel.ID); err != nil {
			return err
		}
		var replyTo sql.NullInt64
		// Right below the question the quote would only repeat it
		if answer.ReplyTo > 0 && answer.ReplyTo != channel.LastMessageID && answer.Run.Trigger == models.CrewTriggerMention {
			err := tx.Get(&replyTo, `SELECT id FROM crew_messages WHERE id = ? AND channel_id = ? AND deleted_at IS NULL`, answer.ReplyTo, channel.ID)
			if err != nil && !errors.Is(err, sql.ErrNoRows) {
				return err
			}
		}
		channel.Rev++
		now := time.Now()
		result, err := tx.Exec(`INSERT INTO crew_messages (channel_id, author_id, author_kind, author_label, author_avatar, sources, notes, client_id, body, reply_to, rev, created_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, channel.ID, answer.Run.AgentID, models.CrewAuthorAgent, answer.Label, answer.Avatar, answer.Sources.JSON(), answer.Notes.JSON(),
			answer.Run.ID, answer.Body, replyTo, channel.Rev, now)
		if err != nil {
			return err
		}
		if id, err = result.LastInsertId(); err != nil {
			return err
		}
		sent.Mentioned = mentionedReaders(answer.Body, sent.Members, "", nil)
		if err := saveMentions(tx, channel.ID, id, sent.Mentioned); err != nil {
			return err
		}
		channel.LastMessageID = id
		sent.Channel = channel
		_, err = tx.Exec(`UPDATE crew_channels SET rev = ?, last_message_id = ?, last_message_at = ? WHERE id = ?`, channel.Rev, id, now, channel.ID)
		return err
	})
	if errors.Is(crewNameTaken(err), ErrCrewNameTaken) {
		sent.Fresh = false
		if err := r.db.Get(&id, `SELECT id FROM crew_messages WHERE author_id = ? AND client_id = ?`, answer.Run.AgentID, answer.Run.ID); err != nil {
			return CrewSent{}, fmt.Errorf("crew send as agent again: %w", err)
		}
	} else if err != nil {
		return CrewSent{}, err
	}
	if sent.Message, err = r.message(id); err != nil {
		return CrewSent{}, fmt.Errorf("crew agent message: %w", err)
	}
	return sent, nil
}

// ---- Overview for the superadmin

// CrewSpendWords are labels of CrewSpend that are no name somebody has given.
var CrewSpendWords = []string{
	i18n.Mark("Gelöschter Agent"), i18n.Mark("Gelöschtes Konto"), i18n.Mark("Gelöschter Kanal"), i18n.Mark("Direktnachricht"),
	i18n.Mark("Private Kanäle und Direktnachrichten ohne dich"), i18n.Mark("Private Kanäle ohne dich"), i18n.Mark("Eigene Agenten von Mitgliedern"),
}

// CrewSpend is a line of the overview of costs.
type CrewSpend struct {
	Key      string  `json:"key" db:"k"`
	Label    string  `json:"label" db:"label"`
	Runs     int     `json:"runs" db:"runs"`
	Messages int     `json:"messages" db:"messages"`
	Searches int     `json:"searches" db:"searches"`
	Cost     float64 `json:"cost" db:"cost"`
}

// Spend sums up what the superadmin has paid since a day, by agent, payer, channel or day.
// Private channels the superadmin is not in have no names there.
func (r *CrewRepository) Spend(userID, by, since string) ([]CrewSpend, error) {
	list, err := r.spend(by, since, "")
	if err != nil || by != "channel" {
		return list, err
	}
	return r.withoutPrivate(list, userID, "Private Kanäle und Direktnachrichten ohne dich")
}

func (r *CrewRepository) withoutPrivate(list []CrewSpend, userID, label string) ([]CrewSpend, error) {
	var hidden []string
	if err := r.db.Select(&hidden, `SELECT c.id FROM crew_channels c WHERE c.is_public = FALSE
		AND NOT EXISTS (SELECT 1 FROM crew_members m WHERE m.channel_id = c.id AND m.user_id = ?)`, userID); err != nil {
		return nil, fmt.Errorf("crew spend: %w", err)
	}
	return foldSpend(list, hidden, label), nil
}

// spend counts for one account: that of a server, or without one the superadmin's.
func (r *CrewRepository) spend(by, since, keyServer string) ([]CrewSpend, error) {
	group, ok := map[string][2]string{
		"agent":   {"x.agent_id", "COALESCE((SELECT name FROM crew_agents a WHERE a.id = x.agent_id), 'Gelöschter Agent')"},
		"payer":   {"x.payer", "COALESCE((SELECT username FROM users u WHERE u.id = x.payer), 'Gelöschtes Konto')"},
		"channel": {"x.channel_id", "COALESCE((SELECT IF(c.kind = 'direct', 'Direktnachricht', CONCAT(c.name, COALESCE(CONCAT(' · ', s.name), ''))) FROM crew_channels c LEFT JOIN crew_servers s ON s.id = c.server_id WHERE c.id = x.channel_id), 'Gelöschter Kanal')"},
		"day":     {"x.day", "DATE_FORMAT(x.day, '%Y-%m-%d')"},
	}[by]
	if !ok {
		return nil, fmt.Errorf("crew spend: unknown group %q", by)
	}
	order := "cost DESC, k"
	if by == "day" {
		order = "k"
	}
	list := []CrewSpend{}
	err := r.db.Select(&list, `SELECT CAST(`+group[0]+` AS CHAR) AS k, `+group[1]+` AS label, COUNT(*) AS runs, COALESCE(SUM(x.reply_id > 0), 0) AS messages,
			COALESCE(SUM(x.searches), 0) AS searches, COALESCE(SUM(x.cost), 0) AS cost
		FROM crew_runs x WHERE x.day >= ? AND x.key_server = ? GROUP BY `+group[0]+` ORDER BY `+order+` LIMIT 60`, since, keyServer)
	if err != nil {
		return nil, fmt.Errorf("crew spend: %w", err)
	}
	return list, nil
}

// CrewLimitRow is an agent in a channel, as the superadmin sets its limit.
type CrewLimitRow struct {
	ChannelID   string        `json:"channel_id" db:"channel_id"`
	ChannelName string        `json:"channel_name" db:"channel_name"`
	OwnerID     string        `json:"owner_id" db:"owner_id"`
	OwnerName   string        `json:"owner_name" db:"owner_name"`
	AgentID     string        `json:"agent_id" db:"agent_id"`
	AgentName   string        `json:"agent_name" db:"agent_name"`
	Mode        string        `json:"mode" db:"mode"`
	Default     int           `json:"default" db:"standard"`
	Own         sql.NullInt64 `json:"-" db:"own"`
	Limit       *int64        `json:"limit" db:"-"`
	Today       int           `json:"today" db:"today"`
}

// CrewPrivateChannel stands for the name of a private channel the superadmin is not in.
var CrewPrivateChannel = i18n.Mark("Privater Kanal")

// LimitRows leaves out the names of private channels the superadmin is not in.
func (r *CrewRepository) LimitRows(userID string, now time.Time) ([]CrewLimitRow, error) {
	rows := []CrewLimitRow{}
	err := r.db.Select(&rows, `SELECT x.channel_id, CONCAT(IF(c.is_public OR EXISTS (SELECT 1 FROM crew_members m WHERE m.channel_id = c.id AND m.user_id = ?), c.name, ?),
			COALESCE(CONCAT(' · ', s.name), '')) AS channel_name, c.owner_id, COALESCE(u.username, '') AS owner_name, x.agent_id, g.name AS agent_name,
			x.mode, g.auto_daily AS standard, x.auto_daily AS own,
			(SELECT COUNT(*) FROM crew_runs WHERE channel_id = x.channel_id AND agent_id = x.agent_id AND day = ? AND `+crewCounts+`) AS today
		FROM crew_channel_agents x JOIN crew_channels c ON c.id = x.channel_id JOIN crew_agents g ON g.id = x.agent_id LEFT JOIN crew_servers s ON s.id = c.server_id LEFT JOIN users u ON u.id = c.owner_id
		WHERE c.server_id NOT IN (SELECT server_id FROM crew_server_ai) AND `+crewWorksOn("c.server_id")+`
		ORDER BY s.name, channel_name, g.name`, userID, CrewPrivateChannel, models.CrewDay(now))
	if err != nil {
		return nil, fmt.Errorf("crew limits: %w", err)
	}
	for i := range rows {
		if rows[i].Own.Valid {
			rows[i].Limit = &rows[i].Own.Int64
		}
	}
	return rows, nil
}
