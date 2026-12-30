//go:build !js

package demgrid

import (
	"fmt"
	"math"
	"net/http"
)

// TilePixels is the number of heights in one tile.
const TilePixels = tileSize * tileSize

// TileRange is a rectangle of tiles at one zoom level.
type TileRange struct {
	Zoom       int
	MinX, MinY int
	Wide, High int
}

// RangeFor returns the tiles that cover b.
func RangeFor(b Bounds, zoom int) (TileRange, error) {
	r := TileRange{
		Zoom: zoom,
		MinX: int(math.Floor(lonToTileX(b.West, zoom))),
		MinY: int(math.Floor(latToTileY(b.North, zoom))),
	}
	r.Wide = int(math.Floor(lonToTileX(b.East, zoom))) - r.MinX + 1
	r.High = int(math.Floor(latToTileY(b.South, zoom))) - r.MinY + 1
	if r.Wide <= 0 || r.High <= 0 {
		return TileRange{}, fmt.Errorf("demgrid: empty tile range for bounds %+v", b)
	}
	return r, nil
}

// LoadTile returns one tile's heights with false hills removed, row by row,
// downloading it to cacheDir if it isn't there.
func LoadTile(tx, ty, zoom int, cacheDir, tileURLBase string, client *http.Client) ([]float32, error) {
	elev, err := fetchTile(tx, ty, zoom, cacheDir, tileURLBase, client)
	if err != nil {
		return nil, err
	}
	repairTile(elev, tx, ty, zoom, cacheDir, tileURLBase, client)
	FillSea(elev)
	return elev, nil
}

// Tile copies one tile's heights out of the grid.
func (g *Grid) Tile(tx, ty int) ([]float32, error) {
	col, row := tx-g.MinTileX, ty-g.MinTileY
	if col < 0 || row < 0 || col >= g.TilesWide || row >= g.TilesHigh {
		return nil, fmt.Errorf("demgrid: tile %d/%d is outside the grid", tx, ty)
	}
	out := make([]float32, TilePixels)
	for y := 0; y < tileSize; y++ {
		from := (row*tileSize+y)*g.Width + col*tileSize
		copy(out[y*tileSize:(y+1)*tileSize], g.Elev[from:from+tileSize])
	}
	return out, nil
}
