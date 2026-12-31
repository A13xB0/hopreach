package meshmapper

import (
	"encoding/json"
	"image"
	_ "image/png" // the coverage rasters
	"math"
	"os"
	"path/filepath"

	"hopreach/internal/propagation"
)

// tiers in order of preference, best first: the map's own default order.
var tiers = []string{"calibrated_precision", "precision", "calibrated", "standard"}

// addPredictions fills in what our own coverage estimate says at the middle of
// each square, read back from the rasters in dir. marginGreenDB is the margin
// they paint fully green. Squares in a raster that can't be read stay unknown.
func (m *Measured) addPredictions(dir string, marginGreenDB float64) {
	for i := range m.Cells {
		m.Cells[i].Predicted = PredictedUnknown
	}
	for _, t := range currentTiles(dir) {
		var in []int
		for i, c := range m.Cells {
			if lat, lon := m.Centre(c); lat >= t.Bounds.South && lat < t.Bounds.North && lon >= t.Bounds.West && lon < t.Bounds.East {
				in = append(in, i)
			}
		}
		if len(in) == 0 {
			continue
		}
		img, err := readImage(filepath.Join(dir, filepath.Base(t.Image)))
		if err != nil {
			continue
		}
		b := img.Bounds()
		for _, i := range in {
			lat, lon := m.Centre(m.Cells[i])
			x := b.Min.X + int((lon-t.Bounds.West)/(t.Bounds.East-t.Bounds.West)*float64(b.Dx()))
			y := b.Min.Y + int((t.Bounds.North-lat)/(t.Bounds.North-t.Bounds.South)*float64(b.Dy()))
			m.Cells[i].Predicted = marginAt(img, min(x, b.Max.X-1), min(y, b.Max.Y-1), marginGreenDB)
		}
	}
}

// Centre is the middle of a square.
func (m *Measured) Centre(c Cell) (lat, lon float64) {
	return (float64(c.Row) + 0.5) * m.Grid.Lat, (float64(c.Col) + 0.5) * m.Grid.Lon
}

// marginAt undoes the raster's colour ramp, which runs from orange (0 dB) to
// green in every channel; red has the widest range.
func marginAt(img image.Image, x, y int, marginGreenDB float64) int {
	const red0, redFull = 249.0, 34.0
	r, _, _, a := img.At(x, y).RGBA()
	if a == 0 {
		return PredictedNone
	}
	red := float64(r) / float64(a) * 255
	return int(math.Round(min(max((red0-red)/(red0-redFull), 0), 1) * marginGreenDB))
}

// tile is one raster in meta.json. It isn't coverage.Tile because that package
// needs CGO, and the share API is built without it.
type tile struct {
	Image  string             `json:"image"`
	Bounds propagation.Bounds `json:"bounds"`
}

func currentTiles(dir string) []tile {
	var meta struct {
		Coverage map[string]struct {
			Tiles []tile `json:"tiles"`
		} `json:"coverage"`
	}
	b, err := os.ReadFile(filepath.Join(dir, "meta.json"))
	if err != nil || json.Unmarshal(b, &meta) != nil {
		return nil
	}
	for _, t := range tiers {
		if tiles := meta.Coverage[t].Tiles; len(tiles) > 0 {
			return tiles
		}
	}
	return nil
}

func readImage(path string) (image.Image, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	img, _, err := image.Decode(f)
	return img, err
}
