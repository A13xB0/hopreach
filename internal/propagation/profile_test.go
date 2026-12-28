package propagation

import (
	"math"
	"testing"
)

// testParams are the shipped defaults.
func testParams() Params {
	return Params{
		FrequencyMHz: 868, TxPowerDBm: 22, TxAntennaGainDB: 3, RxAntennaGainDB: 0,
		RxSensitivityDB: -124, FadeMarginDB: 20, RxHeightM: 2, MaxRangeKm: 100,
	}
}

// hills is rough ground with a sharp ridge near lon -3.10 and another near
// -2.90.
type hills struct{}

func (hills) At(lat, lon float64) float64 {
	return 80 + 30*math.Sin(lon*70) + 20*math.Cos(lat*110) +
		160*math.Exp(-math.Pow((lon+3.10)/0.01, 2)) + 160*math.Exp(-math.Pow((lon+2.90)/0.01, 2))
}

func TestEvaluateMatchesPathMargin(t *testing.T) {
	p := testParams()
	for _, c := range []struct{ aLat, aLon, bLat, bLon, a, b float64 }{
		{56.00, -3.20, 56.10, -2.80, 3, 3},
		{56.10, -2.80, 56.00, -3.20, 12, 1},
		{56.00, -3.050, 56.001, -3.049, 2, 2}, // short enough to hit the 8-step floor
		{55.90, -3.60, 56.60, -2.60, 6, 2},    // long enough to hit the 300-step cap
	} {
		q := p
		q.RxHeightM = c.b
		want := PathMargin(hills{}, q, c.aLat, c.aLon, hills{}.At(c.aLat, c.aLon)+c.a, c.bLat, c.bLon, HaversineKm(c.aLat, c.aLon, c.bLat, c.bLon))
		got := SampleGround(hills{}, c.aLat, c.aLon, c.bLat, c.bLon).Evaluate(p, c.a, c.b).MarginDB
		if !approxEqual(got, want, 1e-9) {
			t.Errorf("%+v: Evaluate = %v, PathMargin = %v", c, got, want)
		}
	}
}

func TestEvaluateIsTheSameBothWays(t *testing.T) {
	p := testParams()
	there := SampleGround(hills{}, 56.00, -3.20, 56.10, -2.80).Evaluate(p, 3, 10)
	back := SampleGround(hills{}, 56.10, -2.80, 56.00, -3.20).Evaluate(p, 10, 3)
	if !approxEqual(there.MarginDB, back.MarginDB, 1e-6) {
		t.Errorf("there %v, back %v", there.MarginDB, back.MarginDB)
	}
	if there.Ridges != back.Ridges {
		t.Errorf("ridges there %d, back %d", there.Ridges, back.Ridges)
	}
}

func TestEvaluateNamesTheRidges(t *testing.T) {
	// 20km of flat ground: a wide ridge 5km along, a higher one at 15km.
	g := Ground{DistanceKm: 20, HeightM: make([]float64, 301)}
	for i := 70; i <= 80; i++ {
		g.HeightM[i] = 100
	}
	g.HeightM[225] = 130
	l := g.Evaluate(testParams(), 10, 10)
	if l.Ridges != 2 {
		t.Errorf("Ridges = %d, want 2", l.Ridges)
	}
	if l.Worst.Index != 225 || !approxEqual(l.Worst.DistanceKm, 15, 1e-9) {
		t.Errorf("worst spot = %+v, want the higher ridge at 15km", l.Worst)
	}
	// 10m masts, less the 4.4m the earth's curve takes at 5km from one end.
	if want := 10 - 4.41 - 130; !approxEqual(l.Worst.ClearanceM, want, 0.05) || l.Clear() {
		t.Errorf("clearance = %v, want ~%v", l.Worst.ClearanceM, want)
	}
}

func TestClearPathCostsNothing(t *testing.T) {
	p := testParams()
	g := Ground{DistanceKm: 5, HeightM: make([]float64, 101)}
	l := g.Evaluate(p, 60, 60)
	if !l.Clear() || l.Ridges != 0 {
		t.Fatalf("60m masts over flat ground should be clear: %+v", l)
	}
	want := p.TxPowerDBm + p.TxAntennaGainDB + p.RxAntennaGainDB - FsplDB(5, p.FrequencyMHz) - p.RxSensitivityDB - p.FadeMarginDB
	if !approxEqual(l.MarginDB, want, 1e-9) {
		t.Errorf("MarginDB = %v, want free space only, %v", l.MarginDB, want)
	}
}

func TestMastNeeded(t *testing.T) {
	p := testParams()
	g := SampleGround(hills{}, 56.00, -3.20, 56.00, -2.80)
	h, ok := g.MastNeeded(p, 0, 400)
	if !ok {
		t.Fatal("some height should clear 160m ridges")
	}
	if g.Evaluate(p, float64(h), float64(h)).MarginDB < 0 || g.Evaluate(p, float64(h-1), float64(h-1)).MarginDB >= 0 {
		t.Errorf("%dm is not the lowest that works", h)
	}
	if _, ok := g.MastNeeded(p, 0, 2); ok {
		t.Error("2m should not be enough")
	}
}
