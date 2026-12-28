package planapi

import (
	"context"
	"fmt"
	"math"
)

const (
	maxCoverKm    = 30.0
	minCoverKm    = 3.0
	maxCoverSites = 4
	samplesInArea = 900 // points a spot is judged on
	awkwardShare  = 0.04
)

// CoverQuestion asks where new repeaters would fill the most gaps near a place.
type CoverQuestion struct {
	Centre    Place   `json:"centre"`
	RadiusKm  float64 `json:"radius_km"`
	Count     int     `json:"count"`
	MastM     float64 `json:"mast_m,omitempty"`
	Repeaters []Place `json:"repeaters"`
}

// CoverAnswer lists the sites in the order to build them. Each one's adds is
// what it covers beyond the repeaters there now and the sites before it. In
// its links, a repeater past the end of the question's list is an earlier site.
type CoverAnswer struct {
	Map       Map     `json:"map"`
	Sites     []Site  `json:"sites"`
	LandKm2   float64 `json:"land_km2"` // inside the circle, like the two below
	BeforeKm2 float64 `json:"before_km2"`
	AfterKm2  float64 `json:"after_km2"`
}

func (q *CoverQuestion) check() error {
	q.Centre.MastM = q.MastM
	if err := q.Centre.check("centre"); err != nil {
		return err
	}
	q.MastM = q.Centre.MastM
	if q.RadiusKm < minCoverKm || q.RadiusKm > maxCoverKm {
		return badRequest(fmt.Sprintf("radius_km must be between %.0f and %.0f", minCoverKm, maxCoverKm))
	}
	if q.Count < 1 || q.Count > maxCoverSites {
		return badRequest(fmt.Sprintf("count must be between 1 and %d", maxCoverSites))
	}
	if len(q.Repeaters) > maxRepeaters {
		return badRequest(fmt.Sprintf("too many repeaters, the most is %d", maxRepeaters))
	}
	for i := range q.Repeaters {
		if err := q.Repeaters[i].check(fmt.Sprintf("repeater %d", i)); err != nil {
			return err
		}
	}
	return nil
}

func (h *Handler) cover(ctx context.Context, q CoverQuestion) (CoverAnswer, error) {
	if err := q.check(); err != nil {
		return CoverAnswer{}, err
	}
	p := h.cfg.Propagation
	area := newRaster(around([]Place{q.Centre}, q.RadiusKm*1.1))
	near := area.within(q.Repeaters, p.MaxRangeKm)
	grid, err := h.load(around(append(area.corners(), near...), 1))
	if err != nil {
		return CoverAnswer{}, err
	}
	defer grid.Close()
	area.readGround(grid)
	now, err := area.covered(ctx, grid, p, near)
	if err != nil {
		return CoverAnswer{}, err
	}
	spots, err := newSearchArea(ctx, grid, p, h.access, q.Centre, q.RadiusKm, math.Max(1, q.RadiusKm/12), q.MastM)
	if err != nil {
		return CoverAnswer{}, err
	}

	inside := area.inside(q.Centre, q.RadiusKm)
	out := CoverAnswer{Map: area.toMap(now), Sites: []Site{}, LandKm2: round(area.km2(inside), 0), BeforeKm2: round(area.km2(inside.both(now)), 0)}
	mesh := append([]Place(nil), q.Repeaters...)
	for range q.Count {
		best, err := spots.fillMost(ctx, area.samples(inside.minus(now)), mesh)
		if err != nil {
			return CoverAnswer{}, err
		}
		if best == nil {
			break
		}
		site, would, err := h.describe(ctx, area, grid, best.Place, now, mesh)
		if err != nil {
			return CoverAnswer{}, err
		}
		out.Sites = append(out.Sites, site)
		now = now.or(would)
		mesh = append(mesh, best.Place)
	}
	out.AfterKm2 = round(area.km2(inside.both(now)), 0)
	return out, nil
}

// fillMost is the spot covering most of the gaps, among those that would
// themselves be in reach of the mesh. nil when none of them helps.
func (s *searchArea) fillMost(ctx context.Context, gaps, mesh []Place) (*spot, error) {
	gain := make([]float64, len(s.spots))
	err := parallel(ctx, len(gain), func(i int) {
		at := &s.spots[i]
		for _, g := range gaps {
			if s.reaches(at.Place, g) {
				gain[i]++
			}
		}
		gain[i] *= 1 - awkwardShare*at.effort
		if len(mesh) > 0 && gain[i] > 0 && s.toGoals(at, mesh).db < 0 {
			gain[i] = 0
		}
	})
	var best *spot
	most := 0.0
	for i, g := range gain {
		if g > most {
			best, most = &s.spots[i], g
		}
	}
	return best, err
}

// inside marks the land within km of a place.
func (r *raster) inside(at Place, km float64) cells {
	out := make(cells, len(r.ground))
	for i := range out {
		lat, lon := r.centre(i%r.w, i/r.w)
		out[i] = r.land(i) && at.kmTo(Place{Lat: lat, Lon: lon}) <= km
	}
	return out
}

// samples is an even spread of the marked cells, as someone holding a radio.
func (r *raster) samples(c cells) []Place {
	n := 0
	for _, on := range c {
		if on {
			n++
		}
	}
	every := max(1, n/samplesInArea)
	var out []Place
	seen := 0
	for i, on := range c {
		if !on {
			continue
		}
		if seen%every == 0 {
			lat, lon := r.centre(i%r.w, i/r.w)
			out = append(out, Place{Lat: lat, Lon: lon, MastM: handHeldM})
		}
		seen++
	}
	return out
}

const handHeldM = 2.0

func (c cells) both(d cells) cells { return c.combine(d, func(a, b bool) bool { return a && b }) }
func (c cells) or(d cells) cells   { return c.combine(d, func(a, b bool) bool { return a || b }) }

func (c cells) combine(d cells, f func(a, b bool) bool) cells {
	out := make(cells, len(c))
	for i := range c {
		out[i] = f(c[i], d[i])
	}
	return out
}
