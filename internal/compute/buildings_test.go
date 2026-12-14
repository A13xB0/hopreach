package compute

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"hopreach/internal/buildings"
	"hopreach/internal/demgrid"
	"hopreach/internal/propagation"
)

func TestRemoteSupportsBuildingsNeedsTheFeature(t *testing.T) {
	for _, tc := range []struct {
		body string
		ok   bool
	}{
		{`{"worker_connected":true}`, false},
		{`{"worker_connected":true,"features":["buildings"]}`, true},
	} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write([]byte(tc.body)) }))
		e := New()
		e.SetRemote(srv.Listener.Addr().String(), "")
		if err := e.remoteSupportsBuildings(); (err == nil) != tc.ok {
			t.Errorf("status %s: err = %v, want ok=%v", tc.body, err, tc.ok)
		}
		srv.Close()
	}
}

func TestMarginsPriceBuildingsOnCPU(t *testing.T) {
	grid := &demgrid.Grid{Zoom: 11, MinTileX: 1000, MinTileY: 600, TilesWide: 1, TilesHigh: 1, Width: 256, Height: 256, Elev: make([]float32, 256*256)}
	p := propagation.Params{FrequencyMHz: 868, TxPowerDBm: 22, TxAntennaGainDB: 3, RxSensitivityDB: -124, FadeMarginDB: 0, RxHeightM: 2}
	sites := []propagation.Site{{Lat: 56.00, Lon: -3.20, TxHeightM: 10}}
	bounds := propagation.Bounds{South: 56.01, North: 56.02, West: -3.21, East: -3.19}
	// A solid 20 m block across the whole receiver area, ~600 m from the site.
	wall := buildings.Building{HeightM: 20, Footprint: [][2]float64{{56.005, -3.25}, {56.005, -3.15}, {56.008, -3.15}, {56.008, -3.25}}}

	e := New()
	e.Setup("cpu")
	bare := e.Margins(grid, sites, bounds, 8, 8, 20, p, nil)
	e.SetBuildings([]buildings.Building{wall})
	built := e.Margins(grid, sites, bounds, 8, 8, 20, p, nil)
	for i := range bare {
		if !(built[i] < bare[i]-10) {
			t.Fatalf("pixel %d: %.1f dB with the block vs %.1f without, want >10 dB lower", i, built[i], bare[i])
		}
	}
}
