// Rasterising footprints into the cell grid the propagation walk reads.
package buildings

import (
	"math"
	"sort"

	"hopreach/internal/propagation"
)

// Rasterise burns every building overlapping bounds into a ClutterGrid
// sized to just those buildings. nil means none overlap: the walk then
// charges nothing, which is only honest inside the pulled patches — see
// Set.Patches, which the output reports alongside the raster.
func Rasterise(blds []Building, bounds propagation.Bounds) *propagation.ClutterGrid {
	ext := propagation.Bounds{South: 90, North: -90, West: 180, East: -180}
	var in []int
	for i, b := range blds {
		bb := b.bbox()
		if len(b.Footprint) < 3 || !overlaps(bb, bounds) {
			continue
		}
		in = append(in, i)
		ext = propagation.Bounds{
			South: math.Min(ext.South, bb.South), North: math.Max(ext.North, bb.North),
			West: math.Min(ext.West, bb.West), East: math.Max(ext.East, bb.East),
		}
	}
	if len(in) == 0 {
		return nil
	}
	cg := propagation.NewClutterGrid(ext)
	for _, i := range in {
		burn(cg, blds[i], i%3+1)
	}
	return cg
}

// burn fills every cell whose centre lies inside b's footprint, scanline by
// scanline. A building smaller than a cell still gets the cell holding its
// first vertex: a shed must not vanish just for being small.
func burn(cg *propagation.ClutterGrid, b Building, label int) {
	v := propagation.PackCell(b.HeightM, b.Material, label)
	xs := make([]float64, len(b.Footprint))
	ys := make([]float64, len(b.Footprint))
	minY, maxY := math.Inf(1), math.Inf(-1)
	for i, p := range b.Footprint {
		xs[i], ys[i] = cg.CellXY(p[0], p[1])
		minY, maxY = math.Min(minY, ys[i]), math.Max(maxY, ys[i])
	}
	filled := false
	var cross []float64
	for cy := int(math.Floor(minY)); cy <= int(math.Floor(maxY)); cy++ {
		yc := float64(cy) + 0.5
		cross = cross[:0]
		for i := range xs {
			j := (i + 1) % len(xs)
			if (ys[i] <= yc) != (ys[j] <= yc) {
				cross = append(cross, xs[i]+(yc-ys[i])*(xs[j]-xs[i])/(ys[j]-ys[i]))
			}
		}
		sort.Float64s(cross)
		for k := 0; k+1 < len(cross); k += 2 {
			for cx := int(math.Ceil(cross[k] - 0.5)); cx <= int(math.Floor(cross[k+1]-0.5)); cx++ {
				cg.SetCell(cx, cy, v)
				filled = true
			}
		}
	}
	if !filled {
		cg.SetCell(int(math.Floor(xs[0])), int(math.Floor(ys[0])), v)
	}
}
