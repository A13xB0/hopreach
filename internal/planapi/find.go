package planapi

import (
	"context"
	"fmt"
	"math"
	"sort"

	"hopreach/internal/propagation"
)

const (
	maxNewSites   = 3
	optionsShown  = 3
	apartKm       = 2.0 // closer than this, two suggestions are the same one
	nearGoals     = 40  // how many of the nearest repeaters a spot is tried against
	firstBeam     = 120 // spots kept at each end when more than one site is needed
	lastBeam      = 300
	findSquareKm  = 1.0
	minFindKm     = 15.0
	maxFindKm     = 40.0
	enoughDB      = 12.0 // more than this isn't worth a worse spot
	perKmAwayDB   = 0.1
	secondLinkDB  = 2.0
	maxNowLinks   = 5
	nowHopelessDB = -20.0
	maxIdeas      = 6
)

// FindQuestion asks where new repeaters would join a place to the mesh.
type FindQuestion struct {
	From   Place   `json:"from"`
	Goals  []Place `json:"goals"`             // reaching any one of these is enough
	MaxNew int     `json:"max_new,omitempty"` // 1 to 3, 2 if left out
	MastM  float64 `json:"mast_m,omitempty"`  // for the new sites
	Ideas  []Place `json:"ideas,omitempty"`   // spots the caller wants tried as well
}

// FindAnswer has the links the place would have today, and up to three ways of
// joining it, best first, all using the fewest new sites that work.
type FindAnswer struct {
	Now     []NowLink `json:"now"`
	Options []Option  `json:"options"`
	Ideas   []Option  `json:"ideas"` // one for each asked about, however poor
	Model   Model     `json:"model"`
}

// NowLink is a link with nothing new built.
type NowLink struct {
	Goal       int       `json:"goal"`
	DistanceKm float64   `json:"distance_km"`
	MarginDB   float64   `json:"margin_db"`
	MastM      *int      `json:"mast_needed_m"` // at the place alone, for a margin of 0; null when 30m isn't enough
	GroundM    []float64 `json:"ground_m"`
}

// Option is a chain from the place, through Sites in order, to a goal.
type Option struct {
	Sites []FoundSite `json:"sites"`
	Goal  int         `json:"goal"`
	Hops  []Hop       `json:"hops"` // one more than Sites
}

// FoundSite is a suggested spot.
type FoundSite struct {
	Place
	GroundM float64 `json:"ground_m"`
	Access  *Access `json:"access,omitempty"`
}

// Hop is one link of an option.
type Hop struct {
	DistanceKm float64   `json:"distance_km"`
	MarginDB   float64   `json:"margin_db"`
	GroundM    []float64 `json:"ground_m"`
}

func (q *FindQuestion) check() error {
	if err := q.From.check("from"); err != nil {
		return err
	}
	if len(q.Goals) == 0 || len(q.Goals) > maxRepeaters {
		return badRequest(fmt.Sprintf("give between 1 and %d goals", maxRepeaters))
	}
	for i := range q.Goals {
		if err := q.Goals[i].check(fmt.Sprintf("goal %d", i)); err != nil {
			return err
		}
	}
	if q.MaxNew == 0 {
		q.MaxNew = 2
	}
	if q.MaxNew < 1 || q.MaxNew > maxNewSites {
		return badRequest(fmt.Sprintf("max_new must be between 1 and %d", maxNewSites))
	}
	at := Place{Lat: q.From.Lat, Lon: q.From.Lon, MastM: q.MastM}
	if err := at.check("new sites"); err != nil {
		return err
	}
	q.MastM = at.MastM
	if len(q.Ideas) > maxIdeas {
		return badRequest(fmt.Sprintf("too many ideas, the most is %d", maxIdeas))
	}
	for i := range q.Ideas {
		if q.Ideas[i].MastM == 0 {
			q.Ideas[i].MastM = q.MastM
		}
		if err := q.Ideas[i].check(fmt.Sprintf("idea %d", i+1)); err != nil {
			return err
		}
		if d := q.From.kmTo(q.Ideas[i]); d > maxFindKm || d < 0.05 {
			return badRequest(fmt.Sprintf("idea %d has to be between 50 m and %.0f km from the place", i+1, maxFindKm))
		}
	}
	return nil
}

