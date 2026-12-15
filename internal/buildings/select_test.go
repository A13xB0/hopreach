package buildings

import (
	"testing"

	"hopreach/internal/propagation"
)

func TestSelectKeepsOnlyWhatAPassCanBeChargedFor(t *testing.T) {
	bounds := propagation.Bounds{South: 55.90, North: 55.95, West: -3.25, East: -3.15}
	site := propagation.Site{Lat: 56.20, Lon: -3.20} // ~28 km north of bounds
	blds := []Building{
		square(55.93, -3.20, 0.0002, 6),  // inside bounds
		square(56.21, -3.20, 0.0002, 6),  // beside the site
		square(56.05, -3.20, 0.0002, 6),  // mid-path, low
		square(56.05, -3.21, 0.0002, 40), // mid-path, tall
		square(57.50, -3.20, 0.0002, 40), // beyond range
	}
	got := Select(blds, bounds, []propagation.Site{site}, 50)
	if len(got) != 3 {
		t.Fatalf("kept %d buildings, want 3 (in bounds, beside the site, the tall one mid-path)", len(got))
	}
	if got[2].HeightM != 40 {
		t.Errorf("third kept should be the tall mid-path building, got %+v", got[2])
	}
}
