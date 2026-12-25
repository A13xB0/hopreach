package propagation

import "testing"

func TestRoofNearM(t *testing.T) {
	const lat, lon = 55.95, -3.19
	b := Bounds{South: lat - 0.001, North: lat + 0.001, West: lon - 0.002, East: lon + 0.002}
	g := NewClutterGrid(b)
	x, y := g.CellXY(lat, lon)
	g.SetCell(int(x)+3, int(y), PackCell(12, MaterialBrick, 1)) // ~16 m east

	if got := g.RoofNearM(lat, lon, 25); got != 12 {
		t.Errorf("within 25 m: got %v, want 12", got)
	}
	if got := g.RoofNearM(lat, lon, 5); got != 0 {
		t.Errorf("within 5 m: got %v, want 0", got)
	}
	var none *ClutterGrid
	if got := none.RoofNearM(lat, lon, 25); got != 0 {
		t.Errorf("nil grid: got %v, want 0", got)
	}
}
