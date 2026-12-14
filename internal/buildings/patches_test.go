package buildings

import "testing"

func TestPatchesMergeOverlapping(t *testing.T) {
	// Two repeaters 1 km apart share one patch; a third 50 km off keeps its own.
	got := Patches([][2]float64{{55.95, -3.19}, {55.959, -3.19}, {56.4, -3.19}}, 2.5)
	if len(got) != 2 {
		t.Fatalf("got %d patches, want 2: %+v", len(got), got)
	}
	if a := AreaKm2(got[1:]); a < 24 || a > 26 {
		t.Errorf("a lone 2.5 km patch is %.1f km², want ~25", a)
	}
}
