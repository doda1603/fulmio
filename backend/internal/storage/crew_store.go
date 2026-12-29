package storage

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/aws/aws-sdk-go-v2/service/s3/types"
	"github.com/google/uuid"
)

// The folder says in which bucket a file of Crew lies: its own private one, or
// the older one (S3Storage), where everything was before December 28, 2026.
// Anybody can read that one who knows an address, so no key ever leaves the server.
const (
	crewOwnFolder    = "files/"
	crewSharedFolder = "crew/"
)

type crewBucket struct {
	client   *s3.Client
	endpoint string
	name     string
	encrypt  bool
}

// CrewStore holds the pictures and files of Crew.
type CrewStore struct {
	own    *crewBucket // nil until it is set up
	shared *crewBucket // nil without the older bucket
}

// NewCrewStore reads
//
//	CREW_S3_BUCKET            – private bucket, only for Crew
//	CREW_S3_ACCESS_KEY_ID     – key that may use only this bucket
//	CREW_S3_SECRET_ACCESS_KEY
//	CREW_S3_ENDPOINT, CREW_S3_REGION – only if they differ from S3_ENDPOINT and S3_REGION
//
// Without them files go to the older bucket. The error then says what is
// missing, the store works all the same. It is nil if there is no storage at all.
func NewCrewStore(shared *S3Storage) (*CrewStore, error) {
	store := &CrewStore{}
	if shared != nil {
		store.shared = &crewBucket{client: shared.client, endpoint: os.Getenv("S3_ENDPOINT"), name: shared.bucket}
	}
	env := func(name string) string {
		if value := os.Getenv("CREW_" + name); value != "" {
			return value
		}
		return os.Getenv(name)
	}
	bucket, key, secret := os.Getenv("CREW_S3_BUCKET"), os.Getenv("CREW_S3_ACCESS_KEY_ID"), os.Getenv("CREW_S3_SECRET_ACCESS_KEY")
	endpoint, region := env("S3_ENDPOINT"), env("S3_REGION")
	var err error
	switch {
	case bucket == "" && key == "" && secret == "":
		err = errors.New("CREW_S3_BUCKET not set, files of Crew lie in the older bucket, which can be read publicly")
	case bucket == "" || key == "" || secret == "" || endpoint == "":
		err = errors.New("CREW_S3_BUCKET, CREW_S3_ACCESS_KEY_ID, CREW_S3_SECRET_ACCESS_KEY and an endpoint are needed together")
	default:
		if region == "" {
			region = "auto"
		}
		store.own = &crewBucket{endpoint: endpoint, name: bucket, encrypt: true, client: s3.New(s3.Options{
			BaseEndpoint: aws.String(endpoint), Region: region, UsePathStyle: true,
			Credentials: credentials.NewStaticCredentialsProvider(key, secret, ""),
		})}
	}
	if store.own == nil && store.shared == nil {
		if bucket == "" {
			err = errors.New("no storage is set, so nobody can upload files")
		}
		return nil, err
	}
	return store, err
}

// Own says whether Crew has a bucket of its own.
func (s *CrewStore) Own() bool { return s.own != nil }

// Before is the folder of files that still have to move, empty if there are none.
func (s *CrewStore) Before() string {
	if s.own == nil || s.shared == nil {
		return ""
	}
	return crewSharedFolder
}

// Key makes a new place for a file. Never the same one twice, also not for a
// file that moves: whoever comes second would delete what the first has stored.
func (s *CrewStore) Key(channelID string) string {
	folder := crewSharedFolder
	if s.own != nil {
		folder = crewOwnFolder
	}
	return folder + channelID + "/" + uuid.New().String()
}

func (s *CrewStore) bucketOf(key string) (*crewBucket, error) {
	var bucket *crewBucket
	switch {
	case strings.Contains(key, ".."):
	case strings.HasPrefix(key, crewOwnFolder):
		bucket = s.own
	case strings.HasPrefix(key, crewSharedFolder):
		bucket = s.shared
	default:
		return nil, fmt.Errorf("s3: not a file of crew: %q", key)
	}
	if bucket == nil {
		return nil, fmt.Errorf("s3: no bucket for %q", key)
	}
	return bucket, nil
}

func (s *CrewStore) Put(ctx context.Context, key, mime string, size int64, body io.Reader) error {
	bucket, err := s.bucketOf(key)
	if err != nil {
		return err
	}
	input := &s3.PutObjectInput{Bucket: &bucket.name, Key: &key, Body: body, ContentType: &mime, ContentLength: &size}
	if bucket.encrypt {
		input.ServerSideEncryption = types.ServerSideEncryptionAes256
	}
	if _, err := bucket.client.PutObject(ctx, input); err != nil {
		return fmt.Errorf("s3 put crew file: %w", err)
	}
	return nil
}

