package planapi

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// someTests were all made at second 1; the records here start then too.
func withRepeaters(t *testing.T, first map[string]time.Duration) *Handler {
	t.Helper()
	h, list := withTests(t, someTests), `{"properties":{"name":"Oldest","first_seen":"1970-01-01T00:00:00Z"},"geometry":{"coordinates":[-3.1,56.0]}}`
	for name, after := range first {
		list += fmt.Sprintf(`,{"properties":{"name":%q,"first_seen":%q},"geometry":{"coordinates":[-3.09,56.0]}}`, name, time.Unix(0, 0).UTC().Add(after).Format(time.RFC3339))
	}
	h.cfg.RepeatersFile = filepath.Join(t.TempDir(), "repeaters.geojson")
	if err := os.WriteFile(h.cfg.RepeatersFile, []byte(`{"features":[`+list+`]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	return h
}

func TestFailuresOlderThanARepeaterNearbyMayBeFixed(t *testing.T) {
	a := decode[SiteAnswer](t, post(t, withRepeaters(t, map[string]time.Duration{"New": 30 * 24 * time.Hour}), "site", besideTheWall))
	got := a.Sites[0].Tests
	if got.Failed != 2 || got.MaybeFixed != 2 || got.LikelyFixed != 0 {
		t.Errorf("tests = %+v, want both failures set aside", got)
	}
	if len(got.Newer) != 1 || got.Newer[0].Name != "New" || got.Newer[0].Tests != 2 {
		t.Errorf("newer = %+v", got.Newer)
	}
}

func TestRepeatersFromWhenRecordsBeganAreNotNew(t *testing.T) {
	a := decode[SiteAnswer](t, post(t, withRepeaters(t, map[string]time.Duration{"Early": 3 * 24 * time.Hour}), "site", besideTheWall))
	if got := a.Sites[0].Tests; got.MaybeFixed != 0 || got.LikelyFixed != 2 {
		t.Errorf("tests = %+v, want none set aside", got)
	}
}
