// Mount heights for the buildings tier. Among buildings the height of a
// repeater's antenna decides almost everything (the knife edge over the
// next roof), and nobody reports it. A repeater standing in a building is
// started on that building's roof, and its observed links may then raise
// it, never lower it, up to a mast's height above the roof: the same
// one-sided reading of evidence as Position, where an unheard link says
// little and a heard one says a lot.
package calibration

import (
	"math"

	"hopreach/internal/meshsource"
	"hopreach/internal/propagation"
)

// MountConfig bounds the search.
type MountConfig struct {
	MinLinks int     // fewer observed links than this and the start height stands
	BaseM    float64 // height for a repeater with no building under or beside it
	MastM    float64 // how far above the nearby roof the search may go
	MaxM     float64 // never above this, whatever the roof
}

// Mount radii: a building within onRoofM of the reported position is taken
// as the one the repeater stands in; one within besideM may hold its mast.
const (
	onRoofM = 10
	besideM = 30
)

// MountStart is where the search starts for a repeater at (lat, lon), and
// how high it may go: on the roof of the building it stands in, if any,
// else at BaseM; at most MastM above the tallest roof beside it.
func MountStart(cg *propagation.ClutterGrid, cfg MountConfig, lat, lon float64) (startM, ceilingM float64) {
	startM = math.Min(cfg.MaxM, math.Max(cfg.BaseM, cg.RoofNearM(lat, lon, onRoofM)))
	ceilingM = math.Min(cfg.MaxM, math.Max(cfg.BaseM, cg.RoofNearM(lat, lon, besideM))+cfg.MastM)
	return startM, math.Max(startM, ceilingM)
}

// MountSite is one repeater and what was heard of it.
type MountSite struct {
	Lat, Lon, GroundM float64
	StartM, CeilingM  float64 // from MountStart
	Links             []meshsource.ReachLink
}

// MountResult is the height chosen, above ground, and the evidence for it.
type MountResult struct {
	HeightM                 float64
	Fitted                  bool // raised above the start by observed links
	ScoreBefore, ScoreAfter float64
}

// mountStepM is the search's rung spacing.
const mountStepM = 1

// Mount picks s's antenna height. The score is Position's: each observed
// link pays, weighted by its observation count, for every decibel it falls
// short of a comfortable margin, here with the buildings in cg priced too.
// neighbourM is the far end's antenna height above its ground. The lowest
// rung that removes 90% of the shortfall the highest rung removes is
// chosen, so a repeater is raised no further than its links need.
func Mount(grid propagation.Grid, cg *propagation.ClutterGrid, p propagation.Params, cfg MountConfig, s MountSite, neighbourM func(meshsource.ReachLink) float64) MountResult {
	links := located(s.Links)
	score := func(h float64) float64 { return mountScore(grid, cg, p, s, h, links, neighbourM) }
	res := MountResult{HeightM: s.StartM, ScoreBefore: score(s.StartM)}
	res.ScoreAfter = res.ScoreBefore
	if len(links) < cfg.MinLinks || res.ScoreBefore <= 0 {
		return res
	}
	var heights, scores []float64
	best := res.ScoreBefore
	for h := s.StartM + mountStepM; h <= s.CeilingM+1e-9; h += mountStepM {
		sc := score(h)
		heights, scores = append(heights, h), append(scores, sc)
		best = math.Min(best, sc)
	}
	if best >= res.ScoreBefore {
		return res
	}
	enough := best + 0.1*(res.ScoreBefore-best)
	for i, sc := range scores {
		if sc <= enough {
			res.HeightM, res.ScoreAfter, res.Fitted = heights[i], sc, true
			break
		}
	}
	return res
}

func located(links []meshsource.ReachLink) []meshsource.ReachLink {
	var out []meshsource.ReachLink
	for _, l := range links {
		if l.Lat != nil && l.Lon != nil && l.Bottleneck > 0 {
			out = append(out, l)
		}
	}
	return out
}

func mountScore(grid propagation.Grid, cg *propagation.ClutterGrid, p propagation.Params, s MountSite, heightM float64, links []meshsource.ReachLink, neighbourM func(meshsource.ReachLink) float64) float64 {
	score := 0.0
	for _, l := range links {
		d := propagation.HaversineKm(s.Lat, s.Lon, *l.Lat, *l.Lon)
		if d < 0.01 {
			continue
		}
		lp := p
		lp.RxHeightM = neighbourM(l)
		margin := propagation.PathMarginWithClutter(grid, cg, lp, s.Lat, s.Lon, s.GroundM+heightM, *l.Lat, *l.Lon, d)
		if deficit := p.MarginGreenDB - margin; deficit > 0 {
			score += math.Log(1+float64(l.Bottleneck)) * deficit
		}
	}
	return score
}
