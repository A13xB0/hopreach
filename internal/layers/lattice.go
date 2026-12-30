// Package layers keeps each repeater's own coverage on disk, so a new map only
// has to draw the repeaters that changed and lay the rest on top of each other.
package layers

import (
	"encoding/json"
	"math"
	"os"
	"path/filepath"

	"hopreach/internal/propagation"
)

const kmPerDegLat = 110.574

// Lattice divides the world into pixels. Every layer is drawn on the same one,
// so layers line up whatever area the map covers.
type Lattice struct {
	StepLat float64 `json:"step_lat"` // degrees per pixel
	StepLon float64 `json:"step_lon"`
}

// Window is a rectangle of lattice pixels. Rows count southwards.
type Window struct{ Col, Row, Cols, Rows int }

// maxStepChange is how far the pixel size may drift from the one asked for
// before starting again. Keeping it means a map that grows a little still uses
// the layers it has.
const maxStepChange = 1.15

// KeepLattice returns the lattice saved in dir if its pixels are about the size
// needed to draw b at width, or saves and returns a new one.
func KeepLattice(dir string, b propagation.Bounds, width int) (Lattice, error) {
	want := Lattice{StepLon: (b.East - b.West) / float64(width)}
	want.StepLat = want.StepLon * 111.320 * math.Cos((b.South+b.North)/2*math.Pi/180) / kmPerDegLat

	path := filepath.Join(dir, "lattice.json")
	if data, err := os.ReadFile(path); err == nil {
		var kept Lattice
		if json.Unmarshal(data, &kept) == nil && near(kept.StepLat, want.StepLat) && near(kept.StepLon, want.StepLon) {
			return kept, nil
		}
	}
	data, err := json.Marshal(want)
	if err != nil {
		return want, err
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return want, err
	}
	return want, writeFile(path, data)
}

func near(kept, want float64) bool {
	return kept > want/maxStepChange && kept < want*maxStepChange
}

// Bounds is the area w covers.
func (l Lattice) Bounds(w Window) propagation.Bounds {
	return propagation.Bounds{
		North: -float64(w.Row) * l.StepLat, South: -float64(w.Row+w.Rows) * l.StepLat,
		West: float64(w.Col) * l.StepLon, East: float64(w.Col+w.Cols) * l.StepLon,
	}
}

// Covering is the smallest window holding all of b, with its edges on multiples
// of align.
func (l Lattice) Covering(b propagation.Bounds, align int) Window {
	down := func(v float64) int { return int(math.Floor(v/float64(align))) * align }
	up := func(v float64) int { return int(math.Ceil(v/float64(align))) * align }
	w := Window{Col: down(b.West / l.StepLon), Row: down(-b.North / l.StepLat)}
	w.Cols, w.Rows = up(b.East/l.StepLon)-w.Col, up(-b.South/l.StepLat)-w.Row
	return w
}

// Around is the window holding everything within rangeKm of a point.
func (l Lattice) Around(lat, lon, rangeKm float64) Window {
	r := rangeKm / 6371.0088
	dLat := r * 180 / math.Pi
	// A circle is widest a little nearer the pole than its centre.
	dLon := math.Asin(math.Min(1, math.Sin(r)/math.Cos(lat*math.Pi/180))) * 180 / math.Pi
	return l.Covering(propagation.Bounds{South: lat - dLat, North: lat + dLat, West: lon - dLon, East: lon + dLon}, 1)
}
