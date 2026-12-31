package coverage

import (
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"hopreach/internal/propagation"
)

func testRaster() (*image.NRGBA, propagation.Bounds) {
	img := image.NewNRGBA(image.Rect(0, 0, 400, 300))
	for y := 0; y < 300; y++ {
		for x := 0; x < 400; x++ {
			if x > 40 {
				img.SetNRGBA(x, y, color.NRGBA{uint8(x), uint8(y), uint8(x >> 8), 200})
			}
		}
	}
	return img, propagation.Bounds{North: 57, South: 55, West: -5, East: -2}
}

func TestWriteSquaresKeepsEveryValue(t *testing.T) {
	dir := t.TempDir()
	img, b := testRaster()
	s, err := WriteSquares(dir, "coverage", "100", img, b)
	if err != nil {
		t.Fatal(err)
	}
	if got := 360.0 / float64(int(squarePx)<<s.MaxZoom); got > 3.0/400 {
		t.Errorf("top zoom %d is coarser than the raster: %v degrees a pixel", s.MaxZoom, got)
	}
	n := 1 << s.MaxZoom
	for _, p := range [][2]int{{60, 20}, {200, 150}, {399, 299}, {10, 10}} {
		lon := b.West + (float64(p[0])+0.5)/400*(b.East-b.West)
		lat := b.North - (float64(p[1])+0.5)/300*(b.North-b.South)
		x, y := squareAt(lat, lon, n)
		name := strings.NewReplacer("{z}", strconv.Itoa(s.MaxZoom), "{x}", strconv.Itoa(x), "{y}", strconv.Itoa(y)).Replace(s.Path)
		f, err := os.Open(filepath.Join(dir, name))
		if err != nil {
			t.Fatal(err)
		}
		sq, err := png.Decode(f)
		f.Close()
		if err != nil {
			t.Fatal(err)
		}
		px := int(((lon+180)/360*float64(n) - float64(x)) * squarePx)
		top, foot := squareLat(float64(y), n), squareLat(float64(y+1), n)
		py := int((top - lat) / (top - foot) * squarePx)
		if got, want := color.NRGBAModel.Convert(sq.At(px, py)).(color.NRGBA), img.NRGBAAt(p[0], p[1]); got != want {
			t.Errorf("pixel %v came back as %v, want %v", p, got, want)
		}
	}
}

func TestPruneSquaresKeepsTheNewest(t *testing.T) {
	dir := t.TempDir()
	for _, name := range []string{"coverage-100", "coverage-200", "coverage-300", "coverage-precision-100", "notes"} {
		if err := os.MkdirAll(filepath.Join(dir, squaresDir, name), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := PruneSquares(dir, "coverage"); err != nil {
		t.Fatal(err)
	}
	left, err := os.ReadDir(filepath.Join(dir, squaresDir))
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, e := range left {
		names = append(names, e.Name())
	}
	if got, want := strings.Join(names, " "), "coverage-200 coverage-300 coverage-precision-100 notes"; got != want {
		t.Errorf("left %q, want %q", got, want)
	}
}
