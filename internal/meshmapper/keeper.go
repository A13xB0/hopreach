package meshmapper

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"time"
)

const (
	// FileName is what the map fetches from the data directory.
	FileName  = "measured.json"
	stateName = "meshmapper-state.json"

	minEvery      = 15 * time.Minute // MeshMapper rebuilds no more often than this
	retryAfterErr = 30 * time.Minute
	tick          = time.Minute
)

// Config says what to fetch and where to keep it.
type Config struct {
	URL, Key      string
	OutputDir     string // public: measured.json goes here, beside the rasters
	StateDir      string // private: call counts, kept across restarts
	Every         time.Duration
	MaxPerDay     int
	MarginGreenDB float64
}

// state survives restarts, so restarting never costs extra calls.
type state struct {
	ETag  string    `json:"etag"`
	Next  time.Time `json:"next"`
	Day   string    `json:"day"`
	Calls int       `json:"calls"`
	Drawn string    `json:"drawn"` // the estimate the predictions came from
}

// Keeper refreshes the copy on a timer. Nothing a visitor does makes it call.
type Keeper struct {
	cfg    Config
	client client
	now    func() time.Time
}

// New returns a Keeper; Run starts it.
func New(cfg Config) *Keeper {
	if cfg.URL == "" {
		cfg.URL = DefaultURL
	}
	cfg.Every = max(cfg.Every, minEvery)
	return &Keeper{cfg: cfg, now: time.Now, client: client{url: cfg.URL, key: cfg.Key, http: &http.Client{Timeout: 2 * time.Minute}}}
}

// Run keeps the copy fresh until ctx ends.
func (k *Keeper) Run(ctx context.Context) {
	for {
		if err := k.step(ctx); err != nil {
			log.Printf("meshmapper: %v", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(tick):
		}
	}
}

// step fetches if a fetch is due, and redoes the predictions when a new
// estimate has been drawn.
func (k *Keeper) step(ctx context.Context) error {
	s := k.loadState()
	old := k.loadMeasured()
	drawn := k.drawnAt()

	fresh, err := k.fetchIfDue(ctx, &s, old != nil)
	m := fresh
	if m == nil {
		m = old
	}
	if m == nil || (fresh == nil && drawn == s.Drawn) {
		return err
	}
	m.addPredictions(k.cfg.OutputDir, k.cfg.MarginGreenDB)
	if werr := writeJSON(filepath.Join(k.cfg.OutputDir, FileName), m); werr != nil {
		return errors.Join(err, werr)
	}
	if fresh != nil {
		log.Printf("meshmapper: %d squares from %s, call %d today", len(m.Cells), m.Region, s.Calls)
	}
	s.Drawn = drawn
	return errors.Join(err, k.saveState(s))
}

// fetchIfDue counts and saves the call before making it, so a crash can't
// hide one.
func (k *Keeper) fetchIfDue(ctx context.Context, s *state, haveCopy bool) (*Measured, error) {
	now := k.now().UTC()
	if day := now.Format(time.DateOnly); s.Day != day {
		s.Day, s.Calls = day, 0
	}
	if now.Before(s.Next) || s.Calls >= k.cfg.MaxPerDay {
		return nil, nil
	}
	s.Calls++
	s.Next = now.Add(retryAfterErr)
	if err := k.saveState(*s); err != nil {
		return nil, err // unable to count calls, so don't make any
	}

	etag := s.ETag
	if !haveCopy {
		etag = ""
	}
	r, etag, err := k.client.coverage(ctx, etag)
	var limit limitError
	switch {
	case errors.Is(err, errNotModified):
		s.Next = now.Add(k.cfg.Every)
		return nil, k.saveState(*s)
	case errors.As(err, &limit):
		s.Next = now.Add(max(limit.RetryAfter, k.cfg.Every))
		return nil, errors.Join(err, k.saveState(*s))
	case err != nil:
		return nil, err
	}
	m, err := fromAPI(r)
	if err != nil {
		return nil, err
	}
	s.ETag, s.Next = etag, now.Add(k.cfg.Every)
	return m, nil
}

// drawnAt identifies the estimate on disk by when its description changed.
func (k *Keeper) drawnAt() string {
	fi, err := os.Stat(filepath.Join(k.cfg.OutputDir, "meta.json"))
	if err != nil {
		return ""
	}
	return fi.ModTime().UTC().Format(time.RFC3339Nano)
}

func (k *Keeper) loadMeasured() *Measured {
	var m Measured
	if b, err := os.ReadFile(filepath.Join(k.cfg.OutputDir, FileName)); err != nil || json.Unmarshal(b, &m) != nil {
		return nil
	}
	return &m
}

func (k *Keeper) loadState() state {
	var s state
	if b, err := os.ReadFile(filepath.Join(k.cfg.StateDir, stateName)); err == nil {
		_ = json.Unmarshal(b, &s) // unreadable is the same as none
	}
	return s
}

func (k *Keeper) saveState(s state) error {
	if err := os.MkdirAll(k.cfg.StateDir, 0o755); err != nil {
		return err
	}
	return writeJSON(filepath.Join(k.cfg.StateDir, stateName), s)
}

func writeJSON(path string, v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}
