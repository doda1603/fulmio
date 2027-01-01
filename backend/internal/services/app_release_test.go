package services

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"
)

func noteFor(version, content string) string {
	sum := sha256.Sum256([]byte(content))
	return fmt.Sprintf(`{"version":%q,"size":%d,"sha256":%q}`, version, len(content), hex.EncodeToString(sum[:]))
}

func TestAppReleases(t *testing.T) {
	var note, file atomic.Value
	var loads atomic.Int32
	note.Store("")
	file.Store("")
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/latest/download/"+AppReleaseNote && note.Load() != "":
			io.WriteString(w, note.Load().(string))
		case strings.HasPrefix(r.URL.Path, "/download/v10.") && strings.HasSuffix(r.URL.Path, "/"+AppReleaseFile):
			loads.Add(1)
			io.WriteString(w, file.Load().(string))
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	dir := t.TempDir()
	a, err := newAppReleases(server.URL, dir)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	offers := func(version, content string) {
		t.Helper()
		open, release, err := a.Open()
		if version == "" {
			if err == nil || a.Current() != nil {
				t.Fatalf("offers %v", a.Current())
			}
			return
		}
		if err != nil {
			t.Fatal(err)
		}
		defer open.Close()
		if got, _ := io.ReadAll(open); string(got) != content || release.Version != version {
			t.Fatalf("offers %s with %q, want %s with %q", release.Version, got, version, content)
		}
	}

	if a.refresh(ctx) == nil {
		t.Error("no release, and no error")
	}
	offers("", "")

	note.Store(noteFor("10.53.0", "first"))
	file.Store("first")
	if err := a.refresh(ctx); err != nil {
		t.Fatal(err)
	}
	offers("10.53.0", "first")
	if err := a.refresh(ctx); err != nil || loads.Load() != 1 {
		t.Errorf("loaded the same version %d times, %v", loads.Load(), err)
	}

	// Google has had a look at it meanwhile
	note.Store(strings.Replace(note.Load().(string), "}", `,"scanned":true}`, 1))
	if err := a.refresh(ctx); err != nil || loads.Load() != 1 || !a.Current().Scanned {
		t.Errorf("scanned %v, loaded %d times, %v", a.Current().Scanned, loads.Load(), err)
	}

	os.Remove(a.path)
	if err := a.refresh(ctx); err != nil {
		t.Fatal(err)
	}
	offers("10.53.0", "first")

	// Somebody is still loading the old one when the next is there
	slow, _, err := a.Open()
	if err != nil {
		t.Fatal(err)
	}
	defer slow.Close()

	// The note is there before the file, or one of them is wrong: the version before stays
	for name, wrong := range map[string][2]string{
		"another file":      {noteFor("10.54.0", "second"), "secont"},
		"cut off":           {noteFor("10.54.0", "second"), "sec"},
		"longer":            {noteFor("10.54.0", "second"), "second and more"},
		"no version":        {noteFor("../../x", "second"), "second"},
		"no hash":           {`{"version":"10.54.0","size":6,"sha256":"../../../etc/passwd"}`, "second"},
		"far too large":     {fmt.Sprintf(`{"version":"10.54.0","size":%d,"sha256":"%064d"}`, appReleaseMaxBytes+1, 0), "second"},
		"not JSON":          {"<html>", "second"},
		"a size below zero": {fmt.Sprintf(`{"version":"10.54.0","size":-1,"sha256":"%064d"}`, 0), ""},
	} {
		note.Store(wrong[0])
		file.Store(wrong[1])
		if a.refresh(ctx) == nil {
			t.Errorf("%s: taken", name)
		}
		offers("10.53.0", "first")
	}

	note.Store(noteFor("10.54.0", "second"))
	file.Store("second")
	if err := a.refresh(ctx); err != nil {
		t.Fatal(err)
	}
	offers("10.54.0", "second")
	if rest, _ := io.ReadAll(slow); string(rest) != "first" {
		t.Errorf("the download that was running got %q", rest)
	}
	if left, _ := os.ReadDir(dir); len(left) != 1 {
		t.Errorf("%d files left behind", len(left))
	}
}

func TestNewAppReleases(t *testing.T) {
	if a, err := NewAppReleases(" "); a != nil || err != nil {
		t.Errorf("without an address: %v, %v", a, err)
	}
	for _, wrong := range []string{"http://github.com/doda1603/fulmio/releases", "github.com/x", "https://", "file:///etc"} {
		if a, err := NewAppReleases(wrong); a != nil || err == nil {
			t.Errorf("%s: %v, %v", wrong, a, err)
		}
	}
	// Nobody has to check whether there is one
	var none *AppReleases
	if none.Current() != nil {
		t.Error("offers something")
	}
	if _, _, err := none.Open(); err == nil {
		t.Error("opens something")
	}
}
