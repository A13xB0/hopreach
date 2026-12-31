package coverage

import (
	"fmt"
	"image"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"hopreach/internal/propagation"
)

const (
	squarePx      = 256
	squareMinZoom = 4
	squareMaxZoom = 12
	squaresDir    = "squares"
	squaresKept   = 2 // sets a raster keeps, so a page opened before the last run still works
)

// Squares is a raster cut into web map squares, so a page can fetch only what
// is on screen. Path is relative to the output folder, with {z}, {x} and {y}.
type Squares struct {
	Path    string             `json:"path"`
	MinZoom int                `json:"min_zoom"`
	MaxZoom int                `json:"max_zoom"`
	Bounds  propagation.Bounds `json:"bounds"`
}

// WriteSquares cuts img into squares from squareMinZoom to the zoom that shows
// every pixel it has. stamp names the set and has to sort by age. Each pixel is
// copied, never blended, so a colour still reads back as its signal strength.
func WriteSquares(outputDir, baseName, stamp string, img *image.NRGBA, bounds propagation.Bounds) (*Squares, error) {
	w, h := img.Rect.Dx(), img.Rect.Dy()
	if w == 0 || h == 0 {
		return nil, nil
	}
	top := squareMinZoom
	for top < squareMaxZoom && 360/float64(int(squarePx)<<top) > (bounds.East-bounds.West)/float64(w) {
		top++
	}
	set := baseName + "-" + stamp
	dir := filepath.Join(outputDir, squaresDir, set)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	for z := squareMinZoom; z <= top; z++ {
		n := 1 << z
		x0, y0 := squareAt(bounds.North, bounds.West, n)
		x1, y1 := squareAt(bounds.South, bounds.East, n)
		for y := y0; y <= y1; y++ {
			for x := x0; x <= x1; x++ {
				name := fmt.Sprintf("%d-%d-%d.png", z, x, y)
				if err := WritePNG(filepath.Join(dir, name), cutSquare(img, bounds, n, x, y)); err != nil {
					return nil, fmt.Errorf("writing square %s: %w", name, err)
				}
			}
		}
	}
	return &Squares{Path: squaresDir + "/" + set + "/{z}-{x}-{y}.png", MinZoom: squareMinZoom, MaxZoom: top, Bounds: bounds}, nil
}

// PruneSquares removes a raster's older sets, keeping the newest few.
func PruneSquares(outputDir, baseName string) error {
	root := filepath.Join(outputDir, squaresDir)
	entries, err := os.ReadDir(root)
	if os.IsNotExist(err) {
		return nil
	} else if err != nil {
		return err
	}
	var sets []string
	for _, e := range entries {
		stamp, ok := strings.CutPrefix(e.Name(), baseName+"-")
		if ok && stamp != "" && strings.Trim(stamp, "0123456789") == "" {
			sets = append(sets, e.Name())
		}
	}
	sort.Strings(sets)
	for i := 0; i < len(sets)-squaresKept; i++ {
		if err := os.RemoveAll(filepath.Join(root, sets[i])); err != nil {
			return err
		}
	}
	return nil
}

func cutSquare(img *image.NRGBA, b propagation.Bounds, n, x, y int) *image.NRGBA {
	out := image.NewNRGBA(image.Rect(0, 0, squarePx, squarePx))
	w, h := img.Rect.Dx(), img.Rect.Dy()
	var cols [squarePx]int
	for px := range cols {
		lon := (float64(x)+(float64(px)+0.5)/squarePx)/float64(n)*360 - 180
		cols[px] = int(math.Floor((lon - b.West) / (b.East - b.West) * float64(w)))
	}
	for py := 0; py < squarePx; py++ {
		lat := squareLat(float64(y)+(float64(py)+0.5)/squarePx, n)
		row := int(math.Floor((b.North - lat) / (b.North - b.South) * float64(h)))
		if row < 0 || row >= h {
			continue
		}
		from, to := img.Pix[row*img.Stride:], out.Pix[py*out.Stride:]
		for px, col := range cols {
			if col >= 0 && col < w {
				copy(to[px*4:px*4+4], from[col*4:col*4+4])
			}
		}
	}
	return out
}

// squareAt is the square holding a place, on a map n squares wide.
func squareAt(lat, lon float64, n int) (x, y int) {
	fy := (1 - math.Asinh(math.Tan(lat*math.Pi/180))/math.Pi) / 2 * float64(n)
	clamp := func(v float64) int { return min(max(int(math.Floor(v)), 0), n-1) }
	return clamp((lon + 180) / 360 * float64(n)), clamp(fy)
}

func squareLat(y float64, n int) float64 {
	return math.Atan(math.Sinh(math.Pi*(1-2*y/float64(n)))) * 180 / math.Pi
}
