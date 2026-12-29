package services

import (
	"context"
	"errors"
	"log"
	"time"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
)

// Whose OpenRouter account an agent works on. A server either uses what the
// superadmin offers, or its owner has left a key: then everything there is asked
// and paid with that key. There is no way from one to the other. If the key of a
// server fails, its agents say so and stay silent, they never go on at the
// expense of the superadmin.

const (
	// Agents at work at the same time on accounts of their own, all servers
	// together and one of them. They have their own places, so a busy server
	// never makes the others wait.
	crewGuestWorkers  = 4
	crewServerWorkers = 2
)

var (
	ErrCrewOwnKeysOff = errors.New("crew: accounts of servers are switched off")
	ErrCrewKeyBroken  = errors.New("crew: the key of the server cannot be read")
	// ErrCrewAccountMoved: the server has changed its account since the question
	ErrCrewAccountMoved = errors.New("crew: the account of the server has changed")
)

// crewAccount pays for the agents of a channel and sets their limits.
type crewAccount struct {
	// server is empty for the account of the superadmin
	server string
	owner  string
	// key is empty for the one from the environment
	key      string
	preset   string
	settings models.CrewSettings
}

// model is what an agent works with on this account.
func (a crewAccount) model(agent models.CrewAgent, own *models.CrewChannelAgent, spoken bool, list []models.CrewModel) (model models.CrewModel, fallback string, internet, ok bool) {
	if a.server == "" {
		return models.CrewModelFor(agent, own, spoken, list, a.settings)
	}
	return models.CrewModelOnServer(agent, own, spoken, list, a.settings, a.preset, models.CrewDay(time.Now()))
}

func (a crewAccount) via() LLMVia { return LLMVia{Key: a.key, ZDROnly: a.settings.ZDROnly} }

// crewOwnError marks what went wrong on the account of a server: other people
// can do something about it than on the one of the superadmin.
type crewOwnError struct{ err error }

func (e *crewOwnError) Error() string { return "own account: " + e.err.Error() }
func (e *crewOwnError) Unwrap() error { return e.err }

// fail marks an error if the account belongs to a server.
func (a crewAccount) fail(err error) error {
	if err == nil || a.server == "" {
		return err
	}
	return &crewOwnError{err}
}

// CrewRefused: OpenRouter does not want the key of a server any more, or there
// is no money left. Only its owner can change that.
func CrewRefused(err error) bool {
	var own *crewOwnError
	var llm *LLMError
	return errors.As(err, &own) && errors.As(err, &llm) && (llm.Status == 401 || llm.Status == 402 || llm.Status == 403)
}

// models is what the agents on an account can work with.
func (e *CrewEngine) models(account crewAccount) ([]models.CrewModel, error) {
	if account.server == "" {
		return e.repo.Models()
	}
	return e.repo.ServerModels(account.server)
}

// SetVault lets servers have keys of their own.
func (e *CrewEngine) SetVault(vault *CrewVault) { e.vault = vault }

// account finds out who pays on a server, without one it is the superadmin.
func (e *CrewEngine) account(serverID string) (crewAccount, error) {
	settings, err := e.repo.Settings()
	if err != nil {
		return crewAccount{}, err
	}
	if serverID != "" {
		own, sealed, err := e.repo.ServerAI(serverID)
		if err == nil {
			return e.ownAccount(own, sealed, settings)
		}
		if !errors.Is(err, repository.ErrCrewNoAccount) {
			return crewAccount{}, err
		}
	}
	if !e.llm.Ready() {
		return crewAccount{}, ErrLLMNoKey
	}
	return crewAccount{settings: settings}, nil
}

func (e *CrewEngine) ownAccount(own models.CrewServerAI, sealed string, settings models.CrewSettings) (crewAccount, error) {
	// The emergency brake of the superadmin holds everywhere
	if settings.Paused {
		return crewAccount{}, repository.ErrCrewPaused
	}
	if !settings.OwnKeys {
		return crewAccount{}, ErrCrewOwnKeysOff
	}
	key, err := e.vault.Open(own.ServerID, own.OwnerID, sealed)
	if err != nil {
		log.Printf("crew server %s: %v", own.ServerID, err)
		return crewAccount{}, ErrCrewKeyBroken
	}
	return crewAccount{server: own.ServerID, owner: own.OwnerID, key: key, preset: own.Preset, settings: own.Over(settings)}, nil
}

// accountFor also asks whether the owner of the key may see what is written there.
func (e *CrewEngine) accountFor(channel models.CrewChannel) (crewAccount, error) {
	account, err := e.account(channel.ServerID)
	if err != nil || account.server == "" {
		return account, err
	}
	may, err := e.repo.KeyMayRead(channel.ID, account.owner)
	if err == nil && !may {
		err = repository.ErrCrewKeyUnread
	}
	return account, err
}

// exempt: whoever pays for everything only has the total budget. On the account
// of a server the superadmin is a member like the others.
func (e *CrewEngine) exempt(account crewAccount, userID string) bool {
	if account.server != "" {
		return userID == account.owner
	}
	return e.superadmin(userID)
}

// place waits for one of the places at work. A server first needs one of its
// own, so those that wait for it do not hold up other servers.
func (e *CrewEngine) place(ctx context.Context, serverID string) (leave func(), err error) {
	queues := []chan struct{}{e.slots}
	if serverID != "" {
		e.mu.Lock()
		own := e.serverSlots[serverID]
		if own == nil {
			own = make(chan struct{}, crewServerWorkers)
			e.serverSlots[serverID] = own
		}
		e.mu.Unlock()
		queues = []chan struct{}{own, e.guests}
	}
	taken := 0
	leave = func() {
		for _, queue := range queues[:taken] {
			<-queue
		}
	}
	for _, queue := range queues {
		select {
		case queue <- struct{}{}:
			taken++
		case <-ctx.Done():
			leave()
			return nil, ctx.Err()
		}
	}
	return leave, nil
}

// StopServer ends what runs on the account of a server.
func (e *CrewEngine) StopServer(serverID string) {
	e.mu.Lock()
	defer e.mu.Unlock()
	// Whoever is still at work keeps the old places
	delete(e.serverSlots, serverID)
	for _, w := range e.work {
		if serverID != "" && w.run.KeyServer == serverID {
			w.stopped = true
			w.cancel()
		}
	}
}

// AccountChecked ends what runs on an account the server no longer has. The
// handler calls it after everything that may have changed the owner.
func (e *CrewEngine) AccountChecked(serverID string) {
	if _, _, err := e.repo.ServerAI(serverID); errors.Is(err, repository.ErrCrewNoAccount) {
		e.StopServer(serverID)
	} else if err != nil {
		log.Printf("crew: %v", err)
	}
}
