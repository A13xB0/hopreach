package planapi

import (
	"os"
	"path/filepath"
	"testing"

	"hopreach/internal/clutter"
)

func TestRepeatersOnTheMapKeepTheirOwnSetup(t *testing.T) {
	h := newTestHandler(flat)
	h.cfg.RepeatersFile = filepath.Join(t.TempDir(), "repeaters.geojson")
	err := os.WriteFile(h.cfg.RepeatersFile, []byte(`{"features":[
		{"geometry":{"coordinates":[-3.1,56]},"properties":{"calibrated":true,"calibrated_height_m":12,"calibrated_gain_db":-6}},
		{"geometry":{"coordinates":[-3.2,56]},"properties":{"calibrated":false,"calibrated_height_m":3}}]}`), 0o644)
	if err != nil {
		t.Fatal(err)
	}
	got := []Place{{Lat: 56.000001, Lon: -3.1, MastM: 2}, {Lat: 56, Lon: -3.2, MastM: 2}, {Lat: 56, Lon: -3.3, MastM: 2}}
	h.useKnown(got)
	if got[0].MastM != 12 || got[0].gainDB != -6 {
		t.Errorf("a known repeater came out as %+v", got[0])
	}
	if got[1].MastM != 2 || got[2].MastM != 2 {
		t.Errorf("others were changed: %+v", got[1:])
	}
}

func TestListenersLossShrinksCoverageNotLinks(t *testing.T) {
	ask := `{"sites":[{"lat":56,"lon":-3.1,"mast_m":5}],"repeaters":[{"lat":56,"lon":-3.0,"mast_m":5}],"area_km":25}`
	h := newTestHandler(flat)
	open := decode[SiteAnswer](t, post(t, h, "site", ask)).Sites[0]
	h.around.loss = clutter.Loss{AlwaysDB: 13}
	lossy := decode[SiteAnswer](t, post(t, h, "site", ask)).Sites[0]
	if lossy.CoversKm2 >= open.CoversKm2 {
		t.Errorf("covers %v with a loss, %v without", lossy.CoversKm2, open.CoversKm2)
	}
	if lossy.Links[0].MarginDB != open.Links[0].MarginDB {
		t.Errorf("the link changed from %v to %v", open.Links[0].MarginDB, lossy.Links[0].MarginDB)
	}
}
