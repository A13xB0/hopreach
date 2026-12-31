package planapi

import (
	"context"
	"fmt"
	"math"
)

const maxCoverSites = 10

// CoverQuestion asks where new repeaters would fill the most gaps in an area.
type CoverQuestion struct {
	Area
	Count         int     `json:"count"`
	TargetPercent float64 `json:"target_percent,omitempty"` // stop once this much is covered
	By            string  `json:"by,omitempty"`             // "land" (default) or "homes"
	MastM         float64 `json:"mast_m,omitempty"`
	Repeaters     []Place `json:"repeaters"`
}

// CoverAnswer lists the sites in the order to build them. Each one's adds is
// what it covers beyond the repeaters there now and the sites before it. In
// its links, a repeater past the end of the question's list is an earlier site.
type CoverAnswer struct {
	Map   Map      `json:"map"`
	Sites []Site   `json:"sites"`
	Area  Progress `json:"area"`
	Tests *Tested  `json:"tests,omitempty"`
}

func (q *CoverQuestion) check() error {
	if err := q.Area.check(); err != nil {
		return err
	}
	mast := Place{Lat: 1, MastM: q.MastM}
	if err := mast.check("the new sites"); err != nil {
		return err
	}
	q.MastM = mast.MastM
	if q.Count < 1 || q.Count > maxCoverSites {
		return badRequest(fmt.Sprintf("count must be between 1 and %d", maxCoverSites))
	}
	if q.TargetPercent < 0 || q.TargetPercent > 100 {
		return badRequest("target_percent must be between 0 and 100")
	}
	if q.By != "" && q.By != "land" && q.By != "homes" {
		return badRequest(`by must be "land" or "homes"`)
	}
	if q.By == "homes" && len(q.Homes) == 0 {
		return badRequest("there are no homes to go by")
	}
	return checkRepeaters(q.Repeaters)
}

func (h *Handler) cover(ctx context.Context, q CoverQuestion) (CoverAnswer, error) {
	if err := q.check(); err != nil {
		return CoverAnswer{}, err
	}
	p := h.cfg.Propagation
	h.useKnown(q.Repeaters)
	hear := q.toHear(p)
	area := h.newRaster(around(q.corners(), 1))
	near := area.within(q.Repeaters, p.MaxRangeKm)
	loaded := around(append(area.corners(), near...), 1)
	grid, err := h.load(loaded)
	if err != nil {
		return CoverAnswer{}, err
	}
	defer grid.Close()
	area.readGround(grid)
	now, err := area.covered(ctx, grid, hear, near)
	if err != nil {
		return CoverAnswer{}, err
	}

	in := q.tally(area)
	progress, err := q.start(ctx, in, grid, p, near, now)
	if err != nil {
		return CoverAnswer{}, err
	}
	s := &searchArea{around: h.around, grid: grid, p: p, access: h.access, allowed: q.has}
	mid, km := q.circle()
	if err := s.look(ctx, mid, km, math.Max(1, km/14), q.MastM); err != nil {
		return CoverAnswer{}, err
	}
	fill, err := s.filler(ctx, hear, in.gaps(now, q.By == "homes"))
	if err != nil {
		return CoverAnswer{}, err
	}

	tests := h.tests(area, q.Area, loaded)
	out := CoverAnswer{Map: area.toMap(now), Sites: []Site{}, Area: *progress, Tests: tests.source()}
	mesh := append([]Place(nil), q.Repeaters...)
	for reached := out.Area.Before; len(out.Sites) < q.Count && !q.enough(reached, out.Area.Total); {
		best := fill.next(now, mesh)
		if best == nil {
			break
		}
		site, would, err := h.describe(ctx, area, grid, hear, best.Place, now, mesh)
		if err != nil {
			return CoverAnswer{}, err
		}
		if site.Tests, tests, err = tests.reachedBy(ctx, grid, p, best.Place); err != nil {
			return CoverAnswer{}, err
		}
		now = now.or(would)
		mesh = append(mesh, best.Place)
		reached = in.of(now)
		out.Sites = append(out.Sites, site)
		out.Area.Steps = append(out.Area.Steps, reached)
	}
	return out, nil
}

func (q *CoverQuestion) enough(got, all Reach) bool {
	if q.TargetPercent == 0 {
		return false
	}
	if q.By == "homes" {
		return got.Homes >= all.Homes*q.TargetPercent/100
	}
	return got.Km2 >= all.Km2*q.TargetPercent/100
}

func (c cells) or(d cells) cells {
	out := make(cells, len(c))
	for i := range c {
		out[i] = c[i] || d[i]
	}
	return out
}