func (h *Handler) find(ctx context.Context, q FindQuestion) (FindAnswer, error) {
	if err := q.check(); err != nil {
		return FindAnswer{}, err
	}
	p := h.cfg.Propagation
	nearest := math.Inf(1)
	for _, g := range q.Goals {
		nearest = min(nearest, q.From.kmTo(g))
	}
	if limit := maxFindKm + p.MaxRangeKm; nearest > limit {
		return FindAnswer{}, badRequest(fmt.Sprintf("the nearest repeater is %.0f km away, too far to look for a way across", nearest))
	}
	radius := min(max(nearest, minFindKm), maxFindKm)
	reach := newRaster(around([]Place{q.From}, radius)).within(q.Goals, p.MaxRangeKm)
	grid, err := h.load(around(append(append(reach, q.From), q.Ideas...), radius+1))
	if err != nil {
		return FindAnswer{}, err
	}
	defer grid.Close()

	area := &searchArea{grid: grid, p: p, access: h.access}
	if err := area.look(ctx, q.From, radius, findSquareKm, q.MastM); err != nil {
		return FindAnswer{}, err
	}
	routes, err := area.join(ctx, q.From, q.Goals, q.MaxNew)
	if err != nil {
		return FindAnswer{}, err
	}
	out := FindAnswer{Now: nowLinks(grid, p, q.From, q.Goals), Options: []Option{}, Ideas: []Option{}, Model: modelOf(p)}
	for _, at := range q.Ideas {
		s := &spot{Place: at, groundM: grid.At(at.Lat, at.Lon), access: h.access.near(at.Lat, at.Lon)}
		r := route{spots: []*spot{s}, goal: area.toGoals(s, q.Goals).goal}
		out.Ideas = append(out.Ideas, r.option(grid, p, q.From, q.Goals))
	}
	for _, r := range routes {
		out.Options = append(out.Options, r.option(grid, p, q.From, q.Goals))
	}
	return out, nil
}

// nowLinks is the best the place could do as things stand.
func nowLinks(grid propagation.Grid, p propagation.Params, from Place, goals []Place) []NowLink {
	out := []NowLink{}
	for i, g := range goals {
		d := from.kmTo(g)
		if d > p.MaxRangeKm || d < 0.05 {
			continue
		}
		ground := propagation.SampleGround(grid, from.Lat, from.Lon, g.Lat, g.Lon)
		m := ground.Evaluate(p, from.MastM, g.MastM).MarginDB
		if m < nowHopelessDB {
			continue
		}
		l := NowLink{Goal: i, DistanceKm: round(d, 1), MarginDB: round(m, 1), GroundM: thin(ground.HeightM)}
		for mast := int(math.Ceil(from.MastM)); mast <= maxAdvisedMastM; mast++ {
			if ground.Evaluate(p, float64(mast), g.MastM).MarginDB >= 0 {
				l.MastM = &mast
				break
			}
		}
		out = append(out, l)
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].MarginDB > out[j].MarginDB })
	return out[:min(len(out), maxNowLinks)]
}

// route is a chain of spots ending at a goal, and how good it is.
type route struct {
	spots []*spot
	goal  int
	score float64
}

func (r route) option(grid propagation.Grid, p propagation.Params, from Place, goals []Place) Option {
	o := Option{Goal: r.goal}
	at := from
	hop := func(to Place) {
		g := propagation.SampleGround(grid, at.Lat, at.Lon, to.Lat, to.Lon)
		o.Hops = append(o.Hops, Hop{DistanceKm: round(g.DistanceKm, 1), MarginDB: round(g.Evaluate(p, at.MastM, to.MastM).MarginDB, 1), GroundM: thin(g.HeightM)})
		at = to
	}
	for _, s := range r.spots {
		o.Sites = append(o.Sites, FoundSite{Place: s.Place, GroundM: round(s.groundM, 0), Access: s.access})
		hop(s.Place)
	}
	hop(goals[r.goal])
	return o
}
