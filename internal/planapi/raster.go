package planapi

import (
	"context"
	"math"
	"runtime"
	"sort"
	"sync"
	"sync/atomic"

	"hopreach/internal/propagation"
)

const (
	rasterCells = 200 // along the longer side
	blockCells  = 8   // cells sharing one nearest-first list of repeaters
	seaLevelM   = 0.5 // ground at or below this is drawn, and counted, as water
)

// Map is the ground under an answer, row by row from the north-west corner.
type Map struct {
	South      float64 `json:"south"`
	North      float64 `json:"north"`
	West       float64 `json:"west"`
	East       float64 `json:"east"`
	Width      int     `json:"width"`
	Height     int     `json:"height"`
	LandKm2    float64 `json:"land_km2"`
	CoveredKm2 float64 `json:"covered_km2"`
	Relief     []byte  `json:"relief"`  // 0 for water, else 1 + height/5m, capped at 255
	Covered    []byte  `json:"covered"` // one bit per cell, lowest bit first
}

// raster is a grid of roughly square cells over an area.
type raster struct {
	b       propagation.Bounds
	w, h    int
	cellKm2 float64
	ground  []float64
	around  listening
}

// cells marks a set of raster cells.
type cells []bool

func (h *Handler) newRaster(b propagation.Bounds) *raster {
	r := newRaster(b)
	r.around = h.around
	return r
}

func newRaster(b propagation.Bounds) *raster {
	hKm := (b.North - b.South) * kmPerDegLat
	wKm := (b.East - b.West) * kmPerDegLon((b.North+b.South)/2)
	cell := math.Max(hKm, wKm) / rasterCells
	r := &raster{b: b, w: max(1, int(math.Round(wKm/cell))), h: max(1, int(math.Round(hKm/cell)))}
	r.cellKm2 = wKm / float64(r.w) * hKm / float64(r.h)
	return r
}

// centre is the middle of the cell at column x, row y.
func (r *raster) centre(x, y int) (lat, lon float64) {
	lat = r.b.North - (float64(y)+0.5)/float64(r.h)*(r.b.North-r.b.South)
	lon = r.b.West + (float64(x)+0.5)/float64(r.w)*(r.b.East-r.b.West)
	return lat, lon
}

func (r *raster) corners() []Place {
	return []Place{{Lat: r.b.South, Lon: r.b.West}, {Lat: r.b.North, Lon: r.b.East}}
}

// within drops the places too far from the area to reach any of it.
func (r *raster) within(places []Place, km float64) []Place {
	var out []Place
	for _, p := range places {
		edge := Place{Lat: min(max(p.Lat, r.b.South), r.b.North), Lon: min(max(p.Lon, r.b.West), r.b.East)}
		if p.kmTo(edge) <= km {
			out = append(out, p)
		}
	}
	return out
}

func (r *raster) readGround(grid propagation.Grid) {
	r.ground = make([]float64, r.w*r.h)
	for i := range r.ground {
		r.ground[i] = grid.At(r.centre(i%r.w, i/r.w))
	}
}

func (r *raster) land(i int) bool { return r.ground[i] > seaLevelM }

// covered marks the land where someone could hear at least one of from. Half
// the cores are left for the map itself.
func (r *raster) covered(ctx context.Context, grid propagation.Grid, p propagation.Params, from []Place) (cells, error) {
	out := make(cells, r.w*r.h)
	sites := make([]propagation.Site, len(from))
	for i, f := range from {
		g := grid.At(f.Lat, f.Lon)
		sites[i] = propagation.Site{Lat: f.Lat, Lon: f.Lon, GroundM: g, TxHeightM: g + f.MastM, GainDB: f.gainDB}
	}
	var next atomic.Int64
	var wg sync.WaitGroup
	for range max(1, runtime.NumCPU()/2) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			mine := append([]propagation.Site(nil), sites...)
			for {
				top := int(next.Add(1)-1) * blockCells
				if top >= r.h {
					return
				}
				for left := 0; left < r.w; left += blockCells {
					if ctx.Err() != nil {
						return
					}
					r.coverBlock(out, grid, p, mine, left, top)
				}
			}
		}()
	}
	wg.Wait()
	return out, ctx.Err()
}

// coverBlock tries the nearest sites first: most cells are settled by one of
// the first few, and the rest needn't be worked out.
func (r *raster) coverBlock(out cells, grid propagation.Grid, p propagation.Params, sites []propagation.Site, left, top int) {
	midLat, midLon := r.centre(min(left+blockCells/2, r.w-1), min(top+blockCells/2, r.h-1))
	sort.Slice(sites, func(i, j int) bool {
		return propagation.HaversineKm(midLat, midLon, sites[i].Lat, sites[i].Lon) <
			propagation.HaversineKm(midLat, midLon, sites[j].Lat, sites[j].Lon)
	})
	for y := top; y < min(top+blockCells, r.h); y++ {
		for x := left; x < min(left+blockCells, r.w); x++ {
			i := y*r.w + x
			if !r.land(i) {
				continue
			}
			lat, lon := r.centre(x, y)
			p := r.around.at(p, lat, lon)
			for _, s := range sites {
				d := propagation.HaversineKm(lat, lon, s.Lat, s.Lon)
				if d <= p.MaxRangeKm && propagation.Reaches(grid, p.WithGain(s.GainDB), s.Lat, s.Lon, s.TxHeightM, lat, lon, d) {
					out[i] = true
					break
				}
			}
		}
	}
}

func (r *raster) toMap(now cells) Map {
	relief := make([]byte, len(r.ground))
	land := make(cells, len(r.ground))
	for i, g := range r.ground {
		if r.land(i) {
			land[i] = true
			relief[i] = byte(min(255, 1+g/5))
		}
	}
	return Map{
		South: round(r.b.South, 5), North: round(r.b.North, 5), West: round(r.b.West, 5), East: round(r.b.East, 5),
		Width: r.w, Height: r.h, LandKm2: round(r.km2(land), 0), CoveredKm2: round(r.km2(now), 0),
		Relief: relief, Covered: now.pack(),
	}
}

func (r *raster) km2(c cells) float64 {
	n := 0
	for _, on := range c {
		if on {
			n++
		}
	}
	return float64(n) * r.cellKm2
}

// minus is the cells in c that aren't in d.
func (c cells) minus(d cells) cells {
	out := make(cells, len(c))
	for i := range c {
		out[i] = c[i] && !d[i]
	}
	return out
}

func (c cells) pack() []byte {
	out := make([]byte, (len(c)+7)/8)
	for i, on := range c {
		if on {
			out[i/8] |= 1 << (i % 8)
		}
	}
	return out
}
