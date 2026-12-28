package demgrid

import "math"

// The coarser terrain tiles have a few false hills, up to 2,300 m high on flat
// ground. The more detailed level doesn't, so it settles whether a sudden step
// is one of them or a real cliff.
const (
	FineZoom  = 13   // what to check against
	stepM     = 60.0 // from one pixel to the next at zoom 11, about 55 degrees
	falseM    = 30.0 // this far outside every detailed height nearby
	nearbyPix = 2    // coarse pixels each way that count as nearby
)

// Part is one of the detailed tiles that together cover a coarser tile.
type Part struct{ X, Y int }

// Parts is how many detailed tiles cover a coarse one, each way. 0: there is
// nothing more detailed to check against.
func Parts(zoom int) int {
	if zoom >= FineZoom || zoom < FineZoom-5 {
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
	size, limit := tileSize/n, float32(math.Ldexp(stepM, 11-zoom))
	bad := make([]bool, n*n)
	check := func(a, b int) {
		if d := elev[a] - elev[b]; d > limit || d < -limit {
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

// Repair corrects one part of a tile from the detailed tile covering it, and
// returns how many pixels were false.
func Repair(elev []float32, zoom int, p Part, fine []float32) int {
	n := Parts(zoom)
	if n == 0 || p.X < 0 || p.Y < 0 || p.X >= n || p.Y >= n {
		return 0
	}
	size, fixed := tileSize/n, 0
	for y := 0; y < size; y++ {
		for x := 0; x < size; x++ {
			at := &elev[(p.Y*size+y)*tileSize+p.X*size+x]
			lo, hi := heights(fine, n, x, y)
			if *at > hi+falseM || *at < lo-falseM {
				*at = mean(fine, n, x, y)
				fixed++
			}
		}
	}
	return fixed
}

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
