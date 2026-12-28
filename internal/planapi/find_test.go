package planapi

import (
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"testing"
)

// bowl is a place at 56,-3 ringed by a 300m wall 4 to 6km out, with a 420m
// summit on its east side at bowlTop.
func bowl(lat, lon float64) float64 {
	here := Place{Lat: lat, Lon: lon}
	if here.kmTo(bowlTop) < 0.4 {
		return 420
	}
	if d := here.kmTo(Place{Lat: 56, Lon: -3}); d > 4 && d < 6 {
		return 300
	}
	return 50
}

var bowlTop = Place{Lat: 56, Lon: -2.92}

func ask[A any](t *testing.T, h *Handler, path, body string) A {
	t.Helper()
	w := post(t, h, path, body)
	if w.Code != http.StatusOK {
		t.Fatalf("%s: %d %s", path, w.Code, w.Body)
	}
	var a A
	if err := json.Unmarshal(w.Body.Bytes(), &a); err != nil {
		t.Fatal(err)
	}
	return a
}

func TestFindPutsOneSiteWhereBothSidesCanSeeIt(t *testing.T) {
	a := ask[FindAnswer](t, newTestHandler(bowl), "find", `{"from":{"lat":56,"lon":-3},"goals":[{"lat":56,"lon":-2.6,"mast_m":10}]}`)
	if len(a.Now) != 0 && a.Now[0].MarginDB >= 0 {
		t.Fatalf("the wall should block the direct link, got %+v", a.Now)
	}
	if len(a.Options) == 0 || len(a.Options[0].Sites) != 1 {
		t.Fatalf("want one new site, got %+v", a.Options)
	}
	for _, o := range a.Options {
		if len(o.Hops) != len(o.Sites)+1 {
			t.Errorf("%d hops for %d sites", len(o.Hops), len(o.Sites))
		}
		for _, hop := range o.Hops {
			if hop.MarginDB < 0 {
				t.Errorf("a suggested hop has %v dB to spare", hop.MarginDB)
			}
		}
	}
}

func TestFindOptionsAreDifferentIdeas(t *testing.T) {
	a := ask[FindAnswer](t, newTestHandler(flat), "find", `{"from":{"lat":56,"lon":-3,"mast_m":20},"goals":[{"lat":56,"lon":-2.8,"mast_m":20}],"mast_m":20}`)
	if len(a.Options) != optionsShown {
		t.Fatalf("got %d options", len(a.Options))
	}
	for i, o := range a.Options {
		for _, p := range a.Options[:i] {
			if d := o.Sites[0].kmTo(p.Sites[0].Place); d < apartKm {
				t.Errorf("two options only %.1f km apart", d)
			}
		}
	}
}

// twoWalls needs a site on each: neither can see over the other from the ground.
func twoWalls(_, lon float64) float64 {
	const slope = 310 / 0.01 // metres a degree, about 500 a kilometre
	off := math.Min(math.Abs(lon+2.9), math.Abs(lon+2.6))
	return math.Max(40, 350-slope*math.Max(0, off-0.002)) // a flat top, wide enough to stand on
}

func TestFindUsesTwoSitesOnlyWhenOneWontDo(t *testing.T) {
	const q = `{"from":{"lat":56,"lon":-3},"goals":[{"lat":56,"lon":-2.5}],"max_new":%d}`
	h := newTestHandler(twoWalls)
	if a := ask[FindAnswer](t, h, "find", fmt.Sprintf(q, 1)); len(a.Options) != 0 {
		t.Fatalf("one site shouldn't be enough, got %+v", a.Options)
	}
	a := ask[FindAnswer](t, h, "find", fmt.Sprintf(q, 2))
	if len(a.Options) == 0 || len(a.Options[0].Sites) != 2 {
		t.Fatalf("want two sites, got %+v", a.Options)
	}
}

func TestFindReportsEveryIdeaHoweverPoor(t *testing.T) {
	a := ask[FindAnswer](t, newTestHandler(bowl), "find", `{"from":{"lat":56,"lon":-3},"goals":[{"lat":56,"lon":-2.6}],"ideas":[{"lat":56.01,"lon":-3.01},{"lat":56,"lon":-2.92}]}`)
	if len(a.Ideas) != 2 {
		t.Fatalf("got %d ideas back, want 2", len(a.Ideas))
	}
	if last := a.Ideas[0].Hops[1]; last.MarginDB >= 0 {
		t.Errorf("the idea inside the bowl shouldn't reach out, got %v dB", last.MarginDB)
	}
	if h := a.Ideas[1].Hops; h[0].MarginDB < 0 || h[1].MarginDB < 0 {
		t.Errorf("the summit should reach both, got %v and %v", h[0].MarginDB, h[1].MarginDB)
	}
}

func TestFindRejectsBadQuestions(t *testing.T) {
	h := newTestHandler(flat)
	for name, body := range map[string]string{
		"no goals":   `{"from":{"lat":56,"lon":-3},"goals":[]}`,
		"too many":   `{"from":{"lat":56,"lon":-3},"goals":[{"lat":56.1,"lon":-3}],"max_new":9}`,
		"far away":   `{"from":{"lat":56,"lon":-3},"goals":[{"lat":59,"lon":-3}]}`,
		"idea there": `{"from":{"lat":56,"lon":-3},"goals":[{"lat":56.1,"lon":-3}],"ideas":[{"lat":56,"lon":-3}]}`,
	} {
		if w := post(t, h, "find", body); w.Code != http.StatusBadRequest {
			t.Errorf("%s: got %d %s", name, w.Code, w.Body)
		}
	}
}

func TestCoverFillsTheGapAndStaysInReach(t *testing.T) {
	h := newTestHandler(wall) // a repeater on the west side can't reach the east
	a := ask[CoverAnswer](t, h, "cover", `{"outline":[[55.93,-3.13],[55.93,-2.87],[56.07,-2.87],[56.07,-3.13]],"spare_db":6,"count":2,"repeaters":[{"lat":56,"lon":-3.05}]}`)
	after := a.Area.Steps[len(a.Area.Steps)-1]
	if len(a.Sites) == 0 || after.Km2 <= a.Area.Before.Km2 || after.Km2 > a.Area.Total.Km2 {
		t.Fatalf("got %d sites, %+v", len(a.Sites), a.Area)
	}
	if a.Area.Faint.Km2 < a.Area.Before.Km2 {
		t.Errorf("faint cover is less than good cover: %+v", a.Area)
	}
	if s := a.Sites[0]; len(s.Links) == 0 || s.Links[0].MarginDB < 0 {
		t.Errorf("the first site can't reach the mesh: %+v", s.Links)
	}
}
