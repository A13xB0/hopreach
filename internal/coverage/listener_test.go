package coverage

import (
	"math"
	"net/http"
	"sync/atomic"
	"testing"

	"hopreach/internal/clutter"
	"hopreach/internal/compute"
	"hopreach/internal/demgrid"
	"hopreach/internal/propagation"
)

func TestGroundTakesWhatTheListenerLoses(t *testing.T) {
	nan := float32(math.NaN())
	m := []float32{12, 3, nan, 5}
	Ground{Loss: clutter.Loss{AlwaysDB: 5}}.takeFrom(m, 2, 2, propagation.Bounds{South: 56, North: 57, West: -4, East: -3})
	if m[0] != 7 || !math.IsNaN(float64(m[1])) || !math.IsNaN(float64(m[2])) || m[3] != 0 {
		t.Errorf("got %v, want [7 none none 0]", m)
	}
}

// Drawing repeaters by antenna must give what drawing each alone would.
func TestStrongestIsTheBestOfEachRepeater(t *testing.T) {
	var broken atomic.Value
	b := propagation.Bounds{South: 56, North: 56.2, West: -3.4, East: -3}
	g, err := demgrid.Load(demgrid.Bounds(b), 9, t.TempDir(), hillServer(t, &broken).URL, http.DefaultClient, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer g.Close()
	engine := compute.New()
	engine.Setup("cpu")
	p := propagation.Params{FrequencyMHz: 868, TxPowerDBm: 22, RxSensitivityDB: -124, FadeMarginDB: 20, RxHeightM: 2, MaxRangeKm: 30}
	sites := []propagation.Site{{Lat: 56.05, Lon: -3.3, GainDB: -8}, {Lat: 56.1, Lon: -3.2}, {Lat: 56.15, Lon: -3.1, GainDB: 6}, {Lat: 56.02, Lon: -3.05}}
	for i := range sites {
		sites[i].GroundM = g.At(sites[i].Lat, sites[i].Lon)
		sites[i].TxHeightM = sites[i].GroundM + 5
	}
	const w, h = 40, 40
	got, err := strongest(engine, g, sites, b, w, h, p, nil)
	if err != nil {
		t.Fatal(err)
	}
	want := make([]float64, w*h)
	for i := range want {
		want[i] = math.Inf(-1)
	}
	for _, s := range sites {
		m, err := strongest(engine, g, []propagation.Site{s}, b, w, h, p, nil)
		if err != nil {
			t.Fatal(err)
		}
		for i, v := range m {
			if !math.IsNaN(float64(v)) {
				want[i] = max(want[i], float64(v))
			}
		}
	}
	for i, v := range got {
		if none := math.IsInf(want[i], -1); none != math.IsNaN(float64(v)) || !none && float64(v) != want[i] {
			t.Fatalf("pixel %d is %v, want %v", i, v, want[i])
		}
	}
}
