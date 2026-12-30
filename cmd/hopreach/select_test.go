package main

import (
	"slices"
	"testing"

	yconfig "hopreach/internal/config"
	"hopreach/internal/geo"
	"hopreach/internal/meshsource"
)

func TestSelectRepeatersByArea(t *testing.T) {
	square := func(west, east string) geo.Boundary {
		b, err := geo.Parse([]byte(`{"type":"Polygon","coordinates":[[[` + west + `,0],[` + east + `,0],[` + east + `,2],[` + west + `,2],[` + west + `,0]]]}`))
		if err != nil {
			t.Fatal(err)
		}
		return b
	}
	node := func(key string, lon float64, scope string) meshsource.Node {
		lat := 1.0
		return meshsource.Node{PublicKey: key, Lat: &lat, Lon: &lon, DefaultScope: scope}
	}
	nodes := []meshsource.Node{
		node("OPEN", 1, ""), node("OVERLAP", 2.5, ""), node("OUTSIDE", 9, "#abc"),
		node("OWN", 4, "#abc"), node("SEEN", 4, ""), node("NONE", 4, ""),
	}
	observed := map[string][]string{"seen": {"#def"}}

	for _, c := range []struct {
		name string
		rule yconfig.ScopeRule
		want []string
	}{
		{"no rule", yconfig.ScopeRule{}, []string{"OPEN", "OVERLAP", "OWN", "SEEN", "NONE"}},
		{"any scope", yconfig.ScopeRule{Any: true}, []string{"OPEN", "OVERLAP", "OWN", "SEEN"}},
		{"named scope", yconfig.ScopeRule{Names: []string{"abc"}}, []string{"OPEN", "OVERLAP", "OWN"}},
		{"named scope seen passing", yconfig.ScopeRule{Names: []string{"def"}}, []string{"OPEN", "OVERLAP", "SEEN"}},
	} {
		areas := []area{{Boundary: square("0", "3")}, {square("2", "5"), c.rule}}
		var got []string
		for _, n := range selectRepeaters(nodes, areas, observed, appConfig{}) {
			got = append(got, n.PublicKey)
		}
		if !slices.Equal(got, c.want) {
			t.Errorf("%s: got %v, want %v", c.name, got, c.want)
		}
	}
}

func TestSingleRegionStillWorks(t *testing.T) {
	yc := yconfig.Default()
	yc.Region.BoundaryPath = "/a.geojson"
	yc.Region.RequiredScope = "#abc"
	c := toAppConfig(yc)
	if len(c.regions) != 1 || c.regions[0].BoundaryPath != "/a.geojson" || c.requiredScope != "abc" {
		t.Errorf("got regions %+v, required scope %q", c.regions, c.requiredScope)
	}
}
