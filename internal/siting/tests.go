package siting

import (
	"math"
	"runtime"
	"sync"

	"hopreach/internal/propagation"
)

// Test is somewhere a person tried to reach the mesh.
type Test struct {
	Lat, Lon float64
	LossDB   float64 // to the trees and buildings around them
	Worked   bool
}

const (
	perTest    = 6    // repeaters worth weighing for each test
	testSoftDB = 14.0 // tests fade away more gradually than links between repeaters
	testBarDB  = 15.0
)

// reach is how well one repeater reaches one test, at each height it might be.
type reach struct {
	rep   int
	spare [8]float32 // by heights
}

// tested is one test and the repeaters most likely to have answered it.
type tested struct {
	worked bool
	by     []reach
}

// addTests works out which repeaters each test could have reached.
func (f *fit) addTests(tests []Test) {
	f.tests = make([]tested, len(tests))
	next := make(chan int, len(tests))
	for i := range tests {
		next <- i
	}
	close(next)
	var wg sync.WaitGroup
	for range runtime.NumCPU() {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := range next {
				f.tests[i] = f.weigh(tests[i])
			}
		}()
	}
	wg.Wait()
	f.near = make([][]testRef, len(f.reps))
	for i, t := range f.tests {
		for k, r := range t.by {
			f.near[r.rep] = append(f.near[r.rep], testRef{i, k})
		}
	}
}

type testRef struct{ test, by int }

func (f *fit) weigh(t Test) tested {
	var ids [perTest]int
	var top [perTest]float64
	n := 0
	for i, r := range f.reps {
		d := propagation.HaversineKm(r.Lat, r.Lon, t.Lat, t.Lon)
		if d > maxKm || d < 0.01 {
			continue
		}
		// Nothing beats a clear path, so skip those that couldn't make the list even with one.
		if n == perTest && propagation.ClearMargin(f.p, d) < top[n-1] {
			continue
		}
		m := propagation.PathMargin(f.grid, f.p, r.Lat, r.Lon, f.grid.At(r.Lat, r.Lon)+usualHeightM, t.Lat, t.Lon, d)
		at := n
		for at > 0 && top[at-1] < m {
			at--
		}
		if at == perTest {
			continue
		}
		if n < perTest {
			n++
		}
		copy(top[at+1:n], top[at:n-1])
		copy(ids[at+1:n], ids[at:n-1])
		top[at], ids[at] = m, i
	}
	out := tested{worked: t.Worked}
	for _, i := range ids[:n] {
		r := reach{rep: i}
		g := propagation.SampleGround(f.grid, f.reps[i].Lat, f.reps[i].Lon, t.Lat, t.Lon)
		for k, h := range heights {
			r.spare[k] = float32(g.Evaluate(f.p, h, f.p.RxHeightM).MarginDB - t.LossDB)
		}
		out.by = append(out.by, r)
	}
	return out
}

// others is the best signal each of i's tests gets from anyone else.
func (f *fit) others(i int) []float64 {
	out := make([]float64, len(f.near[i]))
	for k, at := range f.near[i] {
		best := math.Inf(-1)
		for _, r := range f.tests[at.test].by {
			if r.rep != i {
				s := f.now[r.rep]
				best = max(best, float64(r.spare[heightAt(s.HeightM)])+s.GainDB)
			}
		}
		out[k] = best
	}
	return out
}

func heightAt(m float64) int {
	for k, h := range heights {
		if h >= m {
			return k
		}
	}
	return len(heights) - 1
}

// testSurprise is how unexpected i's tests are at a height and gain.
func (f *fit) testSurprise(i, height int, gainDB float64, others []float64) float64 {
	sum := 0.0
	for k, at := range f.near[i] {
		t := &f.tests[at.test]
		best := max(others[k], float64(t.by[at.by].spare[height])+gainDB)
		chance := strangeOdds + (1-2*strangeOdds)/(1+math.Exp(-(best-f.testBar)/testSoftDB))
		if !t.worked {
			chance = 1 - chance
		}
		sum -= math.Log(chance)
	}
	return sum
}

// setTestBar finds the signal to spare that best splits tests that worked from
// those that didn't.
func (f *fit) setTestBar() {
	if len(f.tests) == 0 {
		return
	}
	best := make([]float64, len(f.tests))
	for i := range f.tests {
		best[i] = f.testSpare(i)
	}
	score := math.Inf(1)
	at := f.testBar
	for bar := -10.0; bar <= 40; bar++ {
		sum := 0.0
		for i, b := range best {
			c := 1 / (1 + math.Exp(-(b-bar)/testSoftDB))
			if !f.tests[i].worked {
				c = 1 - c
			}
			sum -= math.Log(max(c, 1e-6))
		}
		if sum < score {
			score, at = sum, bar
		}
	}
	f.testBar = at
}

func (f *fit) testSpare(i int) float64 {
	best := hopelessDB
	for _, r := range f.tests[i].by {
		s := f.now[r.rep]
		best = max(best, float64(r.spare[heightAt(s.HeightM)])+s.GainDB)
	}
	return best
}
