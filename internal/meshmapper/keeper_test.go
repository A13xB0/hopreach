package meshmapper

import (
	"context"
	"image"
	"image/color"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"hopreach/internal/coverage"
)

const sample = `{"success":true,"region":"TST","grid_size":{"lat":0.0027,"lon":0.00384},"generated_at":1798681781,"point_count":9,
"grid_squares":[
{"grid_id":"100_-10","status_mask":33,"count":3,"snr":8.54,"timestamp":1794231869},
{"grid_id":"100_-9","status_mask":32,"count":1,"snr":null,"timestamp":1794231869000}]}`

func setup(t *testing.T, h http.HandlerFunc) (*Keeper, *time.Time, *int) {
	t.Helper()
	calls := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.Header.Get("X-API-Key") != "secret" {
			t.Error("key not sent")
		}
		h(w, r)
	}))
	t.Cleanup(srv.Close)
	k := New(Config{URL: srv.URL, Key: "secret", OutputDir: t.TempDir(), StateDir: t.TempDir(), Every: time.Hour, MaxPerDay: 3, MarginGreenDB: 15})
	now := time.Date(2026, 12, 31, 1, 0, 0, 0, time.UTC)
	k.now = func() time.Time { return now }
	return k, &now, &calls
}

func ok(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("ETag", `"v1"`)
	if r.Header.Get("If-None-Match") == `"v1"` {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	w.Write([]byte(sample))
}

func TestFetchesOnlyWhenDueAndKeepsTheCopy(t *testing.T) {
	k, now, calls := setup(t, ok)
	for range 5 {
		if err := k.step(context.Background()); err != nil {
			t.Fatal(err)
		}
	}
	if *calls != 1 {
		t.Fatalf("made %d calls in one hour, want 1", *calls)
	}
	m := k.loadMeasured()
	if len(m.Cells) != 2 || *m.Cells[0].SNR != 8.5 || m.Cells[1].SNR != nil || m.Cells[1].Seen != 1794231869 || m.Cells[0].Row != 100 || m.Cells[0].Col != -10 {
		t.Fatalf("wrong copy: %+v", m)
	}
	*now = now.Add(time.Hour)
	if err := k.step(context.Background()); err != nil || *calls != 2 || k.loadMeasured() == nil {
		t.Fatalf("after a 304: err %v, %d calls", err, *calls)
	}
}

func TestStopsAtTheDailyCapAndStartsAgainNextDay(t *testing.T) {
	k, now, calls := setup(t, ok)
	for range 10 {
		_ = k.step(context.Background())
		*now = now.Add(time.Hour)
	}
	if *calls != 3 {
		t.Fatalf("made %d calls, want the cap of 3", *calls)
	}
	*now = now.Add(24 * time.Hour)
	_ = k.step(context.Background())
	if *calls != 4 {
		t.Fatalf("made %d calls, want 4 on the new day", *calls)
	}
}

func TestKeepsTheOldCopyWhenRefused(t *testing.T) {
	refuse := false
	k, now, calls := setup(t, func(w http.ResponseWriter, r *http.Request) {
		if refuse {
			w.Header().Set("Retry-After", "7200")
			w.WriteHeader(http.StatusTooManyRequests)
			return
		}
		ok(w, r)
	})
	_ = k.step(context.Background())
	refuse = true
	*now = now.Add(time.Hour)
	if err := k.step(context.Background()); err == nil {
		t.Error("the refusal wasn't reported")
	}
	*now = now.Add(time.Hour)
	_ = k.step(context.Background())
	if *calls != 2 {
		t.Errorf("made %d calls, want to wait out Retry-After", *calls)
	}
	if m := k.loadMeasured(); m == nil || len(m.Cells) != 2 {
		t.Error("the old copy was lost")
	}
}

func TestPredictionsComeFromTheRasterAndFollowIt(t *testing.T) {
	k, _, calls := setup(t, ok)
	draw := func(east color.NRGBA, at time.Time) {
		img := image.NewNRGBA(image.Rect(0, 0, 2, 1))
		img.Set(1, 0, east)
		// The two squares sit side by side, one in each pixel.
		b := map[string]any{"North": 0.2727, "South": 0.27, "West": -0.0384, "East": -0.03072}
		meta := map[string]any{"coverage": map[string]any{"standard": map[string]any{"tiles": []any{map[string]any{"image": "c.png", "bounds": b}}}}}
		if err := coverage.WritePNG(filepath.Join(k.cfg.OutputDir, "c.png"), img); err != nil {
			t.Fatal(err)
		}
		p := filepath.Join(k.cfg.OutputDir, "meta.json")
		if err := writeJSON(p, meta); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(p, at, at); err != nil {
			t.Fatal(err)
		}
	}
	start := time.Date(2026, 12, 31, 0, 0, 0, 0, time.UTC)
	for i, want := range []struct {
		c      color.NRGBA
		margin int
	}{{color.NRGBA{34, 197, 94, 160}, 15}, {color.NRGBA{249, 115, 22, 160}, 0}} {
		draw(want.c, start.Add(time.Duration(i)*time.Minute))
		if err := k.step(context.Background()); err != nil {
			t.Fatal(err)
		}
		m := k.loadMeasured()
		if m.Cells[0].Predicted != PredictedNone || m.Cells[1].Predicted != want.margin {
			t.Errorf("raster %d: predicted %d and %d, want none and %d", i, m.Cells[0].Predicted, m.Cells[1].Predicted, want.margin)
		}
	}
	if *calls != 1 {
		t.Errorf("a new raster made %d calls, want 1", *calls)
	}
}
