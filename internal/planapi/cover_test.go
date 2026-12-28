package planapi

import (
	"fmt"
	"math"
	"net/http"
	"testing"
)

// box is an L-shaped outline round 56,-3 with its north-east quarter left out.
const box = `[[55.9,-3.2],[55.9,-2.8],[56,-2.8],[56,-3],[56.1,-3],[56.1,-3.2]]`

func TestAreaHasWhatIsInsideItsOutline(t *testing.T) {
	a := Area{Outline: []LatLon{{55.9, -3.2}, {55.9, -2.8}, {56, -2.8}, {56, -3}, {56.1, -3}, {56.1, -3.2}}}
	for at, want := range map[LatLon]bool{{55.95, -2.9}: true, {56.05, -3.1}: true, {56.05, -2.9}: false, {55.8, -3}: false, {56, -3.3}: false} {
		if got := a.has(Place{Lat: at[0], Lon: at[1]}); got != want {
			t.Errorf("%v: got %v", at, got)
		}
	}
}

// ridges are walls 6km apart: from the top of one, the next hides what is behind it.
func ridges(_, lon float64) float64 {
	if _, f := math.Modf(-lon*10 + 0.5); math.Abs(f-0.5) < 0.03 {
		return 350
	}
	return 40
}

func TestCoverKeepsToTheOutlineAndStopsAtTheTarget(t *testing.T) {
	h := newTestHandler(ridges)
	all := ask[CoverAnswer](t, h, "cover", `{"outline":`+box+`,"count":10,"repeaters":[]}`)
	inside := Area{Outline: []LatLon{{55.9, -3.2}, {55.9, -2.8}, {56, -2.8}, {56, -3}, {56.1, -3}, {56.1, -3.2}}}
	last := all.Area.Before
	for i, s := range all.Sites {
		if !inside.has(s.Place) {
			t.Errorf("site %d is outside the outline", i+1)
		}
		if step := all.Area.Steps[i]; step.Km2 <= last.Km2 {
			t.Errorf("site %d adds nothing: %+v then %+v", i+1, last, step)
		} else {
			last = step
		}
	}
	if len(all.Sites) < 2 {
		t.Fatalf("got %d sites, too few to test a target", len(all.Sites))
	}
	some := ask[CoverAnswer](t, h, "cover", `{"outline":`+box+`,"count":10,"target_percent":1,"repeaters":[]}`)
	if len(some.Sites) != 1 {
		t.Errorf("one site passes 1%%, got %d", len(some.Sites))
	}
}

func TestCoverByHomesGoesWherePeopleAre(t *testing.T) {
	// East of the wall there is little land in the outline, but every home.
	a := ask[CoverAnswer](t, newTestHandler(wall), "cover", `{"outline":`+box+`,"count":1,"by":"homes","homes":[[55.93,-2.85,40],[55.95,-2.83,60]],"repeaters":[]}`)
	if a.Area.Total.Homes != 100 || a.Area.Before.Homes != 0 || len(a.Sites) != 1 || a.Area.Steps[0].Homes != 100 {
		t.Fatalf("got %+v", a.Area)
	}
}

func TestSiteAddsUpInsideAnOutline(t *testing.T) {
	a := ask[SiteAnswer](t, newTestHandler(wall), "site", `{"outline":`+box+`,"homes":[[55.93,-2.85,10]],"sites":[{"lat":55.95,"lon":-3.1},{"lat":55.95,"lon":-2.9}]}`)
	if a.Area == nil || len(a.Area.Steps) != 2 || a.Area.Steps[1].Km2 <= a.Area.Steps[0].Km2 || a.Area.Steps[1].Homes != 10 {
		t.Fatalf("got %+v", a.Area)
	}
	if b := ask[SiteAnswer](t, newTestHandler(wall), "site", `{"sites":[{"lat":55.95,"lon":-3.1}]}`); b.Area != nil {
		t.Error("no outline, so nothing to add up")
	}
}

func TestCoverRejectsBadAreas(t *testing.T) {
	h := newTestHandler(flat)
	for name, body := range map[string]string{
		"nothing":     `{"count":1}`,
		"two points":  `{"outline":[[56,-3],[56.1,-3]],"count":1}`,
		"a line":      `{"outline":[[56,-3],[56.1,-3],[56.2,-3]],"count":1}`,
		"huge":        `{"outline":[[55,-5],[58,-5],[58,-2]],"count":1}`,
		"no homes":    `{"outline":` + box + `,"by":"homes","count":1}`,
		"too many":    `{"outline":` + box + `,"count":11}`,
		"over target": `{"outline":` + box + `,"count":1,"target_percent":120}`,
	} {
		if w := post(t, h, "cover", body); w.Code != http.StatusBadRequest {
			t.Errorf("%s: got %d %s", name, w.Code, w.Body)
		}
	}
}

func TestSpareSignalIsForPeopleNotLinks(t *testing.T) {
	const q = `{"sites":[{"lat":56,"lon":-3.2}],"repeaters":[{"lat":56,"lon":-2.6}]%s}`
	h := newTestHandler(flat)
	easy, strict := ask[SiteAnswer](t, h, "site", fmt.Sprintf(q, "")).Sites[0], ask[SiteAnswer](t, h, "site", fmt.Sprintf(q, `,"spare_db":12`)).Sites[0]
	if strict.CoversKm2 >= easy.CoversKm2 || strict.CoversKm2 == 0 {
		t.Errorf("covers %v km2, and %v with signal to spare", easy.CoversKm2, strict.CoversKm2)
	}
	if len(easy.Links) != len(strict.Links) || len(easy.Links) > 0 && easy.Links[0].MarginDB != strict.Links[0].MarginDB {
		t.Error("the links changed too")
	}
}

// spiked is a gentle dome with one false peak on its side.
func spiked(lat, lon float64) float64 {
	here := Place{Lat: lat, Lon: lon}
	if here.kmTo(Place{Lat: 55.95, Lon: -3.08}) < 0.1 {
		return 570
	}
	return math.Max(5, 200-20*here.kmTo(Place{Lat: 55.95, Lon: -3.12}))
}

func TestSearchIsNotFooledByASpikeInTheTiles(t *testing.T) {
	a := ask[CoverAnswer](t, newTestHandler(spiked), "cover", `{"outline":`+box+`,"count":3,"repeaters":[]}`)
	if len(a.Sites) == 0 {
		t.Fatal("found nothing at all")
	}
	for _, s := range a.Sites {
		if s.GroundM > 200 {
			t.Errorf("put a repeater on the spike, at %v m", s.GroundM)
		}
	}
}
