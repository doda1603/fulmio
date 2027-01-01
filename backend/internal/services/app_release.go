package services

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
)

const (
	// AppReleaseNote and AppReleaseFile are what release-android-direct.sh
	// attaches to a release: what it is, and the app itself.
	AppReleaseNote = "fulmio-android.json"
	AppReleaseFile = "fulmio.apk"

	appReleaseEvery = 10 * time.Minute
	// Ours has about 5 MB. The same limit is in Offer.java.
	appReleaseMaxBytes = 80 << 20
)

var (
	appReleaseVersion = regexp.MustCompile(`^\d{1,4}\.\d{1,2}\.\d{1,2}$`)
	appReleaseHash    = regexp.MustCompile(`^[0-9a-f]{64}$`)
)

// AppRelease is the app for Android that people get from our own page.
type AppRelease struct {
	Version string `json:"version"`
	Size    int64  `json:"size"`
	SHA256  string `json:"sha256"`
	// Scanned: Google knows this very file. Otherwise Play Protect asks on every
	// phone whether it should have a look at it, and phones must not install it
	// without somebody watching. Set by release-android-direct.sh --scanned.
	Scanned bool `json:"scanned,omitempty"`
}

// AppReleases keeps the newest version of the app for Android on this server.
// It comes from the releases of the repository, so that publishing one there is
// enough. Phones only ever talk to this server: GitHub does not learn who
// installs Fulmio, and a phone does not have to trust another address.
type AppReleases struct {
	base   string
	dir    string
	client *http.Client

	mu      sync.RWMutex
	current *AppRelease
	path    string
}

// NewAppReleases takes the address of the releases, for example
// https://github.com/doda1603/fulmio/releases. Nil without one.
func NewAppReleases(base string) (*AppReleases, error) {
	base = strings.TrimRight(strings.TrimSpace(base), "/")
	if base == "" {
		return nil, nil
	}
	address, err := url.Parse(base)
	if err != nil || address.Scheme != "https" || address.Host == "" {
		return nil, errors.New("APP_ANDROID_RELEASES is not an https address")
	}
	return newAppReleases(base, filepath.Join(os.TempDir(), "fulmio-app"))
}

func newAppReleases(base, dir string) (*AppReleases, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, fmt.Errorf("app release: %w", err)
	}
	return &AppReleases{base: base, dir: dir, client: &http.Client{Timeout: 3 * time.Minute}}, nil
}

// Start looks for a new version now and every ten minutes.
func (a *AppReleases) Start(ctx context.Context) {
	ticker := time.NewTicker(appReleaseEvery)
	defer ticker.Stop()
	for {
		if err := a.refresh(ctx); err != nil && ctx.Err() == nil {
			log.Printf("[WARN] app release: %v", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

// Current is the version that can be had right now, nil if there is none yet.
func (a *AppReleases) Current() *AppRelease {
	if a == nil {
		return nil
	}
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.current
}

// Open gives the file of the current version. The caller closes it.
func (a *AppReleases) Open() (*os.File, *AppRelease, error) {
	if a == nil {
		return nil, nil, os.ErrNotExist
	}
	// While it is being opened nobody may take it away
	a.mu.RLock()
	defer a.mu.RUnlock()
	if a.current == nil {
		return nil, nil, os.ErrNotExist
	}
	file, err := os.Open(a.path)
	return file, a.current, err
}

func (a *AppReleases) get(ctx context.Context, path string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, a.base+path, nil)
	if err != nil {
		return nil, err
	}
	resp, err := a.client.Do(req)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		resp.Body.Close()
		return nil, fmt.Errorf("%s: http %d", path, resp.StatusCode)
	}
	return resp, nil
}

// refresh takes over the newest version once it is here and complete. Until
// then, and if anything is wrong with it, the one before stays.
func (a *AppReleases) refresh(ctx context.Context) error {
	resp, err := a.get(ctx, "/latest/download/"+AppReleaseNote)
	if err != nil {
		return err
	}
	var next AppRelease
	err = json.NewDecoder(io.LimitReader(resp.Body, 4<<10)).Decode(&next)
	resp.Body.Close()
	if err != nil {
		return fmt.Errorf("%s: %w", AppReleaseNote, err)
	}
	if !appReleaseVersion.MatchString(next.Version) || !appReleaseHash.MatchString(next.SHA256) || next.Size <= 0 || next.Size > appReleaseMaxBytes {
		return fmt.Errorf("%s makes no sense", AppReleaseNote)
	}
	a.mu.RLock()
	now, path := a.current, a.path
	a.mu.RUnlock()
	if now != nil && now.SHA256 == next.SHA256 && now.Version == next.Version && now.Size == next.Size {
		// The system may clear its folder for temporary files one day
		if _, err := os.Stat(path); err == nil {
			a.mu.Lock()
			a.current = &next
			a.mu.Unlock()
			return nil
		}
	}

	resp, err = a.get(ctx, "/download/v"+next.Version+"/"+AppReleaseFile)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	path, err = a.keep(resp.Body, next)
	if err != nil {
		return err
	}
	a.mu.Lock()
	before := a.path
	a.current, a.path = &next, path
	a.mu.Unlock()
	if before != "" && before != path {
		// Whoever is loading it has it open and gets the rest
		os.Remove(before)
	}
	log.Printf("app release: %s is here (%d bytes)", next.Version, next.Size)
	return nil
}

// keep writes the file down and checks it against what the note says.
func (a *AppReleases) keep(body io.Reader, release AppRelease) (string, error) {
	part, err := os.CreateTemp(a.dir, "part-*")
	if err != nil {
		return "", err
	}
	defer os.Remove(part.Name())
	hash := sha256.New()
	size, err := io.Copy(io.MultiWriter(part, hash), io.LimitReader(body, release.Size+1))
	if closeErr := part.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return "", err
	}
	if size != release.Size || hex.EncodeToString(hash.Sum(nil)) != release.SHA256 {
		return "", fmt.Errorf("%s of %s is not what %s says", AppReleaseFile, release.Version, AppReleaseNote)
	}
	path := filepath.Join(a.dir, release.SHA256+".apk")
	return path, os.Rename(part.Name(), path)
}
