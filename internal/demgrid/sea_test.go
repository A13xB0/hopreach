package demgrid

import (
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
)

func TestFillSea(t *testing.T) {
	elev := []float32{-78, -0.5, 0, 0.5, 300}
	FillSea(elev)
	if want := []float32{0, 0, 0, 0.5, 300}; !slices.Equal(elev, want) {
		t.Errorf("got %v, want %v", elev, want)
	}
}

// Seabed comes out as sea level, but a false hole inland is still repaired to
// the ground around it.
func TestLoadFillsTheSeaAfterRepairing(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		img := image.NewNRGBA(image.Rect(0, 0, tileSize, tileSize))
		for i := 0; i < tileSize*tileSize; i++ {
			h, x := 32768+40, i%tileSize
			if strings.HasPrefix(r.URL.Path, "/11/") {
				if x == 100 && i/tileSize == 100 {
					h = 32768 - 3000
				} else if x >= 200 {
					h = 32768 - 15
				}
			}
			img.SetNRGBA(x, i/tileSize, color.NRGBA{R: uint8(h >> 8), G: uint8(h), A: 255})
		}
		_ = png.Encode(w, img)
	}))
	defer srv.Close()

	g, err := Load(Bounds{South: 56.05, North: 56.06, West: -3.28, East: -3.27}, 11, t.TempDir(), srv.URL, srv.Client(), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer g.Close()
	for x, want := range map[int]float32{50: 40, 100: 40, 230: 0} {
		if got := g.Elev[100*g.Width+x]; got != want {
			t.Errorf("height at column %d = %v, want %v", x, got, want)
		}
	}
}
