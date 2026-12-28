package planapi

import (
	"math"
	"testing"

	"hopreach/internal/propagation"
)

func TestLinkAgreesWithTheMapsModel(t *testing.T) {
	h := newTestHandler(wall)
	a := decode[LinkAnswer](t, post(t, h, "link", `{"a":{"lat":56,"lon":-3.1,"mast_m":5},"b":{"lat":56.02,"lon":-2.9}}`))

	p := h.cfg.Propagation
	p.RxHeightM = defaultMastM
	want := propagation.PathMargin(fakeGround(wall), p, 56, -3.1, 50+5, 56.02, -2.9, propagation.HaversineKm(56, -3.1, 56.02, -2.9))
	if math.Abs(a.MarginDB-want) > 0.051 {
		t.Errorf("margin %v, the map's model says %v", a.MarginDB, want)
	}
	if a.B.MastM != defaultMastM {
		t.Errorf("b's mast = %v, want the default", a.B.MastM)
	}
	if a.Clear || a.Worst.ClearanceM > -340 || a.Ridges != 1 {
		t.Errorf("the wall should block it: %+v", a)
	}
	if a.MastNeededM != nil {
		t.Errorf("no 30m mast clears a 350m wall, got %d", *a.MastNeededM)
	}
	if got := a.GroundM[a.Worst.Index]; got != 400 {
		t.Errorf("ground at the worst spot = %v, want the top of the wall", got)
	}
}

func TestLinkOverFlatGround(t *testing.T) {
	a := decode[LinkAnswer](t, post(t, newTestHandler(flat), "link", `{"a":{"lat":56,"lon":-3,"mast_m":20},"b":{"lat":56.05,"lon":-3,"mast_m":20}}`))
	if !a.Clear || a.Ridges != 0 || a.MarginDB <= 0 {
		t.Errorf("5.6km between 20m masts should be clear: %+v", a)
	}
	if a.MastNeededM == nil || *a.MastNeededM > 20 {
		t.Errorf("mast needed = %v", a.MastNeededM)
	}
	if a.Model.BudgetDB != 129 {
		t.Errorf("budget = %v, want 22+3+124-20", a.Model.BudgetDB)
	}
}
