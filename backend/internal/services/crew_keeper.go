package services

import (
	"context"
	"fmt"
	"io"
	"log"
	"os"
	"time"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
	"fulmio/backend/internal/safe"
)

const (
	crewUnsentKeep  = 24 * time.Hour // uploaded, but the message was never sent
	crewKeeperTick  = 5 * time.Minute
	crewKeeperRound = time.Hour
	crewTrashBatch  = 100
	crewFileTime    = 5 * time.Minute // for one file to be deleted or moved
)

// crewFileStore is where files lie (storage.CrewStore).
type crewFileStore interface {
	Key(channelID string) string
	Before() string
	Put(ctx context.Context, key, mime string, size int64, body io.Reader) error
	Get(ctx context.Context, key string) (io.ReadCloser, error)
	Delete(ctx context.Context, key string) error
}

// crewFileList knows about them (repository.CrewRepository).
type crewFileList interface {
	DueTrash(now time.Time, limit int) ([]repository.CrewTrashed, error)
	TrashDone(key string) error
	TrashLater(file repository.CrewTrashed, now time.Time) error
	SweepImages(before time.Time) error
	SweepPasses(now time.Time) error
	ExpireFiles(now time.Time) ([]string, error)
	FilesUnder(folder, after string, limit int) ([]models.CrewImage, error)
	ExpectFile(key string) error
	MoveFile(file models.CrewImage, key string) (bool, error)
}

// CrewKeeper looks after the files of Crew: it lets go of what a channel does
// not want to keep any longer, forgets codes for devices nobody has used, deletes for good what is on the list, and moves
// older files into the bucket of Crew. One after the other, memory is small.
type CrewKeeper struct {
	files   crewFileList
	store   crewFileStore
	changed func(channelID string)
	wake    chan struct{}
	round   time.Time // when the last full round was
}

// NewCrewKeeper: changed tells a channel that messages in it look different now.
func NewCrewKeeper(files crewFileList, store crewFileStore, changed func(channelID string)) *CrewKeeper {
	return &CrewKeeper{files: files, store: store, changed: changed, wake: make(chan struct{}, 1)}
}

// Wake has the list worked off now, after somebody has deleted something.
func (k *CrewKeeper) Wake() {
	if k == nil {
		return
	}
	select {
	case k.wake <- struct{}{}:
	default:
	}
}

func (k *CrewKeeper) Start(ctx context.Context) {
	safe.Go("crew files", func() {
		ticker := time.NewTicker(crewKeeperTick)
		defer ticker.Stop()
		for {
			safe.Func("crew files", func() { k.look(ctx, time.Now()) })
			select {
			case <-ctx.Done():
				return
			case <-k.wake:
			case <-ticker.C:
			}
		}
	})
}

func (k *CrewKeeper) look(ctx context.Context, now time.Time) {
	if now.Sub(k.round) >= crewKeeperRound {
		k.round = now
		if err := k.files.SweepImages(now.Add(-crewUnsentKeep)); err != nil {
			log.Printf("crew: %v", err)
		}
		if err := k.files.SweepPasses(now); err != nil {
			log.Printf("crew: %v", err)
		}
		channels, err := k.files.ExpireFiles(now)
		if err != nil {
			log.Printf("crew: %v", err)
		}
		for _, id := range channels {
			k.changed(id)
		}
		k.moveAll(ctx)
	}
	k.empty(ctx)
}

// empty deletes everything that is due. What does not work comes later again.
func (k *CrewKeeper) empty(ctx context.Context) {
	for ctx.Err() == nil {
		due, err := k.files.DueTrash(time.Now(), crewTrashBatch)
		if err != nil {
			log.Printf("crew: %v", err)
			return
		}
		for _, file := range due {
			if ctx.Err() != nil {
				return
			}
			err := k.delete(ctx, file.Key)
			if err == nil {
				err = k.files.TrashDone(file.Key)
			} else if ctx.Err() == nil {
				log.Printf("crew: file not deleted, next try later: %v", err)
				err = k.files.TrashLater(file, time.Now())
			}
			if err != nil {
				// Without the database the same ones would come again and again
				log.Printf("crew: %v", err)
				return
			}
		}
		if len(due) < crewTrashBatch {
			return
		}
	}
}

func (k *CrewKeeper) delete(ctx context.Context, key string) error {
	ctx, cancel := context.WithTimeout(ctx, crewFileTime)
	defer cancel()
	return k.store.Delete(ctx, key)
}

// moveAll brings files over that were stored before Crew had its own bucket.
func (k *CrewKeeper) moveAll(ctx context.Context) {
	folder := k.store.Before()
	if folder == "" {
		return
	}
	after, moved := "", 0
	for ctx.Err() == nil {
		files, err := k.files.FilesUnder(folder, after, crewTrashBatch)
		if err != nil {
			log.Printf("crew: %v", err)
			return
		}
		for _, file := range files {
			if ctx.Err() != nil {
				return
			}
			after = file.ID
			if err := k.move(ctx, file); err != nil {
				log.Printf("crew: file not moved, next try in an hour: %v", err)
				continue
			}
			moved++
		}
		if len(files) < crewTrashBatch {
			break
		}
	}
	if moved > 0 {
		log.Printf("[Crew] moved %d files into the own bucket", moved)
	}
}

func (k *CrewKeeper) move(ctx context.Context, file models.CrewImage) error {
	ctx, cancel := context.WithTimeout(ctx, crewFileTime)
	defer cancel()
	body, err := k.store.Get(ctx, file.StorageKey)
	if err != nil {
		return err
	}
	defer body.Close()
	// By way of the disk, like every upload
	disk, err := os.CreateTemp("", "crew-*")
	if err != nil {
		return err
	}
	defer os.Remove(disk.Name())
	defer disk.Close()
	size, err := io.Copy(disk, body)
	if err != nil {
		return err
	}
	if size != file.Size {
		return fmt.Errorf("file %s has %d bytes instead of %d", file.ID, size, file.Size)
	}
	if _, err := disk.Seek(0, io.SeekStart); err != nil {
		return err
	}
	key := k.store.Key(file.ChannelID)
	if err := k.files.ExpectFile(key); err != nil {
		return err
	}
	if err := k.store.Put(ctx, key, file.Mime, size, disk); err != nil {
		return err
	}
	_, err = k.files.MoveFile(file, key)
	return err
}