// Get streams a file, the caller closes it.
func (s *CrewStore) Get(ctx context.Context, key string) (io.ReadCloser, error) {
	bucket, err := s.bucketOf(key)
	if err != nil {
		return nil, err
	}
	object, err := bucket.client.GetObject(ctx, &s3.GetObjectInput{Bucket: &bucket.name, Key: &key})
	if err != nil {
		return nil, fmt.Errorf("s3 get crew file: %w", err)
	}
	return object.Body, nil
}

// Delete removes every version of a file. Backblaze keeps old versions, and
// deleting without naming one only hides the file.
func (s *CrewStore) Delete(ctx context.Context, key string) error {
	bucket, err := s.bucketOf(key)
	if err != nil {
		return err
	}
	for range 20 {
		versions, more, err := bucket.versions(ctx, key)
		if err != nil {
			// A key that may not list: hide it at least, and go on trying
			_, hidden := bucket.client.DeleteObject(ctx, &s3.DeleteObjectInput{Bucket: &bucket.name, Key: &key})
			return errors.Join(err, hidden)
		}
		for _, version := range versions {
			if _, err := bucket.client.DeleteObject(ctx, &s3.DeleteObjectInput{Bucket: &bucket.name, Key: &key, VersionId: &version}); err != nil {
				return fmt.Errorf("s3 delete crew file: %w", err)
			}
		}
		if !more {
			return nil
		}
	}
	return fmt.Errorf("s3 delete crew file: versions without end")
}

// versions names everything that is stored under exactly this key, marks of
// earlier deletions included.
func (b *crewBucket) versions(ctx context.Context, key string) (ids []string, more bool, err error) {
	list, err := b.client.ListObjectVersions(ctx, &s3.ListObjectVersionsInput{Bucket: &b.name, Prefix: &key})
	if err != nil {
		return nil, false, fmt.Errorf("s3 versions of crew file: %w", err)
	}
	for _, version := range list.Versions {
		if aws.ToString(version.Key) == key {
			ids = append(ids, aws.ToString(version.VersionId))
		}
	}
	for _, mark := range list.DeleteMarkers {
		if aws.ToString(mark.Key) == key {
			ids = append(ids, aws.ToString(mark.VersionId))
		}
	}
	return ids, aws.ToBool(list.IsTruncated), nil
}

// CrewStoreCheck is what a trial with a small file has shown.
type CrewStoreCheck struct {
	Works     bool `json:"works"`     // stored and read again
	Private   bool `json:"private"`   // nobody gets it without a key
	Encrypted bool `json:"encrypted"` // encrypted on the disks of the provider
	Deletes   bool `json:"deletes"`   // no version is left afterwards
}

// Check tries all of it where new files go, at a place from Key. What the
// provider and the rights of the key really allow only shows there. The error
// is for the log.
func (s *CrewStore) Check(ctx context.Context, key string) (check CrewStoreCheck, err error) {
	bucket, err := s.bucketOf(key)
	if err != nil {
		return check, err
	}
	// Twice, so that there is an old version
	for _, text := range []string{"alt", "neu"} {
		if err := s.Put(ctx, key, "text/plain", int64(len(text)), bytes.NewReader([]byte(text))); err != nil {
			return check, err
		}
	}
	body, err := s.Get(ctx, key)
	if err != nil {
		return check, err
	}
	read, err := io.ReadAll(io.LimitReader(body, 100))
	body.Close()
	check.Works = err == nil && string(read) == "neu"

	head, headErr := bucket.client.HeadObject(ctx, &s3.HeadObjectInput{Bucket: &bucket.name, Key: &key})
	check.Encrypted = headErr == nil && head.ServerSideEncryption != ""

	status, openErr := bucket.openStatus(ctx, key)
	check.Private = status == http.StatusUnauthorized || status == http.StatusForbidden
	if openErr == nil && !check.Private {
		openErr = fmt.Errorf("s3: a request without a key is answered with %d", status)
	}

	deleteErr := s.Delete(ctx, key)
	if deleteErr == nil {
		var left []string
		left, _, deleteErr = bucket.versions(ctx, key)
		check.Deletes = deleteErr == nil && len(left) == 0
	}
	return check, errors.Join(err, headErr, openErr, deleteErr)
}

// openStatus asks for a file like a stranger who knows the address.
func (b *crewBucket) openStatus(ctx context.Context, key string) (int, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimRight(b.endpoint, "/")+"/"+b.name+"/"+key, nil)
	if err != nil {
		return 0, err
	}
	response, err := (&http.Client{Timeout: 15 * time.Second}).Do(request)
	if err != nil {
		return 0, err
	}
	response.Body.Close()
	return response.StatusCode, nil
}
