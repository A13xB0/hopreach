package buildings

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"hopreach/internal/propagation"
)

const overpassAnswer = `{"elements":[
 {"type":"way","id":1,"tags":{"building":"house"},"geometry":[{"lat":55.9,"lon":-3.2},{"lat":55.9,"lon":-3.1999},{"lat":55.9001,"lon":-3.1999},{"lat":55.9,"lon":-3.2}]},
 {"type":"way","id":1,"tags":{"building":"house"},"geometry":[{"lat":55.9,"lon":-3.2},{"lat":55.9,"lon":-3.1999},{"lat":55.9001,"lon":-3.1999},{"lat":55.9,"lon":-3.2}]},
 {"type":"node","id":2,"lat":55.9,"lon":-3.2}]}`

func TestParseOverpassDedupesAndOpensRings(t *testing.T) {
	blds, err := parseOverpass(strings.NewReader(overpassAnswer), map[int64]bool{})
	if err != nil {
		t.Fatal(err)
	}
	if len(blds) != 1 {
		t.Fatalf("got %d buildings, want 1 (a repeated way is one building, a node is none)", len(blds))
	}
	if len(blds[0].Footprint) != 3 {
		t.Errorf("closed ring kept %d vertices, want 3 (closing repeat dropped)", len(blds[0].Footprint))
	}
}

func TestFetcherCachesByPatches(t *testing.T) {
	calls := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		_, _ = w.Write([]byte(overpassAnswer))
	}))
	defer srv.Close()
	f := &Fetcher{OverpassURL: srv.URL, CacheDir: t.TempDir(), MaxAge: time.Hour, Client: srv.Client()}
	patches := []propagation.Bounds{{South: 55.89, North: 55.91, West: -3.21, East: -3.19}}
	for i := 0; i < 2; i++ {
		set, err := f.Load(context.Background(), patches)
		if err != nil || len(set.Buildings) != 1 {
			t.Fatalf("load %d: %v, %+v", i, err, set)
		}
	}
	if calls != 1 {
		t.Errorf("Overpass was asked %d times for the same patches, want 1", calls)
	}
}

func TestFetcherRefusesHugePulls(t *testing.T) {
	f := &Fetcher{CacheDir: t.TempDir(), MaxAge: time.Hour, Client: http.DefaultClient}
	_, err := f.Load(context.Background(), []propagation.Bounds{{South: 55, North: 57, West: -5, East: -2}})
	if err == nil {
		t.Error("a ~40,000 km² pull should be refused before any request")
	}
}
