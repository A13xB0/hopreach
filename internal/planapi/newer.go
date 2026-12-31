package planapi

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"sort"
	"time"

	"hopreach/internal/propagation"
)

const (
	recordsSettle = 7 * 24 * time.Hour // everything looks new when records begin
	newerShown    = 5
)

// Newer is a repeater first heard after some of the failed tests it should
// now reach.
type Newer struct {
	Name       string `json:"name"`
	FirstHeard int64  `json:"first_heard"` // Unix seconds
	Tests      int    `json:"tests"`
}

type newcomer struct {
	Place
	name  string
	first int64
}

// readNewcomers reads the map's own repeaters, leaving out those that may be
// older than the records.
func readNewcomers(path string, mastM float64) ([]newcomer, error) {
	if path == "" {
		return nil, nil
	}
	b, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("reading repeaters: %w", err)
	}
	var file struct {
		Features []struct {
			Geometry struct {
				Coordinates []float64 `json:"coordinates"`
			} `json:"geometry"`
			Properties struct {
				Name      string    `json:"name"`
				FirstSeen time.Time `json:"first_seen"`
			} `json:"properties"`
		} `json:"features"`
	}
	if err := json.Unmarshal(b, &file); err != nil {
		return nil, fmt.Errorf("reading repeaters: %w", err)
	}
	var all []newcomer
	var began int64
	for _, f := range file.Features {
		if len(f.Geometry.Coordinates) < 2 || f.Properties.FirstSeen.IsZero() {
			continue
		}
		n := newcomer{name: f.Properties.Name, first: f.Properties.FirstSeen.Unix(),
			Place: Place{Lat: f.Geometry.Coordinates[1], Lon: f.Geometry.Coordinates[0], MastM: mastM}}
		if len(all) == 0 || n.first < began {
			began = n.first
		}
		all = append(all, n)
	}
	var out []newcomer
	for _, n := range all {
		if n.first > began+int64(recordsSettle.Seconds()) {
			out = append(out, n)
		}
	}
	return out, nil
}

// newerThan finds the nearest repeater that should reach a square and was
// first heard after it was tested, or gives -1.
func (t *testMap) newerThan(grid propagation.Grid, p propagation.Params, s square) int {
	type near struct {
		i  int
		km float64
	}
	p = t.around.at(p, s.Lat, s.Lon)
	var able []near
	for i, n := range t.newcomers {
		if d := n.kmTo(s.Place); n.first > s.seen && d <= p.MaxRangeKm {
			able = append(able, near{i, d})
		}
	}
	sort.Slice(able, func(i, j int) bool { return able[i].km < able[j].km })
	for _, a := range able {
		n := t.newcomers[a.i]
		if propagation.PathMargin(grid, p, n.Lat, n.Lon, grid.At(n.Lat, n.Lon)+n.MastM, s.Lat, s.Lon, a.km) >= 0 {
			return a.i
		}
	}
	return -1
}

// newer lists the repeaters behind the counts, those with most tests first.
func (t *testMap) newer(counts map[int]int) []Newer {
	var out []Newer
	for i, n := range counts {
		out = append(out, Newer{Name: t.newcomers[i].name, FirstHeard: t.newcomers[i].first, Tests: n})
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].Tests > out[j].Tests || out[i].Tests == out[j].Tests && out[i].Name < out[j].Name
	})
	return out[:min(len(out), newerShown)]
}
