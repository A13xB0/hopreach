package planapi

import (
	"fmt"
	"math"
	"net/http"
	"time"

	"hopreach/internal/demgrid"
	"hopreach/internal/propagation"
)

// terrain is an elevation grid that must be closed after use.
type terrain interface {
	propagation.Grid
	Close() error
}

// loader reads the terrain covering an area.
type loader func(propagation.Bounds) (terrain, error)

func tileLoader(cfg Config) loader {
	client := &http.Client{Timeout: 10 * time.Second}
	return func(b propagation.Bounds) (terrain, error) {
		g, err := demgrid.Load(demgrid.Bounds(b), cfg.DEMZoom, cfg.DEMCacheDir, cfg.DEMTileURL, client, nil)
		if err != nil {
			return nil, fmt.Errorf("loading terrain: %w", err)
		}
		// A missing tile reads as flat sea, which would call a blocked link clear.
		if g.MissingTiles > 0 {
			_ = g.Close()
			return nil, errTerrain
		}
		return g, nil
	}
}

const kmPerDegLat = 110.574

func kmPerDegLon(lat float64) float64 {
	return math.Max(1, 111.32*math.Cos(lat*math.Pi/180))
}

// around is the box holding every place, with padKm to spare on each side.
func around(places []Place, padKm float64) propagation.Bounds {
	b := propagation.Bounds{South: 90, North: -90, West: 180, East: -180}
	for _, p := range places {
		b.South, b.North = math.Min(b.South, p.Lat), math.Max(b.North, p.Lat)
		b.West, b.East = math.Min(b.West, p.Lon), math.Max(b.East, p.Lon)
	}
	padLon := padKm / kmPerDegLon(math.Max(math.Abs(b.South), math.Abs(b.North)))
	b.South -= padKm / kmPerDegLat
	b.North += padKm / kmPerDegLat
	b.West -= padLon
	b.East += padLon
	return b
}
