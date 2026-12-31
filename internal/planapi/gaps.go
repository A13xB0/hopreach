package planapi

import (
	"context"
	"sort"

	"hopreach/internal/propagation"
)

// gap is an uncovered cell, standing in for others near it.
type gap struct {
	Place
	cell   int
	weight float64
}

const (
	gapsTried = 1500
	handHeldM = 2.0 // someone holding a radio
)

// gaps picks up to about gapsTried cells to judge spots on, weighted by the
// land or homes they stand for. Those already in now are left out.
func (t *tally) gaps(now cells, byHomes bool) []gap {
	weight := func(i int) float64 {
		switch {
		case now[i]:
			return 0
		case byHomes:
			return t.homes[i]
		case t.land[i]:
			return 1
		}
		return 0
	}
	n := 0
	for i := range t.land {
		if weight(i) > 0 {
			n++
		}
	}
	every := n/gapsTried + 1
	var out []gap
	seen := 0
	for i := range t.land {
		w := weight(i)
		if w == 0 {
			continue
		}
		if seen%every == 0 {
			lat, lon := t.r.centre(i%t.r.w, i/t.r.w)
			out = append(out, gap{Place: Place{Lat: lat, Lon: lon, MastM: handHeldM}, cell: i})
		}
		out[len(out)-1].weight += w
		seen++
	}
	return out
}

// filler knows which gaps each spot would fill, so that choosing the next site
// is only adding up.
type filler struct {
	*searchArea
	gaps  []gap
	fills [][]int32 // for each spot, indexes into gaps
}

func (s *searchArea) filler(ctx context.Context, p propagation.Params, gaps []gap) (*filler, error) {
	f := &filler{searchArea: s, gaps: gaps, fills: make([][]int32, len(s.spots))}
	err := parallel(ctx, len(s.spots), func(i int) {
		for j := range gaps {
			g := gaps[j].Place
			if s.reaches(s.around.at(p, g.Lat, g.Lon), s.spots[i].Place, g) {
				f.fills[i] = append(f.fills[i], int32(j))
			}
		}
	})
	return f, err
}

// next is the spot filling most of what is still open, among those in reach of
// the mesh. nil when none of them helps.
func (f *filler) next(now cells, mesh []Place) *spot {
	const awkwardShare = 0.04
	gain := make([]float64, len(f.spots))
	order := make([]int, len(f.spots))
	for i := range f.spots {
		order[i] = i
		for _, j := range f.fills[i] {
			if g := f.gaps[j]; !now[g.cell] {
				gain[i] += g.weight
			}
		}
		gain[i] *= 1 - awkwardShare*f.spots[i].effort
	}
	sort.SliceStable(order, func(a, b int) bool { return gain[order[a]] > gain[order[b]] })
	for _, i := range order {
		if gain[i] <= 0 {
			return nil
		}
		if at := &f.spots[i]; len(mesh) == 0 || f.toGoals(at, mesh).db >= 0 {
			return at
		}
	}
	return nil
}
