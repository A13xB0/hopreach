package buildings

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestWriteMapTiles(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "buildings")
	set := &Set{Source: "test", Buildings: []Building{square(56, -3.2, 0.0003, 9), square(56, -3.2001, 0.0001, 6)}}
	set.Buildings[1].HeightSource = "default"
	idx, err := WriteMapTiles(dir, set)
	if err != nil {
		t.Fatal(err)
	}
	if idx.Count != 2 || len(idx.Tiles) != 1 || idx.Heights["tag"] != 1 || idx.Heights["default"] != 1 {
		t.Errorf("index = %+v", idx)
	}
	raw, err := os.ReadFile(filepath.Join(dir, "15", idx.Tiles[0]+".json"))
	if err != nil {
		t.Fatal(err)
	}
	var tile mapTile
	if err := json.Unmarshal(raw, &tile); err != nil || len(tile.B) != 2 || len(tile.B[0]) != 2+8 {
		t.Errorf("tile = %s (%v)", raw, err)
	}
}
