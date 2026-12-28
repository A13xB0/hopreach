package planapi

import (
	"context"
	"math"
	"sort"
)

// end is a spot that works at one end of a chain: in reach of the place, or
// of a goal.
type end struct {
	*spot
	db    float64 // the weakest link so far
	goal  int
	extra bool // a second goal is in reach too
	via   *end // the site before this one
}

// value ranks a spot: signal worth having, less the trouble of getting there.
func (e end) value() float64 {
	v := math.Min(e.db, enoughDB) - e.effort
	if e.extra {
		v += secondLinkDB
	}
	return v
}

// join looks for chains with one new site, then two, and so on, stopping at
// the first number that works.
func (s *searchArea) join(ctx context.Context, from Place, goals []Place, most int) ([]route, error) {
	starts, err := s.ends(ctx, func(at *spot) end { return end{spot: at, db: s.margin(from, at.Place)} })
	if err != nil {
		return nil, err
	}
	finishes, err := s.ends(ctx, func(at *spot) end { return s.toGoals(at, goals) })
	if err != nil {
		return nil, err
	}
	if found := s.single(from, starts, finishes); len(found) > 0 || most == 1 {
		return found, nil
	}
	starts, finishes = keepBest(starts, firstBeam), keepBest(finishes, lastBeam)
	if found, err := s.pairs(ctx, from, starts, finishes); err != nil || len(found) > 0 || most == 2 {
		return found, err
	}
	middles, err := s.ends(ctx, func(at *spot) end { return s.bestVia(at, starts) })
	if err != nil {
		return nil, err
	}
	return s.pairs(ctx, from, keepBest(middles, 2*firstBeam), finishes)
}

// ends tries every spot and keeps those with signal to spare.
func (s *searchArea) ends(ctx context.Context, try func(*spot) end) ([]end, error) {
	all := make([]end, len(s.spots))
	err := parallel(ctx, len(all), func(i int) { all[i] = try(&s.spots[i]) })
	var out []end
	for _, e := range all {
		if e.spot != nil && e.db >= 0 {
			out = append(out, e)
		}
	}
	return out, err
}

func (s *searchArea) toGoals(at *spot, goals []Place) end {
	order := make([]int, len(goals))
	for i := range order {
		order[i] = i
	}
	sort.Slice(order, func(i, j int) bool { return at.kmTo(goals[order[i]]) < at.kmTo(goals[order[j]]) })
	best := end{spot: at, db: hopeless, goal: order[0]}
	works := 0
	for _, g := range order[:min(len(order), nearGoals)] {
		m := s.margin(at.Place, goals[g])
		if m >= 0 {
			works++
		}
		if m > best.db {
			best.db, best.goal = m, g
		}
	}
	best.extra = works > 1
	return best
}

func (s *searchArea) bestVia(at *spot, starts []end) end {
	best := end{spot: at, db: hopeless}
	for i := range starts {
		if starts[i].kmTo(at.Place) < apartKm {
			continue
		}
		if m := math.Min(starts[i].db, s.margin(starts[i].Place, at.Place)); m > best.db {
			best.db, best.via = m, &starts[i]
		}
	}
	return best
}

func (s *searchArea) single(from Place, starts, finishes []end) []route {
	reached := make(map[*spot]float64, len(starts))
	for _, a := range starts {
		reached[a.spot] = a.db
	}
	var out []route
	for _, f := range finishes {
		if db, ok := reached[f.spot]; ok {
			f.db = math.Min(f.db, db)
			out = append(out, route{spots: []*spot{f.spot}, goal: f.goal, score: f.value() - perKmAwayDB*from.kmTo(f.Place)})
		}
	}
	return distinct(out)
}

func (s *searchArea) pairs(ctx context.Context, from Place, starts, finishes []end) ([]route, error) {
	found := make([][]route, len(starts))
	err := parallel(ctx, len(starts), func(i int) {
		a := starts[i]
		for _, f := range finishes {
			db := math.Min(a.db, f.db)
			if a.kmTo(f.Place) < apartKm {
				continue
			}
			if db = math.Min(db, s.margin(a.Place, f.Place)); db < 0 {
				continue
			}
			r := route{spots: append(a.chain(), f.spot), goal: f.goal}
			f.db = db
			r.score = f.value() - a.effort - perKmAwayDB*(from.kmTo(a.Place)+a.kmTo(f.Place))
			found[i] = append(found[i], r)
		}
		found[i] = distinct(found[i])
	})
	var out []route
	for _, f := range found {
		out = append(out, f...)
	}
	return distinct(out), err
}

func (e end) chain() []*spot {
	if e.via == nil {
		return []*spot{e.spot}
	}
	return append(e.via.chain(), e.spot)
}

// keepBest is the n most valuable, spread out so they aren't all one hill.
func keepBest(in []end, n int) []end {
	sort.SliceStable(in, func(i, j int) bool { return in[i].value() > in[j].value() })
	var out []end
next:
	for _, e := range in {
		for _, o := range out {
			if o.kmTo(e.Place) < findSquareKm {
				continue next
			}
		}
		if out = append(out, e); len(out) == n {
			break
		}
	}
	return out
}

// distinct is the best few that aren't the same idea twice.
func distinct(in []route) []route {
	sort.SliceStable(in, func(i, j int) bool { return in[i].score > in[j].score })
	var out []route
next:
	for _, r := range in {
		for _, o := range out {
			if r.like(o) {
				continue next
			}
		}
		if out = append(out, r); len(out) == optionsShown {
			break
		}
	}
	return out
}

// like reports whether every site is close to the matching one in o.
func (r route) like(o route) bool {
	for i := range r.spots {
		if r.spots[i].kmTo(o.spots[i].Place) >= apartKm {
			return false
		}
	}
	return true
}
