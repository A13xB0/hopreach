// Pulling OSM building ways over the Overpass API, and caching the result.
//
// The pull is MeshBench's environoverpass.go: a few patches per request, one
// request at a time, ways deduplicated by id across requests. It is cached
// on disk by the exact patch set, so a daily run asks Overpass once and then
// only when the repeaters (and so the patches) change, or the cache ages out.
package buildings

import (
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"hopreach/internal/propagation"
)

// MaxPullKm2 caps one pull, as MeshBench does: past this a live Overpass
// pull is more than is fair to ask of a shared public server.
const MaxPullKm2 = 8000

// patchesPerRequest is how many patches one Overpass query carries.
const patchesPerRequest = 10

// Set is one pull's result: the buildings and the ground they were pulled
// for, which is also the only ground the model knows anything about.
type Set struct {
	FetchedAt time.Time            `json:"fetched_at"`
	Source    string               `json:"source"`
	Patches   []propagation.Bounds `json:"patches"`
	Buildings []Building           `json:"buildings"`
}

// Fetcher pulls and caches building sets.
type Fetcher struct {
	OverpassURL string
	CacheDir    string
	MaxAge      time.Duration
	Client      *http.Client
	// Progress, if set, is told how many requests of the pull are done.
	Progress func(done, total int)
}

// Load returns the buildings in patches, from cache when a fresh copy for
// exactly these patches exists, from Overpass otherwise.
func (f *Fetcher) Load(ctx context.Context, patches []propagation.Bounds) (*Set, error) {
	if a := AreaKm2(patches); a > MaxPullKm2 {
		return nil, fmt.Errorf("buildings: the patches around the repeaters sum to %.0f km², past the %d km² a live Overpass pull is fair for; lower buildings.patch_km", a, MaxPullKm2)
	}
	path := filepath.Join(f.CacheDir, "buildings", cacheKey(patches)+".json.gz")
	if set, err := readSet(path); err == nil && time.Since(set.FetchedAt) < f.MaxAge {
		return set, nil
	}
	set := &Set{FetchedAt: time.Now().UTC(), Source: "OpenStreetMap (Overpass)", Patches: patches}
	seen := map[int64]bool{}
	total := (len(patches) + patchesPerRequest - 1) / patchesPerRequest
	for c := 0; c < total; c++ {
		chunk := patches[c*patchesPerRequest : min((c+1)*patchesPerRequest, len(patches))]
		body, err := f.query(ctx, overpassQuery(chunk))
		if err != nil {
			return nil, err
		}
		blds, err := parseOverpass(body, seen)
		body.Close()
		if err != nil {
			return nil, fmt.Errorf("buildings: reading the Overpass answer: %w", err)
		}
		set.Buildings = append(set.Buildings, blds...)
		if f.Progress != nil {
			f.Progress(c+1, total)
		}
	}
	if err := writeSet(path, set); err != nil {
		return nil, err
	}
	return set, nil
}

func overpassQuery(patches []propagation.Bounds) string {
	var union strings.Builder
	for _, b := range patches {
		fmt.Fprintf(&union, `way["building"](%f,%f,%f,%f);`, b.South, b.West, b.North, b.East)
	}
	return fmt.Sprintf(`[out:json][timeout:180];(%s);out geom;`, union.String())
}

// query posts one Overpass query. A busy server (429, or a 502/503/504 from
// its front end) gets two more tries, a minute apart: the pull is daily at
// most, so waiting is cheap and hammering is not.
func (f *Fetcher) query(ctx context.Context, q string) (io.ReadCloser, error) {
	for attempt := 0; ; attempt++ {
		req, err := http.NewRequestWithContext(ctx, "POST", f.OverpassURL, strings.NewReader("data="+url.QueryEscape(q)))
		if err != nil {
			return nil, err
		}
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		req.Header.Set("User-Agent", "HopReach (+https://github.com/A13xB0/hopreach)")
		resp, err := f.Client.Do(req)
		if err != nil {
			return nil, fmt.Errorf("buildings: Overpass request: %w", err)
		}
		if resp.StatusCode == http.StatusOK {
			return resp.Body, nil
		}
		resp.Body.Close()
		busy := resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode == http.StatusBadGateway ||
			resp.StatusCode == http.StatusServiceUnavailable || resp.StatusCode == http.StatusGatewayTimeout
		if !busy || attempt == 2 {
			return nil, fmt.Errorf("buildings: Overpass answered %s", resp.Status)
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(time.Minute):
		}
	}
}

// parseOverpass turns an `out geom` answer into Buildings, skipping ways
// already seen in an earlier chunk: a building priced twice is a wall paid
// twice. Relations (multipolygons) are left out, as MeshBench leaves them:
// their rings need assembly, and a mangled ring would be worse than none.
func parseOverpass(r io.Reader, seen map[int64]bool) ([]Building, error) {
	var parsed struct {
		Elements []struct {
			Type     string `json:"type"`
			ID       int64  `json:"id"`
			Geometry []struct {
				Lat float64 `json:"lat"`
				Lon float64 `json:"lon"`
			} `json:"geometry"`
			Tags map[string]string `json:"tags"`
		} `json:"elements"`
	}
	if err := json.NewDecoder(r).Decode(&parsed); err != nil {
		return nil, err
	}
	var out []Building
	for _, el := range parsed.Elements {
		if el.Type != "way" || len(el.Geometry) < 4 || seen[el.ID] {
			continue
		}
		seen[el.ID] = true
		ring := make([][2]float64, 0, len(el.Geometry))
		for _, pt := range el.Geometry {
			ring = append(ring, [2]float64{pt.Lat, pt.Lon})
		}
		if ring[0] == ring[len(ring)-1] {
			ring = ring[:len(ring)-1] // a closed way repeats its first node
		}
		out = append(out, FromOSMTags(ring, el.Tags))
	}
	return out, nil
}

func cacheKey(patches []propagation.Bounds) string {
	h := sha256.New()
	for _, b := range patches {
		fmt.Fprintf(h, "%.4f,%.4f,%.4f,%.4f;", b.South, b.North, b.West, b.East)
	}
	return fmt.Sprintf("%x", h.Sum(nil))[:16]
}

func readSet(path string) (*Set, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	zr, err := gzip.NewReader(f)
	if err != nil {
		return nil, err
	}
	var set Set
	if err := json.NewDecoder(zr).Decode(&set); err != nil {
		return nil, err
	}
	return &set, nil
}

func writeSet(path string, set *Set) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	tmp := path + ".tmp"
	f, err := os.Create(tmp)
	if err != nil {
		return err
	}
	zw := gzip.NewWriter(f)
	if err := json.NewEncoder(zw).Encode(set); err != nil {
		f.Close()
		return err
	}
	if err := zw.Close(); err != nil {
		f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}
