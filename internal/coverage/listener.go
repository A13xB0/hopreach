package coverage

import (
	"math"

	"hopreach/internal/clutter"
	"hopreach/internal/compute"
	"hopreach/internal/demgrid"
	"hopreach/internal/propagation"
)

// Ground is what's around people listening, and what it costs them.
type Ground struct {
	Map  *clutter.Map
	Loss clutter.Loss
}

// takeFrom lowers a map's margins to what someone on the ground would get.
func (g Ground) takeFrom(margins []float32, width, height int, b propagation.Bounds) {
	for y := range height {
		lat := b.North - (float64(y)+0.5)/float64(height)*(b.North-b.South)
		for x := range width {
			m := &margins[y*width+x]
			if math.IsNaN(float64(*m)) {
				continue
			}
			lon := b.West + (float64(x)+0.5)/float64(width)*(b.East-b.West)
			if *m -= float32(g.Map.At(lat, lon, g.Loss)); *m < 0 {
				*m = float32(math.NaN())
			}
		}
	}
}

// strongest is the best margin at each pixel. Repeaters are drawn together with
// others whose antennas do as well, as that is one setting for a whole pass.
func strongest(engine *compute.Engine, grid *demgrid.Grid, sites []propagation.Site, b propagation.Bounds, width, height int, p propagation.Params, progress func(done, total int)) ([]float32, error) {
	var gains []float64
	with := map[float64][]propagation.Site{}
	for _, s := range sites {
		if with[s.GainDB] == nil {
			gains = append(gains, s.GainDB)
		}
		with[s.GainDB] = append(with[s.GainDB], s)
	}
	if len(gains) == 0 {
		gains = []float64{0}
	}
	var best []float32
	drawn := 0
	for _, g := range gains {
		q := p.WithGain(g)
		m, err := engine.Margins(grid, with[g], b, width, height, propagation.LinkBudgetMaxRangeKm(q), q, func(done, total int) {
			if progress != nil {
				progress((drawn*total+len(with[g])*done)/max(1, len(sites)), total)
			}
		})
		if err != nil {
			return nil, err
		}
		drawn += len(with[g])
		if best == nil {
			best = m
			continue
		}
		for i, v := range m {
			if !(best[i] >= v) && !math.IsNaN(float64(v)) { // true when best has none
				best[i] = v
			}
		}
	}
	return best, nil
}
