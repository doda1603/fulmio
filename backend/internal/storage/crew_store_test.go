package storage

import (
	"encoding/xml"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
)

type fakeVersion struct {
	id, content string
	mark        bool
}

// fakeB2 behaves like a bucket of Backblaze: it keeps old versions, and
// deleting without naming one only puts a mark on top.
type fakeB2 struct {
	sync.Mutex
	files   map[string][]fakeVersion // newest last
	next    int
	public  bool
	noList  bool // the key may not list
	encrypt bool
}

func (b *fakeB2) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	b.Lock()
	defer b.Unlock()
	key := strings.TrimPrefix(r.URL.Path, "/eimer/")
	query := r.URL.Query()
	if r.Header.Get("Authorization") == "" && !b.public {
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	switch {
	case r.Method == http.MethodGet && query.Has("versions"):
		if b.noList {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		type entry struct{ Key, VersionId string }
		answer := struct {
			XMLName      xml.Name `xml:"ListVersionsResult"`
			Version      []entry
			DeleteMarker []entry
		}{}
		for name, versions := range b.files {
			for _, v := range versions {
				if !strings.HasPrefix(name, query.Get("prefix")) {
					continue
				}
				if v.mark {
					answer.DeleteMarker = append(answer.DeleteMarker, entry{name, v.id})
				} else {
					answer.Version = append(answer.Version, entry{name, v.id})
				}
			}
		}
		xml.NewEncoder(w).Encode(answer)
	case r.Method == http.MethodPut:
		body, _ := io.ReadAll(r.Body)
		b.encrypt = r.Header.Get("X-Amz-Server-Side-Encryption") == "AES256"
		b.next++
		b.files[key] = append(b.files[key], fakeVersion{id: fmt.Sprint(b.next), content: string(body)})
	case r.Method == http.MethodDelete && query.Get("versionId") != "":
		b.files[key] = slices.DeleteFunc(b.files[key], func(v fakeVersion) bool { return v.id == query.Get("versionId") })
		w.WriteHeader(http.StatusNoContent)
	case r.Method == http.MethodDelete:
		b.next++
		b.files[key] = append(b.files[key], fakeVersion{id: fmt.Sprint(b.next), mark: true})
		w.WriteHeader(http.StatusNoContent)
	default:
		versions := b.files[key]
		if len(versions) == 0 || versions[len(versions)-1].mark {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		if b.encrypt {
			w.Header().Set("X-Amz-Server-Side-Encryption", "AES256")
		}
		content := versions[len(versions)-1].content
		w.Header().Set("Content-Length", fmt.Sprint(len(content)))
		if r.Method == http.MethodGet {
			io.WriteString(w, content)
		}
	}
}

func crewStoreWith(t *testing.T, bucket *fakeB2, own bool) *CrewStore {
	t.Helper()
	bucket.files = map[string][]fakeVersion{}
	server := httptest.NewServer(bucket)
	t.Cleanup(server.Close)
	for name, value := range map[string]string{"S3_ENDPOINT": server.URL, "S3_REGION": "test", "S3_ACCESS_KEY_ID": "id", "S3_SECRET_ACCESS_KEY": "secret", "S3_BUCKET": "eimer",
		"CREW_S3_BUCKET": "", "CREW_S3_ACCESS_KEY_ID": "", "CREW_S3_SECRET_ACCESS_KEY": "", "CREW_S3_ENDPOINT": "", "CREW_S3_REGION": ""} {
		t.Setenv(name, value)
	}
	if own {
		t.Setenv("CREW_S3_BUCKET", "eimer")
		t.Setenv("CREW_S3_ACCESS_KEY_ID", "id")
		t.Setenv("CREW_S3_SECRET_ACCESS_KEY", "secret")
	}
	shared, err := NewS3Storage()
	if err != nil {
		t.Fatal(err)
	}
	store, err := NewCrewStore(shared)
	if store == nil || (err == nil) != own {
		t.Fatalf("%v %v", store, err)
	}
	return store
}

func TestCrewStoreDeletesEveryVersion(t *testing.T) {
	bucket := &fakeB2{}
	store := crewStoreWith(t, bucket, true)
	key, other := store.Key("kanal"), store.Key("kanal")
	if key == other || !strings.HasPrefix(key, "files/kanal/") {
		t.Fatalf("%q %q", key, other)
	}
	for _, k := range []string{key, key, other, key + "x"} {
		if err := store.Put(t.Context(), k, "text/plain", 5, strings.NewReader("hallo")); err != nil {
			t.Fatal(err)
		}
	}
	bucket.files[key] = append(bucket.files[key], fakeVersion{id: "m", mark: true})
	if err := store.Delete(t.Context(), key); err != nil {
		t.Fatal(err)
	}
	if len(bucket.files[key]) != 0 || len(bucket.files[other]) != 1 || len(bucket.files[key+"x"]) != 1 {
		t.Errorf("%v", bucket.files)
	}
	// Once more, after an interrupted attempt
	if err := store.Delete(t.Context(), key); err != nil {
		t.Error(err)
	}
	// Without the right to list the file is at least hidden, and it does not count as done
	bucket.noList = true
	if err := store.Delete(t.Context(), other); err == nil {
		t.Error("says it is gone")
	}
	if _, err := store.Get(t.Context(), other); err == nil {
		t.Error("can still be loaded")
	}
}

func TestCrewStoreKnowsItsPlaces(t *testing.T) {
	store := crewStoreWith(t, &fakeB2{}, false)
	if store.Own() || store.Before() != "" || !strings.HasPrefix(store.Key("k"), "crew/k/") {
		t.Error("without a bucket of its own everything stays where it was")
	}
	for _, key := range []string{"spots/photos/a.jpg", "crew/../spots/photos/a.jpg", "files/k/a", ""} {
		if err := store.Delete(t.Context(), key); err == nil {
			t.Errorf("deletes %q", key)
		}
	}
	store = crewStoreWith(t, &fakeB2{}, true)
	if !store.Own() || store.Before() != "crew/" {
		t.Error("files of before have to move")
	}
	t.Setenv("CREW_S3_SECRET_ACCESS_KEY", "")
	if half, err := NewCrewStore(nil); half != nil || err == nil {
		t.Error("half a setup passes")
	}
}

func TestCrewStoreCheck(t *testing.T) {
	bucket := &fakeB2{}
	store := crewStoreWith(t, bucket, true)
	key := store.Key("check")
	if check, err := store.Check(t.Context(), key); err != nil || check != (CrewStoreCheck{Works: true, Private: true, Encrypted: true, Deletes: true}) {
		t.Errorf("%+v %v", check, err)
	}
	if len(bucket.files[key]) != 0 {
		t.Error("the trial stays")
	}
	bucket.public, bucket.noList = true, true
	if check, err := store.Check(t.Context(), key); err == nil || check != (CrewStoreCheck{Works: true, Encrypted: true}) {
		t.Errorf("a public bucket and a weak key pass: %+v %v", check, err)
	}
	bucket = &fakeB2{}
	store = crewStoreWith(t, bucket, false)
	if check, _ := store.Check(t.Context(), store.Key("check")); check.Encrypted || !check.Works {
		t.Errorf("%+v", check)
	}
}
