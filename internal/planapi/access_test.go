package planapi

import (
	"bytes"
	"compress/gzip"
	"encoding/binary"
	"os"
	"path/filepath"
	"testing"
)

// writeAccess makes a 20x20 map around 56,-3 with cells of about 100m.
func writeAccess(t *testing.T, set map[[2]int]byte) string {
	t.Helper()
	const n = 20
	halfLat, halfLon := n*0.05/kmPerDegLat, n*0.05/kmPerDegLon(56)
	var b bytes.Buffer
	z := gzip.NewWriter(&b)
	_, _ = z.Write([]byte(accessMagic))
	_ = binary.Write(z, binary.LittleEndian, accessHeader{South: 56 - halfLat, North: 56 + halfLat, West: -3 - halfLon, East: -3 + halfLon, Width: n, Height: n})
	cells := make([]byte, n*n)
	for at, v := range set {
		cells[at[1]*n+at[0]] = v
	}
	_, _ = z.Write(cells)
	_ = z.Close()
	path := filepath.Join(t.TempDir(), "access.bin")
	if err := os.WriteFile(path, b.Bytes(), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestAccessFindsWhatIsNear(t *testing.T) {
	m, err := readAccessMap(writeAccess(t, map[[2]int]byte{{13, 10}: accessRoad, {10, 10}: accessWood, {10, 5}: accessBuilding | accessMast}))
	if err != nil {
		t.Fatal(err)
	}
	a := m.near(56-0.0001, -3+0.0001) // cell 10,10
	if a.RoadM == nil || *a.RoadM < 290 || *a.RoadM > 310 {
		t.Errorf("road: %v, want about 300", a.RoadM)
	}
	if a.BuildingM == nil || *a.BuildingM < 490 || *a.BuildingM > 510 || !a.Wood || a.TrackM != nil {
		t.Errorf("got %+v", a)
	}
	if m.near(57, -3) != nil {
		t.Error("somewhere off the map should have no answer")
	}
}

func TestAccessMakesAwkwardSpotsWorkHarder(t *testing.T) {
	near, far := 50, 1200
	easy := &Access{RoadM: &near, BuildingM: &near}
	hill := &Access{TrackM: &far}
	wood := &Access{RoadM: &near, Wood: true}
	var none *Access
	if !(easy.effortDB() < none.effortDB() && none.effortDB() < wood.effortDB() && wood.effortDB() < hill.effortDB()) {
		t.Errorf("easy %v, none %v, wood %v, hill %v", easy.effortDB(), none.effortDB(), wood.effortDB(), hill.effortDB())
	}
}

func TestBrokenAccessMapIsRefused(t *testing.T) {
	path := filepath.Join(t.TempDir(), "bad.bin")
	if err := os.WriteFile(path, []byte("not a map"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := readAccessMap(path); err == nil {
		t.Error("want an error")
	}
	if h := New(Config{AccessFile: path}); h.access != nil {
		t.Error("the planner should carry on without it")
	}
}
