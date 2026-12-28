package planapi

import (
	"context"
	"runtime"
	"sync"

	"hopreach/internal/propagation"
)

// searchArea is ground cut into squares, each offering its best spots: the
// highest, and the highest that is easy to get to.
type searchArea struct {
	grid  propagation.Grid
	p     propagation.Params
	spots []spot
}

type spot struct {
	Place
	groundM float64
	access  *Access
	effort  float64
}

const lookEveryKm = 0.1

// newSearchArea finds the spots within radiusKm of a place.
func newSearchArea(ctx context.Context, grid propagation.Grid, p propagation.Params, access *accessMap, at Place, radiusKm, squareKm, mastM float64) (*searchArea, error) {
	s := &searchArea{grid: grid, p: p}
	n := int(radiusKm / squareKm)
	rows := make([][]spot, 2*n+1)
	err := parallel(ctx, len(rows), func(i int) {
		for x := -n; x <= n; x++ {
			c := at.offset(float64(x)*squareKm, float64(i-n)*squareKm)
			if at.kmTo(c) <= radiusKm {
				rows[i] = append(rows[i], bestIn(grid, access, c, squareKm, mastM)...)
			}
		}
	})
	for _, r := range rows {
		s.spots = append(s.spots, r...)
	}
	return s, err
}

func bestIn(grid propagation.Grid, access *accessMap, c Place, squareKm, mastM float64) []spot {
	const easyDB = 1.0
	high, easy := spot{groundM: seaLevelM}, spot{groundM: seaLevelM}
	steps := int(squareKm / lookEveryKm)
	for y := range steps {
		for x := range steps {
			at := c.offset((float64(x)+0.5)*lookEveryKm-squareKm/2, (float64(y)+0.5)*lookEveryKm-squareKm/2)
			g := grid.At(at.Lat, at.Lon)
			if g <= high.groundM && g <= easy.groundM {
				continue
			}
			at.MastM = mastM
			s := spot{Place: at, groundM: g, access: access.near(at.Lat, at.Lon)}
			s.effort = s.access.effortDB()
			if g > high.groundM {
				high = s
			}
			if g > easy.groundM && s.access != nil && s.effort <= easyDB {
				easy = s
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
func (s *searchArea) reaches(a, b Place) bool {
	d := a.kmTo(b)
	if d > s.p.MaxRangeKm || d < 0.05 {
		return false
	}
	p := s.p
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
