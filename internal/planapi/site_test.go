package planapi

import (
	"context"
	"errors"
	"testing"
)

func bit(b []byte, i int) bool { return b[i/8]>>(i%8)&1 == 1 }

func TestSiteBehindTheWallAddsTheFarSide(t *testing.T) {
	// One repeater east of the wall; the site is west of it.
	a := decode[SiteAnswer](t, post(t, newTestHandler(wall), "site",
		`{"sites":[{"lat":56,"lon":-3.1,"mast_m":30}],"repeaters":[{"lat":56,"lon":-2.9,"mast_m":30}],"area_km":10}`))
	s, m := a.Sites[0], a.Map
	if s.AddsKm2 <= 0 || s.AddsKm2 > s.CoversKm2 || s.CoversKm2 > m.LandKm2 {
		t.Fatalf("adds %v, covers %v, land %v", s.AddsKm2, s.CoversKm2, m.LandKm2)
	}
	west, east := 0, 0
	for i := range m.Width * m.Height {
		if !bit(s.Adds, i) {
			continue
		}
		if bit(m.Covered, i) {
			t.Fatal("a cell can't be both covered now and added")
		}
		if lon := m.West + (float64(i%m.Width)+.5)/float64(m.Width)*(m.East-m.West); lon < -3 {
			west++
		} else {
			east++
		}
	}
	if west < 10*max(east, 1) {
		t.Errorf("added %d cells west of the wall and %d east, want nearly all west", west, east)
	}
}

func TestSiteBesideARepeaterAddsAlmostNothing(t *testing.T) {
	a := decode[SiteAnswer](t, post(t, newTestHandler(flat), "site",
		`{"sites":[{"lat":56,"lon":-3}],"repeaters":[{"lat":56,"lon":-3}],"area_km":10}`))
	if a.Sites[0].AddsKm2 != 0 {
		t.Errorf("same spot, same mast: adds %v km2, want 0", a.Sites[0].AddsKm2)
	}
}

func TestSiteWithNoRepeatersYet(t *testing.T) {
	a := decode[SiteAnswer](t, post(t, newTestHandler(flat), "site", `{"sites":[{"lat":56,"lon":-3}],"area_km":10}`))
	if a.Map.CoveredKm2 != 0 || a.Sites[0].AddsKm2 != a.Sites[0].CoversKm2 || a.Sites[0].Links == nil {
		t.Errorf("everything it covers is new: %+v", a.Sites[0])
	}
}

func TestWaterIsNotCounted(t *testing.T) {
	half := func(_, lon float64) float64 { // sea bed east of -3
		if lon > -3 {
			return -20
		}
		return 50
	}
	m := decode[SiteAnswer](t, post(t, newTestHandler(half), "site", `{"sites":[{"lat":56,"lon":-3}],"area_km":10}`)).Map
	if all := 20.0 * 20; m.LandKm2 < all*0.45 || m.LandKm2 > all*0.55 {
		t.Errorf("land = %v km2, want about half of %v", m.LandKm2, all)
	}
	if m.Relief[0] == 0 || m.Relief[m.Width-1] != 0 {
		t.Error("want land in the west and water in the east")
	}
}

func TestLinksAreBestFirstAndSkipHopeless(t *testing.T) {
	a := decode[SiteAnswer](t, post(t, newTestHandler(wall), "site",
		`{"sites":[{"lat":56,"lon":-3.1}],"repeaters":[{"lat":56,"lon":-2.99},{"lat":56.09,"lon":-3.1},{"lat":56.02,"lon":-3.1}],"area_km":10}`))
	l := a.Sites[0].Links
	if len(l) != 2 || l[0].Repeater != 2 || l[1].Repeater != 1 {
		t.Fatalf("want repeater 2 then 1, and not the one behind the wall: %+v", l)
	}
	if n := len(l[1].GroundM); n != profileSteps+1 {
		t.Errorf("profile has %d points, want %d", n, profileSteps+1)
	}
}

func TestThinKeepsANarrowRidge(t *testing.T) {
	h := make([]float64, 301)
	h[143] = 200
	top := 0.0
	for _, v := range thin(h) {
		top = max(top, v)
	}
	if top != 200 {
		t.Error("the ridge was lost")
	}
}

func TestSlowPlansStop(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err := newTestHandler(flat).site(ctx, SiteQuestion{Sites: []Place{{Lat: 56, Lon: -3}}})
	if !errors.Is(err, context.Canceled) {
		t.Errorf("err = %v, want it to stop", err)
	}
}
