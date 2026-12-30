package main

import (
	"testing"

	"hopreach/internal/geo"
	"hopreach/internal/meshsource"
)

func TestSelectRepeatersInScopedOnlyArea(t *testing.T) {
	region, err := geo.Parse([]byte(`{"type":"Feature","properties":{"scoped_only":true},
		"geometry":{"type":"Polygon","coordinates":[[[0,0],[2,0],[2,2],[0,2],[0,0]]]}}`))
	if err != nil {
		t.Fatal(err)
	}
	at := 1.0
	nodes := []meshsource.Node{
		{PublicKey: "AA", Lat: &at, Lon: &at, DefaultScope: "#wls"},
		{PublicKey: "BB", Lat: &at, Lon: &at},
		{PublicKey: "CC", Lat: &at, Lon: &at},
	}
	got := selectRepeaters(nodes, region, map[string][]string{"bb": {"#northwest"}}, appConfig{})
	if len(got) != 2 || got[0].PublicKey != "AA" || got[1].PublicKey != "BB" {
		t.Errorf("got %v, want AA (its own scope) and BB (seen passing on scoped traffic)", got)
	}
}
