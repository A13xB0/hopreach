package propagation

import (
	"math"
	"testing"
)

// testPath runs east along 56°N from tx at lon -3.3 to rx distKm away.
func testPath(distKm float64) (txLat, txLon, rxLat, rxLon float64) {
	kmPerDegLon := 111.320 * math.Cos(56*math.Pi/180)
	return 56, -3.3, 56, -3.3 + distKm/kmPerDegLon
}

// addBlock places a square building of sideM metres, heightM tall, centred
// fracAlong the test path, with its own label.
func addBlock(cg *ClutterGrid, distKm, fracAlong, sideM, heightM float64, label int) {
	txLat, txLon, _, rxLon := testPath(distKm)
	lon := txLon + (rxLon-txLon)*fracAlong
	cx, cy := cg.CellXY(txLat, lon)
	half := sideM / 2 / clutterStepM(txLat)
	for y := int(cy - half); y <= int(cy+half); y++ {
		for x := int(cx - half); x <= int(cx+half); x++ {
			cg.SetCell(x, y, PackCell(heightM, MaterialBrick, label))
		}
	}
}

func newTestGrid(distKm float64) *ClutterGrid {
	txLat, txLon, rxLat, rxLon := testPath(distKm)
	return NewClutterGrid(Bounds{South: txLat - 0.01, North: rxLat + 0.01, West: txLon - 0.01, East: rxLon + 0.01})
}

func lossOn(cg *ClutterGrid, distKm, txAGL, rxAGL float64) float64 {
	txLat, txLon, rxLat, rxLon := testPath(distKm)
	return BuildingLossDB(cg, flatGrid{elevM: 0}, 868, txLat, txLon, txAGL, rxLat, rxLon, rxAGL, distKm*1000)
}

func TestPackCellRoundTrip(t *testing.T) {
	c := PackCell(12.4, MaterialConcrete, 2)
	if cellHeight(c) != 12 || cellMaterial(c) != MaterialConcrete || cellLabel(c) != 2 {
		t.Errorf("PackCell round trip = h%v m%v l%v", cellHeight(c), cellMaterial(c), cellLabel(c))
	}
	if cellHeight(PackCell(0.2, 0, 0)) != 1 {
		t.Error("a building must never pack to zero height: zero means no building")
	}
}

func TestBuildingLossEmptyAndNil(t *testing.T) {
	if got := lossOn(nil, 10, 10, 2); got != 0 {
		t.Errorf("nil grid cost %v dB, want 0", got)
	}
	if got := lossOn(newTestGrid(10), 10, 10, 2); got != 0 {
		t.Errorf("empty grid cost %v dB, want 0", got)
	}
}

func TestBuildingNearReceiverBlocks(t *testing.T) {
	cg := newTestGrid(10)
	// 10 m house 100 m short of a 2 m receiver: the ray is far below its roof.
	addBlock(cg, 10, 0.99, 10, 10, 1)
	got := lossOn(cg, 10, 10, 2)
	// Over the roof: v around 2.5 -> ~20 dB. Through: two brick walls plus
	// ~10 m inside = ~17 dB. Combined in power, a little under the lesser.
	if got < 12 || got > 20 {
		t.Errorf("house in front of the receiver cost %.1f dB, want 12-20", got)
	}
}

func TestBuildingBelowRayIsFree(t *testing.T) {
	cg := newTestGrid(10)
	// A 4 m shed beside a 60 m mast end, ray far above it.
	addBlock(cg, 10, 0.02, 8, 4, 1)
	if got := lossOn(cg, 10, 60, 60); got != 0 {
		t.Errorf("shed well below the ray cost %.2f dB, want 0", got)
	}
}

func TestOwnBuildingIsTheMount(t *testing.T) {
	cg := newTestGrid(5)
	// The receiver stands inside a 30 m-wide block: it is the receiver's
	// own building, not something in its way.
	addBlock(cg, 5, 1.0, 30, 12, 1)
	if got := lossOn(cg, 5, 10, 2); got != 0 {
		t.Errorf("receiver's own building cost %.2f dB, want 0", got)
	}
}

func TestRowsBehindAddUp(t *testing.T) {
	one := newTestGrid(10)
	addBlock(one, 10, 0.97, 8, 8, 1)
	many := newTestGrid(10)
	for i := 0; i < 6; i++ {
		addBlock(many, 10, 0.97-float64(i)*0.003, 8, 8, i%3+1)
	}
	l1, l6 := lossOn(one, 10, 10, 2), lossOn(many, 10, 10, 2)
	if l6 <= l1 {
		t.Errorf("six rows (%.1f dB) should cost more than one (%.1f dB)", l6, l1)
	}
}

func TestTallBuildingMidPathIsCharged(t *testing.T) {
	short := newTestGrid(30)
	addBlock(short, 30, 0.5, 20, 15, 1)
	if got := lossOn(short, 30, 20, 20); got != 0 {
		t.Errorf("a 15 m building mid-path is outside the aperture, cost %.2f dB, want 0", got)
	}
	tall := newTestGrid(30)
	addBlock(tall, 30, 0.5, 20, 120, 1)
	if got := lossOn(tall, 30, 20, 20); got < 10 {
		t.Errorf("a 120 m tower mid-path cost %.2f dB, want a real obstruction (>10)", got)
	}
}

func TestPathMarginWithoutClutterUnchanged(t *testing.T) {
	p := Params{FrequencyMHz: 868, TxPowerDBm: 22, TxAntennaGainDB: 3, RxSensitivityDB: -124, FadeMarginDB: 20, RxHeightM: 2}
	txLat, txLon, rxLat, rxLon := testPath(8)
	want := PathMargin(flatGrid{elevM: 50}, p, txLat, txLon, 60, rxLat, rxLon, 8)
	got := PathMarginWithClutter(flatGrid{elevM: 50}, newTestGrid(8), p, txLat, txLon, 60, rxLat, rxLon, 8)
	if got != want {
		t.Errorf("an empty building grid changed the margin: %v vs %v", got, want)
	}
}
