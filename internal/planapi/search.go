package planapi

import (
	"context"
	"math"
	"runtime"
	"sync"

	"hopreach/internal/propagation"
)

// searchArea is ground cut into squares, each offering its best spots: the
// highest, and the highest that is easy to get to.
type searchArea struct {
	around  listening
	grid    propagation.Grid
	p       propagation.Params
	access  *accessMap
	allowed func(Place) bool // nil for anywhere
	spots   []spot
}

type spot struct {
	Place
	groundM float64
	access  *Access
	effort  float64
}

const lookEveryKm = 0.1

// look finds the spots within radiusKm of a place.
func (s *searchArea) look(ctx context.Context, at Place, radiusKm, squareKm, mastM float64) error {
	n := int(radiusKm / squareKm)
	rows := make([][]spot, 2*n+1)
	err := parallel(ctx, len(rows), func(i int) {
		for x := -n; x <= n; x++ {
			c := at.offset(float64(x)*squareKm, float64(i-n)*squareKm)
			if at.kmTo(c) <= radiusKm {
				rows[i] = append(rows[i], s.bestIn(c, squareKm, mastM)...)
			}
		}
	})
	for _, r := range rows {
		s.spots = append(s.spots, r...)
	}
	return err
}

func (s *searchArea) bestIn(c Place, squareKm, mastM float64) []spot {
	const easyDB = 1.0
	high, easy := spot{groundM: seaLevelM}, spot{groundM: seaLevelM}
	steps := int(squareKm / lookEveryKm)
	for y := range steps {
		for x := range steps {
			at := c.offset((float64(x)+0.5)*lookEveryKm-squareKm/2, (float64(y)+0.5)*lookEveryKm-squareKm/2)
			g := s.grid.At(at.Lat, at.Lon)
			if g <= high.groundM && g <= easy.groundM || s.allowed != nil && !s.allowed(at) {
				continue
			}
			at.MastM = mastM
			this := spot{Place: at, groundM: g, access: s.access.near(at.Lat, at.Lon)}
			this.effort = this.access.effortDB()
			higher, easier := g > high.groundM, g > easy.groundM && this.access != nil && this.effort <= easyDB
			if !higher && !easier || s.cliff(at) {
				continue
			}
			if higher {
				high = this
			}
			if easier {
				easy = this
			}
		}
	}
	var out []spot
	if high.MastM > 0 {
		out = append(out, high)
	}
	if easy.MastM > 0 && easy.Place != high.Place {
		out = append(out, easy)
	}
	return out
}

// cliff reports ground too steep to build on, or a false spike demgrid's
// repair missed, which a search for high ground would head for.
func (s *searchArea) cliff(at Place) bool {
	const (
		stepKm = 0.05
		reach  = 3
		tooFar = 80.0 // metres up in one step, about 60 degrees
	)
	var row [2*reach + 1]float64
	for y := -reach; y <= reach; y++ {
		for x := -reach; x <= reach; x++ {
			c := at.offset(float64(x)*stepKm, float64(y)*stepKm)
			g := s.grid.At(c.Lat, c.Lon)
			if x > -reach && math.Abs(g-row[x+reach-1]) > tooFar || y > -reach && math.Abs(g-row[x+reach]) > tooFar {
				return true
			}
			row[x+reach] = g
		}
	}
	return false
}

// margin is the signal to spare between two places, or -Inf out of range.
func (s *searchArea) margin(a, b Place) float64 {
	d := a.kmTo(b)
	if d > s.p.MaxRangeKm || d < 0.05 {
		return hopeless
	}
	p := s.p
	p.RxHeightM = b.MastM
	return propagation.PathMargin(s.grid, p, a.Lat, a.Lon, s.grid.At(a.Lat, a.Lon)+a.MastM, b.Lat, b.Lon, d)
}

// reaches is margin >= 0, and quicker.
func (s *searchArea) reaches(p propagation.Params, a, b Place) bool {
	d := a.kmTo(b)
	if d > p.MaxRangeKm || d < 0.05 {
		return false
	}
	p.RxHeightM = b.MastM
	return propagation.Reaches(s.grid, p, a.Lat, a.Lon, s.grid.At(a.Lat, a.Lon)+a.MastM, b.Lat, b.Lon, d)
}

const hopeless = -999.0

// parallel runs do for 0..n-1 on half the cores, leaving the rest for the map.
func parallel(ctx context.Context, n int, do func(i int)) error {
	jobs := make(chan int)
	var wg sync.WaitGroup
	for range max(1, runtime.NumCPU()/2) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := range jobs {
				if ctx.Err() == nil {
					do(i)
				}
			}
		}()
	}
	for i := range n {
		jobs <- i
	}
	close(jobs)
	wg.Wait()
	return ctx.Err()
}
