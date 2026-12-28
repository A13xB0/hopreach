package demgrid

import (
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// ground makes a flat tile with some pixels at other heights.
func ground(base float32, at map[[2]int]float32) []float32 {
	out := make([]float32, tileSize*tileSize)
	for i := range out {
		out[i] = base
	}
	for p, h := range at {
		out[p[1]*tileSize+p[0]] = h
	}
	return out
}

func TestSuspectsFindsOnlyPartsWithASteepStep(t *testing.T) {
	// Pixel 10,70 is in the first column and second row of 64-pixel parts
	got := Suspects(ground(20, map[[2]int]float32{{10, 70}: 571, {200, 200}: 60}), 11)
	if len(got) != 1 || got[0] != (Part{X: 0, Y: 1}) {
		t.Errorf("Suspects = %v, want only part 0,1", got)
	}
	// The same step covers less ground at zoom 12, so it's steeper
	if got := Suspects(ground(20, map[[2]int]float32{{200, 200}: 60}), 12); len(got) != 1 {
		t.Errorf("zoom 12: Suspects = %v, want one part for a 40 m step", got)
	}
	if got := Suspects(ground(20, map[[2]int]float32{{10, 70}: 571}), 10); got != nil {
		t.Errorf("zoom 10: Suspects = %v, want none", got)
	}
	if got := Suspects(ground(20, map[[2]int]float32{{10, 70}: 571}), FineZoom); got != nil {
		t.Errorf("Suspects = %v at the detailed level, want none", got)
	}
}

func TestRepairRemovesFalseHillsAndKeepsCliffs(t *testing.T) {
	// A false hill three pixels wide, and a real 300 m cliff the detailed tile has too
	coarse := map[[2]int]float32{{10, 10}: 571, {11, 10}: 580, {12, 10}: 571}
	fine := map[[2]int]float32{}
	for y := 0; y < tileSize; y++ {
		for x := 160; x < tileSize; x++ {
			fine[[2]int{x, y}] = 320
			coarse[[2]int{x / 4, y / 4}] = 320
		}
	}
	elev := ground(20, coarse)
	if n := Repair(elev, 11, Part{}, ground(20, fine)); n != 3 {
		t.Errorf("Repair fixed %d pixels, want 3", n)
	}
	for x := 0; x < 64; x++ {
		want := float32(20)
		if x >= 40 {
			want = 320
		}
		if got := elev[10*tileSize+x]; got != want {
			t.Fatalf("pixel %d is %v m, want %v", x, got, want)
		}
	}
}

// A different height that no steep step leads to is just another survey.
func TestRepairLeavesGentleDifferences(t *testing.T) {
	coarse := map[[2]int]float32{}
	for i := 0; i < tileSize*tileSize; i++ {
		coarse[[2]int{i % tileSize, i / tileSize}] = 85
	}
	elev := ground(0, coarse)
	if n := Repair(elev, 11, Part{}, ground(13, nil)); n != 0 {
		t.Errorf("Repair changed %d pixels, want none", n)
	}
}

func TestRepairFillsFalseHoles(t *testing.T) {
	elev := ground(200, map[[2]int]float32{{100, 5}: -400})
	if n := Repair(elev, 11, Part{X: 1}, ground(200, nil)); n != 1 || elev[5*tileSize+100] != 200 {
		t.Errorf("fixed %d, height %v, want 1 and 200", n, elev[5*tileSize+100])
	}
}

func TestLoadRepairsFromTheDetailedTile(t *testing.T) {
	serve := func(w http.ResponseWriter, elev []float32) {
		img := image.NewRGBA(image.Rect(0, 0, tileSize, tileSize))
		for i, e := range elev {
			v := int(e) + 32768
			img.Set(i%tileSize, i/tileSize, color.RGBA{R: uint8(v >> 8), G: uint8(v), A: 255})
		}
		_ = png.Encode(w, img)
	}
	asked := 0
	missing := false
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasPrefix(r.URL.Path, "/11/"):
			serve(w, ground(20, map[[2]int]float32{{130, 130}: 571}))
		case missing:
			http.NotFound(w, r)
		default:
			asked++
			serve(w, ground(25, nil))
		}
	}))
	defer srv.Close()

	b := Bounds{South: 56.05, North: 56.06, West: -3.28, East: -3.27}
	high := func() float32 {
		g, err := Load(b, 11, t.TempDir(), srv.URL, srv.Client(), nil)
		if err != nil {
			t.Fatal(err)
		}
		defer g.Close()
		top := float32(0)
		for _, e := range g.Elev {
			top = max(top, e)
		}
		return top
	}
	if got := high(); got != 25 || asked != 1 {
		t.Errorf("highest ground %v m after %d detailed tiles, want 25 after 1", got, asked)
	}
	// Nothing to check against: the tile is still used, as it was
	missing = true
	if got := high(); got != 571 {
		t.Errorf("highest ground %v m with no detailed tile, want 571", got)
	}
}
