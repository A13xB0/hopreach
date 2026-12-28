package demgrid

import "math"

// The coarser terrain tiles have a few false hills and holes, thousands of
// metres high or deep. The more detailed level rarely does, so it settles
// whether a sudden step is one of them or a real cliff.
const (
	FineZoom  = 13   // what to check against
	stepM     = 60.0 // from one pixel to the next at zoom 11, about 55 degrees
	falseM    = 30.0 // this far outside every detailed height nearby
	nearbyPix = 2    // coarse pixels each way that count as nearby
)

// Part is one of the detailed tiles that together cover a coarser tile.
type Part struct{ X, Y int }

// Parts is how many detailed tiles cover a coarse one, each way. 0: not to be
// checked. Below zoom 11 the coarse tiles are sometimes the better survey.
func Parts(zoom int) int {
	if zoom >= FineZoom || zoom < 11 {
		return 0
	}
	return 1 << (FineZoom - zoom)
}

// Suspects lists the parts of a tile that have a step steep enough to be false.
func Suspects(elev []float32, zoom int) []Part {
	n := Parts(zoom)
	if n == 0 {
		return nil
	}
	size, limit := tileSize/n, steepStep(zoom)
	bad := make([]bool, n*n)
	check := func(a, b int) {
		if steep(elev[a], elev[b], limit) {
			for _, i := range [2]int{a, b} {
				bad[i/tileSize/size*n+i%tileSize/size] = true
			}
		}
	}
	for i := range elev {
		if i%tileSize > 0 {
			check(i, i-1)
		}
		if i >= tileSize {
			check(i, i-tileSize)
		}
	}
	var out []Part
	for i, b := range bad {
		if b {
			out = append(out, Part{X: i % n, Y: i / n})
		}
	}
	return out
}

// Repair corrects the false hills and holes in one part of a tile, from the
// detailed tile covering it, and returns how many pixels it changed. Only ones
// that reach a steep step count: elsewhere the two levels can just come from
// different surveys, and neither is known to be the better.
func Repair(elev []float32, zoom int, p Part, fine []float32) int {
	n := Parts(zoom)
	if n == 0 || p.X < 0 || p.Y < 0 || p.X >= n || p.Y >= n {
		return 0
	}
	size, limit := tileSize/n, steepStep(zoom)
	at := func(x, y int) *float32 { return &elev[(p.Y*size+y)*tileSize+p.X*size+x] }
	wrong := func(x, y int) bool {
		lo, hi := heights(fine, n, x, y)
		return *at(x, y) > hi+falseM || *at(x, y) < lo-falseM
	}

	// Start from the steep steps and spread through wrong pixels next to each other
	seen := make([]bool, size*size)
	var todo [][2]int
	visit := func(x, y int) {
		if x < 0 || y < 0 || x >= size || y >= size || seen[y*size+x] || !wrong(x, y) {
			return
		}
		seen[y*size+x] = true
		todo = append(todo, [2]int{x, y})
	}
	for y := 0; y < size; y++ {
		for x := 0; x < size; x++ {
			if x > 0 && steep(*at(x, y), *at(x-1, y), limit) {
				visit(x, y)
				visit(x-1, y)
			}
			if y > 0 && steep(*at(x, y), *at(x, y-1), limit) {
				visit(x, y)
				visit(x, y-1)
			}
		}
	}
	for i := 0; i < len(todo); i++ {
		x, y := todo[i][0], todo[i][1]
		visit(x-1, y)
		visit(x+1, y)
		visit(x, y-1)
		visit(x, y+1)
	}
	for _, c := range todo {
		*at(c[0], c[1]) = mean(fine, n, c[0], c[1])
	}
	return len(todo)
}

// steepStep is the step from one pixel to the next that needs checking. Pixels
// are half as wide at each finer zoom.
func steepStep(zoom int) float32 { return float32(math.Ldexp(stepM, 11-zoom)) }

func steep(a, b, limit float32) bool { return a-b > limit || b-a > limit }

// heights is the lowest and highest detailed ground near a coarse pixel.
func heights(fine []float32, n, x, y int) (lo, hi float32) {
	lo, hi = float32(math.Inf(1)), float32(math.Inf(-1))
	for fy := max(0, (y-nearbyPix)*n); fy < min(tileSize, (y+nearbyPix+1)*n); fy++ {
		for fx := max(0, (x-nearbyPix)*n); fx < min(tileSize, (x+nearbyPix+1)*n); fx++ {
			lo, hi = min(lo, fine[fy*tileSize+fx]), max(hi, fine[fy*tileSize+fx])
		}
	}
	return lo, hi
}

// mean is the detailed ground under a coarse pixel, averaged.
func mean(fine []float32, n, x, y int) float32 {
	sum := float32(0)
	for fy := y * n; fy < (y+1)*n; fy++ {
		for fx := x * n; fx < (x+1)*n; fx++ {
			sum += fine[fy*tileSize+fx]
		}
	}
	return sum / float32(n*n)
}
