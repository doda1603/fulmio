package services

import (
	"context"
	"errors"
	"io"
	"slices"
	"strings"
	"testing"
	"time"

	"fulmio/backend/internal/models"
	"fulmio/backend/internal/repository"
)

// crewShelf stands in for the database and the bucket.
type crewShelf struct {
	files   []models.CrewImage
	trash   map[string]int // key → tries
	later   []string
	bucket  map[string]string
	broken  map[string]bool // cannot be deleted
	expired []string
	sweeps  int
	keys    int
	before  string
	taken   bool // somebody else was faster to move
}

func (s *crewShelf) DueTrash(time.Time, int) ([]repository.CrewTrashed, error) {
	due := []repository.CrewTrashed{}
	for key, tries := range s.trash {
		if !slices.Contains(s.later, key) {
			due = append(due, repository.CrewTrashed{Key: key, Tries: tries})
		}
	}
	return due, nil
}
func (s *crewShelf) TrashDone(key string) error { delete(s.trash, key); return nil }
func (s *crewShelf) TrashLater(file repository.CrewTrashed, _ time.Time) error {
	s.trash[file.Key]++
	s.later = append(s.later, file.Key)
	return nil
}
func (s *crewShelf) SweepImages(time.Time) error             { s.sweeps++; return nil }
func (s *crewShelf) ExpireFiles(time.Time) ([]string, error) { return s.expired, nil }
func (s *crewShelf) ExpectFile(key string) error {
	s.trash[key] = 0
	s.later = append(s.later, key)
	return nil
}
func (s *crewShelf) FilesUnder(folder, after string, limit int) ([]models.CrewImage, error) {
	list := []models.CrewImage{}
	for _, file := range s.files {
		if strings.HasPrefix(file.StorageKey, folder) && file.ID > after && len(list) < limit {
			list = append(list, file)
		}
	}
	return list, nil
}
func (s *crewShelf) MoveFile(file models.CrewImage, key string) (bool, error) {
	if s.taken {
		return false, nil
	}
	for i := range s.files {
		if s.files[i].ID == file.ID {
			s.files[i].StorageKey = key
		}
	}
	delete(s.trash, key)
	s.trash[file.StorageKey] = 0
	s.later = append(s.later, file.StorageKey)
	return true, nil
}

func (s *crewShelf) SweepPasses(time.Time) error { return nil }

func (s *crewShelf) Before() string { return s.before }
func (s *crewShelf) Key(channelID string) string {
	s.keys++
	return "files/" + channelID + "/" + string(rune('a'+s.keys-1))
}
func (s *crewShelf) Put(_ context.Context, key, _ string, _ int64, body io.Reader) error {
	data, err := io.ReadAll(body)
	s.bucket[key] = string(data)
	return err
}
func (s *crewShelf) Get(_ context.Context, key string) (io.ReadCloser, error) {
	data, ok := s.bucket[key]
	if !ok {
		return nil, errors.New("no such file")
	}
	return io.NopCloser(strings.NewReader(data)), nil
}
func (s *crewShelf) Delete(_ context.Context, key string) error {
	if s.broken[key] {
		return errors.New("bucket does not answer")
	}
	delete(s.bucket, key)
	return nil
}

func TestCrewKeeperDeletes(t *testing.T) {
	s := &crewShelf{bucket: map[string]string{"crew/a": "1", "crew/b": "2"}, trash: map[string]int{"crew/a": 0, "crew/b": 0}, broken: map[string]bool{"crew/b": true}, expired: []string{"kanal"}}
	told := []string{}
	keeper := NewCrewKeeper(s, s, func(id string) { told = append(told, id) })
	now := time.Now()
	keeper.look(t.Context(), now)
	if len(s.bucket) != 1 || s.trash["crew/b"] != 1 || len(s.trash) != 1 {
		t.Errorf("one has to go, the other to wait: %v %v", s.bucket, s.trash)
	}
	if !slices.Equal(told, []string{"kanal"}) || s.sweeps != 1 {
		t.Errorf("the channel does not hear of it: %v %d", told, s.sweeps)
	}
	// The bucket answers again. Deleting does not wait for the next full round.
	s.broken, s.later = nil, nil
	keeper.look(t.Context(), now.Add(crewKeeperTick))
	if len(s.bucket) != 0 || len(s.trash) != 0 || s.sweeps != 1 {
		t.Errorf("%v %v %d", s.bucket, s.trash, s.sweeps)
	}
	keeper.look(t.Context(), now.Add(crewKeeperRound))
	if s.sweeps != 2 {
		t.Error("no round after an hour")
	}
	var none *CrewKeeper
	none.Wake() // without a storage
	keeper.Wake()
	keeper.Wake() // does not block while nobody listens
}

func TestCrewKeeperMoves(t *testing.T) {
	file := func(id, content string) models.CrewImage {
		return models.CrewImage{ID: id, ChannelID: "k", StorageKey: "crew/k/" + id, Size: int64(len(content))}
	}
	shelf := func() *crewShelf {
		return &crewShelf{before: "crew/", trash: map[string]int{}, files: []models.CrewImage{file("1", "eins"), file("2", "zwei"), file("3", "drei!")},
			bucket: map[string]string{"crew/k/1": "eins", "crew/k/2": "zw", "crew/k/3": "drei!"}}
	}
	s := shelf()
	keeper := NewCrewKeeper(s, s, func(string) {})
	keeper.look(t.Context(), time.Now())
	if s.bucket[s.files[0].StorageKey] != "eins" || s.files[0].StorageKey != "files/k/a" || s.bucket[s.files[2].StorageKey] != "drei!" || s.files[2].StorageKey == "crew/k/3" {
		t.Errorf("%+v %v", s.files, s.bucket)
	}
	// Half a file is no copy, the original stays
	if s.files[1].StorageKey != "crew/k/2" {
		t.Errorf("%+v", s.files[1])
	}
	if _, listed := s.trash["crew/k/1"]; !listed || len(s.trash) != 2 {
		t.Errorf("the originals have to go, and only they: %v", s.trash)
	}

	s = shelf()
	s.taken = true
	NewCrewKeeper(s, s, func(string) {}).look(t.Context(), time.Now())
	if _, listed := s.trash["files/k/a"]; !listed || s.files[0].StorageKey != "crew/k/1" {
		t.Errorf("a copy nobody needs stays: %v", s.trash)
	}

	s = shelf()
	s.before = ""
	NewCrewKeeper(s, s, func(string) {}).look(t.Context(), time.Now())
	if s.keys != 0 {
		t.Error("moves without a bucket to move to")
	}
}
