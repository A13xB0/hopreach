package buildings

import (
	"testing"

	"hopreach/internal/propagation"
)

func square(lat, lon, sideDeg, h float64) Building {
	return Building{HeightM: h, HeightSource: "tag", Material: propagation.MaterialBrick, Footprint: [][2]float64{
		{lat, lon}, {lat, lon + sideDeg}, {lat + sideDeg, lon + sideDeg}, {lat + sideDeg, lon},
	}}
}

func TestRasteriseFillsFootprint(t *testing.T) {
	// ~33 m by ~19 m at 56°N: about 6 x 3.6 cells of 5.3 m, so ~20 cells.
	b := square(56, -3.2, 0.0003, 9)
	cg := Rasterise([]Building{b}, propagation.Bounds{South: 55.9, North: 56.1, West: -3.3, East: -3.1})
	if cg == nil || cg.StoredBlocks() == 0 {
		t.Fatal("no blocks stored")
	}
	filled := 0
	for _, w := range cg.Blocks {
		for _, c := range []uint32{w & 0xFFFF, w >> 16} {
			if c != 0 {
				filled++
			}
		}
	}
	if filled < 12 || filled > 30 {
		t.Errorf("filled %d cells, want ~20", filled)
	}
}

func TestRasteriseKeepsTinyBuildingsAndSkipsOthers(t *testing.T) {
	shed := square(56, -3.2, 0.00002, 3) // ~1 m: smaller than a cell
	far := square(50, 0, 0.0003, 9)
	cg := Rasterise([]Building{shed, far}, propagation.Bounds{South: 55.9, North: 56.1, West: -3.3, East: -3.1})
	if cg == nil || cg.StoredBlocks() != 1 {
		t.Fatalf("want the shed's one block and nothing of the far building, got %+v", cg)
	}
	if Rasterise([]Building{far}, propagation.Bounds{South: 55.9, North: 56.1, West: -3.3, East: -3.1}) != nil {
		t.Error("no building in bounds should give a nil grid")
	}
}
