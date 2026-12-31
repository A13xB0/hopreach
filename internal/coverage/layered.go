package coverage

import (
	"image"
	"log"
	"math"
	"net/http"
	"path/filepath"

	"hopreach/internal/compute"
	"hopreach/internal/layers"
	"hopreach/internal/propagation"
)

// Detail is how a detailed map is drawn.
type Detail struct {
	Width       int // of the finished map, give or take 15%
	Supersample int // pixels drawn for each finished one, each way
	Zoom        int // of the terrain
	CacheDir    string
	TileURLBase string
	Client      *http.Client
	Propagation propagation.Params
	Around      Ground
	MaxAlpha    uint8
}

// RasterLayered draws a detailed map of bounds. Each repeater is drawn on its
// own and kept in CacheDir, so next time only new and moved ones are drawn. It
// returns the area the map really covers, which is a pixel or so larger.
func RasterLayered(engine *compute.Engine, bounds propagation.Bounds, sites []propagation.Site, d Detail, progress func(done, total int)) (*image.NRGBA, propagation.Bounds, error) {
	factor := max(1, d.Supersample)
	store := layers.Store{Dir: filepath.Join(d.CacheDir, "layers")}
	lattice, err := layers.KeepLattice(store.Dir, bounds, d.Width*factor)
	if err != nil {
		return nil, bounds, err
	}
	var keys, partial []layers.Key
	seen := map[layers.Key]bool{}
	todo := map[layers.Key]propagation.Site{}
	for _, s := range sites {
		p := d.Propagation.WithGain(s.GainDB)
		k := layers.Key{Lattice: lattice, Zoom: d.Zoom, Range: propagation.LinkBudgetMaxRangeKm(p), Params: p, Lat: s.Lat, Lon: s.Lon, HeightM: s.TxHeightM}
		if seen[k] {
			continue // two repeaters in the same place cover the same ground
		}
		seen[k] = true
		keys = append(keys, k)
		if !store.Has(k) {
			todo[k] = s
		}
	}
	log.Printf("coverage: %d of %d repeaters to draw, the rest are unchanged", len(todo), len(keys))

	order := nearestFirst(todo)
	for i, k := range order {
		w := lattice.Around(k.Lat, k.Lon, k.Range)
		margins, missing, err := engine.Layer(compute.LayerJob{
			Site: todo[k], Bounds: lattice.Bounds(w), Cols: w.Cols, Rows: w.Rows, RangeKm: k.Range, Propagation: k.Params,
			Zoom: d.Zoom, CacheDir: d.CacheDir, TileURLBase: d.TileURLBase, Client: d.Client,
		})
		if err != nil {
			return nil, bounds, err
		}
		if err := store.Save(k, w, margins); err != nil {
			return nil, bounds, err
		}
		if missing > 0 {
			partial = append(partial, k)
		}
		if progress != nil {
			progress(i+1, len(order))
		}
	}

	frame := lattice.Covering(bounds, factor)
	margins, err := store.Compose(keys, frame, factor)
	for _, k := range partial {
		store.Remove(k) // drawn with terrain missing, so try again next time
	}
	if err != nil {
		return nil, bounds, err
	}
	if err := store.Prune(); err != nil {
		log.Printf("coverage: tidying old layers: %v", err)
	}
	drawn := lattice.Bounds(frame)
	d.Around.takeFrom(margins, frame.Cols/factor, frame.Rows/factor, drawn)
	return marginsToImage(margins, frame.Cols/factor, frame.Rows/factor, d.Propagation, d.MaxAlpha), drawn, nil
}

// nearestFirst orders the layers so each is close to the one before, as they
// then share most of their terrain.
func nearestFirst(todo map[layers.Key]propagation.Site) []layers.Key {
	left := make([]layers.Key, 0, len(todo))
	for k := range todo {
		left = append(left, k)
	}
	for i := range left {
		best := i
		for j := i; j < len(left); j++ {
			if i == 0 {
				if left[j].Lat > left[best].Lat { // start at the north end
					best = j
				}
				continue
			}
			if apart(left[i-1], left[j]) < apart(left[i-1], left[best]) {
				best = j
			}
		}
		left[i], left[best] = left[best], left[i]
	}
	return left
}

func apart(a, b layers.Key) float64 {
	return math.Hypot(a.Lat-b.Lat, (a.Lon-b.Lon)*math.Cos(a.Lat*math.Pi/180))
}
