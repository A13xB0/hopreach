package demgrid

import (
	"image"
	"image/color"
	"testing"
)

// Reading the bytes directly must give what asking for each colour does.
func TestFromPixelsMatchesColours(t *testing.T) {
	rgba, nrgba := image.NewRGBA(image.Rect(0, 0, tileSize, tileSize)), image.NewNRGBA(image.Rect(0, 0, tileSize, tileSize))
	for y := 0; y < tileSize; y++ {
		for x := 0; x < tileSize; x++ {
			c := color.NRGBA{R: uint8(127 + x%4), G: uint8(x), B: uint8(y), A: 255}
			rgba.Set(x, y, c)
			nrgba.Set(x, y, c)
		}
	}
	for _, img := range []image.Image{rgba, nrgba} {
		got := make([]float32, TilePixels)
		if !fromPixels(img, got) {
			t.Fatalf("%T wasn't read", img)
		}
		for i, v := range got {
			r, g, b, _ := img.At(i%tileSize, i/tileSize).RGBA()
			if want := float32((float64(r>>8)*256 + float64(g>>8) + float64(b>>8)/256) - 32768); v != want {
				t.Fatalf("%T pixel %d is %v, want %v", img, i, v, want)
			}
		}
	}
	nrgba.SetNRGBA(5, 5, color.NRGBA{A: 100})
	if fromPixels(nrgba, make([]float32, TilePixels)) {
		t.Error("a see-through pixel must take the slow way")
	}
}

func TestTileCopiesOneTile(t *testing.T) {
	elev := make([]float32, 2*TilePixels)
	for i := range elev {
		elev[i] = float32(i)
	}
	g, err := NewFromElev(11, 7, 9, 2, 1, elev)
	if err != nil {
		t.Fatal(err)
	}
	tile, err := g.Tile(8, 9)
	if err != nil {
		t.Fatal(err)
	}
	if tile[0] != 256 || tile[tileSize] != 512+256 {
		t.Errorf("got %v and %v, want the second tile's rows", tile[0], tile[tileSize])
	}
	if _, err := g.Tile(9, 9); err == nil {
		t.Error("a tile outside the grid must be an error")
	}
}
