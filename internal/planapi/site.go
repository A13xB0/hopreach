package planapi

import (
	"context"
	"fmt"
	"sort"

	"hopreach/internal/propagation"
)

const (
	maxSites      = 10
	maxRepeaters  = 600
	maxSpreadKm   = 120.0
	defaultAreaKm = 35.0
	maxAreaKm     = 60.0

	linksShown   = 12
	profileSteps = 60 // enough to draw a small slice
)

// SiteQuestion asks what a repeater at each site would add to those already
// there.
type SiteQuestion struct {
	Sites     []Place `json:"sites"`
	Repeaters []Place `json:"repeaters"`
	AreaKm    float64 `json:"area_km,omitempty"` // how far around the sites to look
	Area              // or an outline to look inside instead
}

// SiteAnswer compares the sites over one shared map.
type SiteAnswer struct {
	Map   Map       `json:"map"`
	Sites []Site    `json:"sites"`
	Area  *Progress `json:"area,omitempty"` // with an outline: the sites added in turn
	Tests *Tested   `json:"tests,omitempty"`
}

// Site is what one of them would do on its own.
type Site struct {
	Place
	GroundM   float64    `json:"ground_m"`
	CoversKm2 float64    `json:"covers_km2"`
	AddsKm2   float64    `json:"adds_km2"` // covered by this site and nothing else
	Adds      []byte     `json:"adds"`     // one bit per map cell
	Links     []SiteLink `json:"links"`    // best first
	Access    *Access    `json:"access,omitempty"`
	Tests     *Tests     `json:"tests,omitempty"`
}

// SiteLink is a predicted link from a site to a repeater already there.
type SiteLink struct {
	Repeater   int       `json:"repeater"` // index into the question's repeaters
	DistanceKm float64   `json:"distance_km"`
	MarginDB   float64   `json:"margin_db"`
	GroundM    []float64 `json:"ground_m"` // from the site to the repeater
}

func (q *SiteQuestion) check() error {
	if len(q.Sites) == 0 || len(q.Sites) > maxSites {
		return badRequest(fmt.Sprintf("give between 1 and %d sites", maxSites))
	}
	if err := q.checkSpare(); err != nil {
		return err
	}
	if len(q.Outline) > 0 {
		if err := q.Area.check(); err != nil {
			return err
		}
	}
	for i := range q.Sites {
		if err := q.Sites[i].check(fmt.Sprintf("site %d", i+1)); err != nil {
			return err
		}
		if d := q.Sites[0].kmTo(q.Sites[i]); d > maxSpreadKm {
			return badRequest(fmt.Sprintf("those sites are %.0f km apart, too far to compare on one map", d))
		}
	}
	if err := checkRepeaters(q.Repeaters); err != nil {
		return err
	}
	if q.AreaKm == 0 {
		q.AreaKm = defaultAreaKm
	}
	if q.AreaKm < 5 || q.AreaKm > maxAreaKm {
		return badRequest(fmt.Sprintf("area_km must be between 5 and %.0f", maxAreaKm))
	}
	return nil
}

func checkRepeaters(all []Place) error {
	if len(all) > maxRepeaters {
		return badRequest(fmt.Sprintf("too many repeaters, the most is %d", maxRepeaters))
	}
	for i := range all {
		if err := all[i].check(fmt.Sprintf("repeater %d", i)); err != nil {
			return err
		}
	}
	return nil
}

// bounds is what the map shows.
func (q *SiteQuestion) bounds() propagation.Bounds {
	if len(q.Outline) > 0 {
		return around(append(q.corners(), q.Sites...), 1)
	}
	return around(q.Sites, q.AreaKm)
}

func (h *Handler) site(ctx context.Context, q SiteQuestion) (SiteAnswer, error) {
	if err := q.check(); err != nil {
		return SiteAnswer{}, err
	}
	h.useKnown(q.Repeaters)
	p := q.toHear(h.cfg.Propagation)
	area := h.newRaster(q.bounds())
	near := area.within(q.Repeaters, p.MaxRangeKm)

	loaded := around(append(area.corners(), near...), 1)
	grid, err := h.load(loaded)
	if err != nil {
		return SiteAnswer{}, err
	}
	defer grid.Close()

	area.readGround(grid)
	now, err := area.covered(ctx, grid, p, near)
	if err != nil {
		return SiteAnswer{}, err
	}
	out := SiteAnswer{Map: area.toMap(now)}
	var in *tally
	if len(q.Outline) > 0 {
		in = q.tally(area)
		if out.Area, err = q.start(ctx, in, grid, h.cfg.Propagation, near, now); err != nil {
			return SiteAnswer{}, err
		}
	}
	tests := h.tests(area, q.Area, loaded)
	out.Tests = tests.source()
	sofar := now
	for _, s := range q.Sites {
		site, would, err := h.describe(ctx, area, grid, p, s, now, q.Repeaters)
		if err != nil {
			return SiteAnswer{}, err
		}
		if site.Tests, _, err = tests.reachedBy(ctx, grid, h.cfg.Propagation, s); err != nil {
			return SiteAnswer{}, err
		}
		out.Sites = append(out.Sites, site)
		if in != nil {
			sofar = sofar.or(would)
			out.Area.Steps = append(out.Area.Steps, in.of(sofar))
		}
	}
	return out, nil
}

// describe says what a site would do for ground already covered by now, and
// which cells it would cover.
func (h *Handler) describe(ctx context.Context, area *raster, grid propagation.Grid, hear propagation.Params, s Place, now cells, repeaters []Place) (Site, cells, error) {
	would, err := area.covered(ctx, grid, hear, []Place{s})
	if err != nil {
		return Site{}, nil, err
	}
	adds := would.minus(now)
	return Site{
		Place: s, GroundM: round(grid.At(s.Lat, s.Lon), 0),
		CoversKm2: round(area.km2(would), 0), AddsKm2: round(area.km2(adds), 0), Adds: adds.pack(),
		Links: links(grid, h.cfg.Propagation, s, repeaters), Access: h.access.near(s.Lat, s.Lon),
	}, would, nil
}

// links predicts the site's best links. Those with no real chance are left out.
func links(grid propagation.Grid, p propagation.Params, s Place, repeaters []Place) []SiteLink {
	const hopelessDB = -10
	out := []SiteLink{}
	for i, r := range repeaters {
		if d := s.kmTo(r); d > p.MaxRangeKm || d < 0.05 {
			continue
		}
		g := propagation.SampleGround(grid, s.Lat, s.Lon, r.Lat, r.Lon)
		if m := g.Evaluate(p, s.MastM, r.MastM).MarginDB + r.gainDB; m >= hopelessDB {
			out = append(out, SiteLink{Repeater: i, DistanceKm: round(g.DistanceKm, 1), MarginDB: round(m, 1), GroundM: thin(g.HeightM)})
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].MarginDB > out[j].MarginDB })
	return out[:min(len(out), linksShown)]
}

// thin keeps about profileSteps heights, taking the highest of each group so
// a narrow ridge isn't lost, and both ends exactly.
func thin(h []float64) []float64 {
	last := len(h) - 1
	steps := min(last, profileSteps)
	out := make([]float64, steps+1)
	for i := range out {
		at := i * last / steps
		top := h[at]
		if i > 0 && i < steps {
			for _, v := range h[at : (i+1)*last/steps] {
				top = max(top, v)
			}
		}
		out[i] = round(top, 1)
	}
	return out
}
