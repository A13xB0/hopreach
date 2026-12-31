package planapi

import (
	"context"
	"math"
	"testing"

	"hopreach/internal/propagation"
)

// The nearest-first shortcut must not change what the map would say.
func TestCoveredMatchesTheMapsOwnRaster(t *testing.T) {
	hilly := fakeGround(func(lat, lon float64) float64 {
		return 150 + 120*math.Sin(lon*90)*math.Cos(lat*130)
	})
	p := newTestHandler(hilly).cfg.Propagation
	from := []Place{{Lat: 56.00, Lon: -3.00, MastM: 3}, {Lat: 56.10, Lon: -3.20, MastM: 8}, {Lat: 55.95, Lon: -2.85, MastM: 3}}
	r := newRaster(around(from, 12))
	r.readGround(hilly)
	got, err := r.covered(context.Background(), hilly, p, from)
	if err != nil {
		t.Fatal(err)
	}
	var sites []propagation.Site
	for _, f := range from {
		sites = append(sites, propagation.Site{Lat: f.Lat, Lon: f.Lon, TxHeightM: hilly.At(f.Lat, f.Lon) + f.MastM})
	}
	want := propagation.ComputeMarginsCPU(hilly, sites, r.b, r.w, r.h, p.MaxRangeKm, p, nil)
	on := 0
	for i := range got {
		if got[i] {
			on++
		}
		if r.land(i) && got[i] != !math.IsNaN(float64(want[i])) {
			t.Fatalf("cell %d: covered %v, the map's margin is %v", i, got[i], want[i])
		}
	}
	if on == 0 || on == len(got) {
		t.Errorf("%d of %d covered, the test needs some of each", on, len(got))
	}
}

func TestWithinDropsFarRepeaters(t *testing.T) {
	r := newRaster(around([]Place{{Lat: 56, Lon: -3}}, 10))
	got := r.within([]Place{{Lat: 56, Lon: -3}, {Lat: 57, Lon: -3}, {Lat: 58, Lon: -3}}, 105)
	if len(got) != 2 {
		t.Errorf("kept %d, want the two within 105km of the area", len(got))
	}
}
