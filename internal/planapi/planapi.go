// Package planapi answers planning questions over HTTP for other programs on
// the same machine: how a link would do, and what a new repeater would add.
//
// It uses the same model and terrain as the map. It knows nothing about the
// mesh: callers send the positions, so nothing the map hides can leak here.
package planapi

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"time"

	"hopreach/internal/propagation"
)

// Prefix is where the handlers mount.
const Prefix = "/plan-api/"

const (
	maxBodyBytes = 512 * 1024
	workTimeout  = 25 * time.Second
	queueTimeout = 5 * time.Second
)

// Config is what the handlers need to know about this instance.
type Config struct {
	Propagation propagation.Params
	DEMZoom     int
	DEMCacheDir string
	DEMTileURL  string
	AccessFile  string // roads, tracks and buildings; empty for none
	TestsFile   string // measured.json, what people's radio tests found; empty for none
	// RepeatersFile is the map's own repeaters.geojson. Its dates tell which
	// tests are older than a repeater nearby.
	RepeatersFile string
}

// Handler serves the planning API. It works on one request at a time, so a
// burst of questions can't starve the map.
type Handler struct {
	cfg    Config
	load   loader
	access *accessMap // nil when there isn't one
	busy   chan struct{}
}

// New returns a Handler reading terrain through cfg's tile cache.
func New(cfg Config) *Handler {
	h := &Handler{cfg: cfg, load: tileLoader(cfg), busy: make(chan struct{}, 1)}
	if cfg.AccessFile != "" {
		var err error
		if h.access, err = readAccessMap(cfg.AccessFile); err != nil {
			log.Printf("planapi: choosing sites without the access map: %v", err)
		}
	}
	return h
}

// tests is read again for each question, since it changes a few times a day.
func (h *Handler) tests(r *raster, a Area, loaded propagation.Bounds) *testMap {
	t, err := readTests(h.cfg.TestsFile)
	if err != nil {
		log.Printf("planapi: answering without radio tests: %v", err)
	}
	if t != nil {
		if t.newcomers, err = readNewcomers(h.cfg.RepeatersFile, h.cfg.Propagation.AntennaHeightM); err != nil {
			log.Printf("planapi: answering without the repeaters' dates: %v", err)
		}
	}
	return t.inside(r, a, loaded)
}

// Register mounts the routes on mux under [Prefix].
func (h *Handler) Register(mux *http.ServeMux) {
	mux.HandleFunc("POST "+Prefix+"link", serve(h, h.link))
	mux.HandleFunc("POST "+Prefix+"site", serve(h, h.site))
	mux.HandleFunc("POST "+Prefix+"find", serve(h, h.find))
	mux.HandleFunc("POST "+Prefix+"cover", serve(h, h.cover))
}

// badRequest is a mistake in the question, safe to show to the caller.
type badRequest string

func (e badRequest) Error() string { return string(e) }

var errTerrain = errors.New("terrain data for that area isn't available right now")

// serve decodes one question, waits its turn, and writes the answer.
func serve[Q, A any](h *Handler, answer func(context.Context, Q) (A, error)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var q Q
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBodyBytes))
		dec.DisallowUnknownFields()
		if err := dec.Decode(&q); err != nil {
			writeError(w, http.StatusBadRequest, "invalid JSON: "+err.Error())
			return
		}

		turn := time.NewTimer(queueTimeout)
		defer turn.Stop()
		select {
		case h.busy <- struct{}{}:
			defer func() { <-h.busy }()
		case <-turn.C:
			w.Header().Set("Retry-After", "10")
			writeError(w, http.StatusServiceUnavailable, "busy with another plan, try again shortly")
			return
		case <-r.Context().Done():
			return
		}

		ctx, cancel := context.WithTimeout(r.Context(), workTimeout)
		defer cancel()
		a, err := answer(ctx, q)
		var bad badRequest
		switch {
		case err == nil:
			w.Header().Set("Content-Type", "application/json")
			if err := json.NewEncoder(w).Encode(a); err != nil {
				log.Printf("planapi: writing answer: %v", err)
			}
		case errors.As(err, &bad):
			writeError(w, http.StatusBadRequest, bad.Error())
		case errors.Is(err, context.DeadlineExceeded):
			writeError(w, http.StatusGatewayTimeout, "that plan took too long, try a smaller area")
		case errors.Is(err, errTerrain):
			writeError(w, http.StatusServiceUnavailable, err.Error())
		case errors.Is(err, context.Canceled): // the caller has gone
		default:
			log.Printf("planapi: %v", err)
			writeError(w, http.StatusInternalServerError, "planning failed")
		}
	}
}

func writeError(w http.ResponseWriter, code int, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": msg})
}
