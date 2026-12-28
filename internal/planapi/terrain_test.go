package planapi

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"hopreach/internal/propagation"
)

func TestTileLoaderRefusesMissingTiles(t *testing.T) {
	gone := httptest.NewServer(http.NotFoundHandler())
	defer gone.Close()
	load := tileLoader(Config{DEMZoom: 11, DEMCacheDir: t.TempDir(), DEMTileURL: gone.URL})
	if _, err := load(propagation.Bounds{South: 56, North: 56.01, West: -3.01, East: -3}); !errors.Is(err, errTerrain) {
		t.Errorf("err = %v, want errTerrain", err)
	}
}
