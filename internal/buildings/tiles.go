// The map's copy of the buildings: one small JSON file per Web Mercator
// tile, so the browser loads only what is on screen, plus an index saying
// which tiles exist and which ground the pull covered.
package buildings

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"sort"
	"time"

	"hopreach/internal/propagation"
)

// MapTileZoom is the tile size the map loads buildings by (~700 m at 56°N).
const MapTileZoom = 15

// Index is data/buildings/index.json.
type Index struct {
	Zoom      int                  `json:"zoom"`
	Tiles     []string             `json:"tiles"`
	Patches   []propagation.Bounds `json:"patches"`
	Count     int                  `json:"count"`
	Source    string               `json:"source"`
	FetchedAt time.Time            `json:"fetched_at"`
	// Heights counts where each building's height came from.
	Heights map[string]int `json:"heights"`
}

// mapTile is one tile file: each building as [height, material, lat, lon,
// lat, lon, ...], coordinates rounded to ~10 cm.
type mapTile struct {
	B [][]float64 `json:"b"`
}

// WriteMapTiles replaces dir with the set's tiles and index, atomically:
// the new tree is written beside it and swapped in, so the map never reads
// half of one pull and half of another.
func WriteMapTiles(dir string, set *Set) (*Index, error) {
	tiles := map[string]*mapTile{}
	idx := &Index{Zoom: MapTileZoom, Patches: set.Patches, Count: len(set.Buildings), Source: set.Source, FetchedAt: set.FetchedAt, Heights: map[string]int{}}
	for _, b := range set.Buildings {
		if len(b.Footprint) == 0 {
			continue
		}
		key := tileKey(b.Footprint[0][0], b.Footprint[0][1])
		t := tiles[key]
		if t == nil {
			t = &mapTile{}
			tiles[key] = t
		}
		row := []float64{math.Round(b.HeightM*10) / 10, float64(b.Material)}
		for _, v := range b.Footprint {
			row = append(row, math.Round(v[0]*1e6)/1e6, math.Round(v[1]*1e6)/1e6)
		}
		t.B = append(t.B, row)
		idx.Heights[b.HeightSource]++
	}
	tmp := dir + ".new"
	if err := os.RemoveAll(tmp); err != nil {
		return nil, err
	}
	for key, t := range tiles {
		if err := writeJSON(filepath.Join(tmp, fmt.Sprintf("%d", MapTileZoom), key+".json"), t); err != nil {
			return nil, err
		}
		idx.Tiles = append(idx.Tiles, key)
	}
	sort.Strings(idx.Tiles)
	if err := writeJSON(filepath.Join(tmp, "index.json"), idx); err != nil {
		return nil, err
	}
	if err := os.RemoveAll(dir); err != nil {
		return nil, err
	}
	return idx, os.Rename(tmp, dir)
}

// tileKey is "x/y" of the MapTileZoom tile holding a point.
func tileKey(lat, lon float64) string {
	n := math.Exp2(MapTileZoom)
	x := int((lon + 180) / 360 * n)
	y := int((1 - math.Asinh(math.Tan(lat*math.Pi/180))/math.Pi) / 2 * n)
	return fmt.Sprintf("%d/%d", x, y)
}

func writeJSON(path string, v any) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	return os.WriteFile(path, b, 0o644)
}
