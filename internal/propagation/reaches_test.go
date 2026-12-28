package propagation

import (
	"math/rand"
	"testing"
)

func TestReachesAgreesWithPathMargin(t *testing.T) {
	p := testParams()
	rng := rand.New(rand.NewSource(1))
	yes := 0
	const tries = 4000
	for range tries {
		aLat, aLon := 56+rng.Float64(), -4+rng.Float64()
		bLat, bLon := aLat+(rng.Float64()-0.5)*0.4, aLon+(rng.Float64()-0.5)*0.8
		d := HaversineKm(aLat, aLon, bLat, bLon)
		h := hills{}.At(aLat, aLon) + rng.Float64()*200
		m := PathMargin(hills{}, p, aLat, aLon, h, bLat, bLon, d)
		got := Reaches(hills{}, p, aLat, aLon, h, bLat, bLon, d)
		if got != (m >= 0) && (m > 1e-6 || m < -1e-6) {
			t.Fatalf("%.1f km with %v dB to spare: Reaches = %v", d, m, got)
		}
		if got {
			yes++
		}
	}
	if yes == 0 || yes == tries {
		t.Fatalf("%d of %d reached, so this tested nothing", yes, tries)
	}
}
