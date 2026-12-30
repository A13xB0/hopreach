package demgrid

import (
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
)

// One point's height must match the grid of everything around it, on tile edges
// too, without loading more than the tiles it touches.
func TestHeightAtMatchesAWholeGrid(t *testing.T) {
	var asked atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked.Add(1)
		n := 0
		for _, c := range r.URL.Path {
			n = n*7 + int(c)
		}
		img := image.NewNRGBA(image.Rect(0, 0, tileSize, tileSize))
		for i := 0; i < tileSize*tileSize; i++ {
			img.SetNRGBA(i%tileSize, i/tileSize, color.NRGBA{R: 128, G: uint8(n + i%tileSize), B: uint8(i / tileSize), A: 255})
		}
		_ = png.Encode(w, img)
	}))
	defer srv.Close()

	const zoom = 13
	b := Bounds{South: 56.1, North: 56.3, West: -3.5, East: -3.1}
	whole, err := Load(b, zoom, t.TempDir(), srv.URL, srv.Client(), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer whole.Close()

	edge := float64(whole.MinTileX+2)/8192*360 - 180
	for _, pt := range [][2]float64{{56.2, -3.3}, {56.2137, -3.2719}, {56.2, edge}, {56.2, edge - 1e-6}} {
		asked.Store(0)
		got, err := HeightAt(pt[0], pt[1], zoom, t.TempDir(), srv.URL, srv.Client())
		if err != nil {
			t.Fatal(err)
		}
		if want := whole.At(pt[0], pt[1]); got-want > 1e-6 || want-got > 1e-6 {
			t.Errorf("height at %v = %v, want %v", pt, got, want)
		}
		if n := asked.Load(); n > 4 {
			t.Errorf("height at %v loaded %d tiles, want 4 at most", pt, n)
		}
	}
}
