package planapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"math"
	"os"

	"hopreach/internal/meshmapper"
	"hopreach/internal/propagation"
)

// Tests is what people's own radio tests say about the ground a site would
// reach. Each is a map square that somebody has tried.
type Tests struct {
	Tried       int `json:"tried"`
	Failed      int `json:"failed"`
	LikelyFixed int `json:"likely_fixed"` // of those failed, going by how often the estimate comes true
}

// Tested says where the tests came from.
type Tested struct {
	Source string `json:"source"`
	AsOf   int64  `json:"as_of"` // Unix seconds
}

// testMap is the tests on one question's ground.
type testMap struct {
	from    Tested
	squares []square
	rates   [4]float64
}

type square struct {
	Place
	failed bool
}

// readTests reads the measured squares, or gives nil when there are none.
func readTests(path string) (*testMap, error) {
	if path == "" {
		return nil, nil
	}
	b, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("reading tests: %w", err)
	}
	var m meshmapper.Measured
	if err := json.Unmarshal(b, &m); err != nil {
		return nil, fmt.Errorf("reading tests: %w", err)
	}
	t := &testMap{from: Tested{Source: m.Source, AsOf: m.GeneratedAt}, rates: rates(m.Cells)}
	for _, c := range m.Cells {
		lat, lon := m.Centre(c)
		t.squares = append(t.squares, square{Place: Place{Lat: lat, Lon: lon}, failed: c.Result() == meshmapper.Failed})
	}
	return t, nil
}

// rates is how often a test worked where the estimate said none, weak, fair
// or strong. public/map/chance.js does the same sums.
func rates(cells []meshmapper.Cell) [4]float64 {
	var tried, worked, out [4]float64
	for _, c := range cells {
		if c.Predicted == meshmapper.PredictedUnknown {
			continue
		}
		i := strength(float64(c.Predicted))
		tried[i]++
		if c.Result() == meshmapper.Worked {
			worked[i]++
		}
	}
	for i := range out {
		out[i] = 0.5
		if tried[i] > 0 {
			out[i] = worked[i] / tried[i]
		}
	}
	return out
}

func strength(db float64) int {
	switch {
	case db < 0:
		return 0
	case db < 5:
		return 1
	case db < 10:
		return 2
	}
	return 3
}

func (t *testMap) source() *Tested {
	if t == nil {
		return nil
	}
	return &t.from
}

// inside keeps the tests on the ground a question is about.
func (t *testMap) inside(r *raster, a Area) *testMap {
	if t == nil {
		return nil
	}
	out := &testMap{from: t.from, rates: t.rates}
	for _, s := range t.squares {
		if _, ok := r.cellAt(s.Lat, s.Lon); ok && (len(a.Outline) == 0 || a.has(s.Place)) {
			out.squares = append(out.squares, s)
		}
	}
	return out
}

// reachedBy counts the tests a site would reach, and gives those it wouldn't.
func (t *testMap) reachedBy(ctx context.Context, grid propagation.Grid, p propagation.Params, site Place) (*Tests, *testMap, error) {
	if t == nil {
		return nil, nil, nil
	}
	margin := make([]float64, len(t.squares))
	top := grid.At(site.Lat, site.Lon) + site.MastM
	err := parallel(ctx, len(t.squares), func(i int) {
		s := t.squares[i]
		if d := site.kmTo(s.Place); d > p.MaxRangeKm {
			margin[i] = hopeless
		} else {
			margin[i] = propagation.PathMargin(grid, p, site.Lat, site.Lon, top, s.Lat, s.Lon, d)
		}
	})
	got, rest, fixed := &Tests{}, &testMap{from: t.from, rates: t.rates}, 0.0
	for i, s := range t.squares {
		if margin[i] < 0 {
			rest.squares = append(rest.squares, s)
			continue
		}
		got.Tried++
		if s.failed {
			got.Failed++
			fixed += t.rates[strength(margin[i])]
		}
	}
	got.LikelyFixed = int(math.Round(fixed))
	return got, rest, err
}
