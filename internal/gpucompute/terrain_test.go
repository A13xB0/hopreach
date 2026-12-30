package gpucompute

import (
	"errors"
	"math"
	"testing"

	"hopreach/internal/demgrid"
	"hopreach/internal/propagation"
)

func testBackend(t *testing.T) *Backend {
	t.Helper()
	be, err := Init()
	if err != nil {
		t.Skipf("no GPU here: %v", err)
	}
	return be
}

// hillTile is the same made-up countryside whichever area asks for it.
func hillTile(tx, ty int) ([]float32, error) {
	out := make([]float32, demgrid.TilePixels)
	for i := range out {
		x, y := float64(tx*tileSize+i%tileSize), float64(ty*tileSize+i/tileSize)
		out[i] = float32(120 + 60*math.Sin(x/45) + 40*math.Cos(y/33))
	}
	return out, nil
}

// Terrain that has been moved about must give exactly the same answer as
// terrain loaded fresh, including when the slots have wrapped round.
func TestMovedTerrainMatchesFresh(t *testing.T) {
	be := testBackend(t)
	p := propagation.Params{FrequencyMHz: 868, TxPowerDBm: 22, TxAntennaGainDB: 3, RxSensitivityDB: -124, FadeMarginDB: 20, AntennaHeightM: 1.6, RxHeightM: 2, MaxRangeKm: 100, MarginGreenDB: 15}
	kept := NewTerrain(be)
	defer kept.Release()

	want := []int{6 * 5, 2 * 5, 2 * 6, 2 * 5} // tiles each move has to load
	for i, at := range [][2]int{{1000, 600}, {1002, 600}, {1002, 602}, {1000, 602}} {
		area := demgrid.TileRange{Zoom: 11, MinX: at[0], MinY: at[1], Wide: 6, High: 5}
		loaded, _, err := kept.Hold(area, hillTile)
		if err != nil {
			t.Fatal(err)
		}
		if loaded != want[i] {
			t.Errorf("move %d loaded %d tiles, want %d", i, loaded, want[i])
		}
		n := math.Exp2(11)
		lon := func(x int) float64 { return float64(x)/n*360 - 180 }
		lat := func(y int) float64 { return math.Atan(math.Sinh(math.Pi*(1-2*float64(y)/n))) * 180 / math.Pi }
		b := propagation.Bounds{North: lat(area.MinY + 1), South: lat(area.MinY + 4), West: lon(area.MinX + 1), East: lon(area.MinX + 5)}
		sites := []propagation.Site{{Lat: (b.North + b.South) / 2, Lon: (b.West + b.East) / 2, TxHeightM: 260}, {Lat: b.South, Lon: b.East, TxHeightM: 240}}

		fresh := NewTerrain(be)
		if _, _, err := fresh.Hold(area, hillTile); err != nil {
			t.Fatal(err)
		}
		a, err := kept.ComputeMargins(area, sites, b, 64, 48, 60, p, nil)
		if err != nil {
			t.Fatal(err)
		}
		f, err := fresh.ComputeMargins(area, sites, b, 64, 48, 60, p, nil)
		fresh.Release()
		if err != nil {
			t.Fatal(err)
		}
		covered := 0
		for k := range a {
			if math.Float32bits(a[k]) != math.Float32bits(f[k]) {
				t.Fatalf("move %d: pixel %d is %v with kept terrain, %v fresh", i, k, a[k], f[k])
			}
			if a[k] == a[k] {
				covered++
			}
		}
		if covered == 0 {
			t.Fatalf("move %d covered nothing, so it proves nothing", i)
		}
	}
}

func TestFailedTileIsAskedForAgain(t *testing.T) {
	be := testBackend(t)
	kept := NewTerrain(be)
	defer kept.Release()
	area := demgrid.TileRange{Zoom: 11, MinX: 10, MinY: 10, Wide: 2, High: 2}
	if _, missing, err := kept.Hold(area, func(tx, ty int) ([]float32, error) {
		if tx == 11 && ty == 10 {
			return nil, errors.New("offline")
		}
		return hillTile(tx, ty)
	}); err != nil || missing != 1 {
		t.Fatalf("missing %d tiles (%v), want 1", missing, err)
	}
	for _, want := range []int{1, 0} {
		if loaded, _, err := kept.Hold(area, hillTile); err != nil || loaded != want {
			t.Errorf("loaded %d tiles (%v), want %d", loaded, err, want)
		}
	}
}
