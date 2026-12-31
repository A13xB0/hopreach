// Package siting works out how each repeater is really set up from which others
// it does and doesn't hear: its height, how well its antenna does and, only if
// those can't explain it, where it is.
package siting

import (
	"math"
	"sync"

	"hopreach/internal/propagation"
)

// Repeater is one as it reports itself.
type Repeater struct {
	Lat, Lon float64
	// Groups are the scopes it passes on. Two repeaters with none in common
	// not hearing each other says nothing about the radio path.
	Groups []string
	Busy   bool // passes on enough traffic for silence to mean something
}

// Heard is a pair of repeaters with evidence of a link, and how much of it.
type Heard struct{ A, B, Count int }

// Evidence is what the repeaters' setups have to explain. Neighbours show how
// they do between themselves, and tests how they do for people on the ground.
type Evidence struct {
	Heard []Heard
	Tests []Test
}

// Setup is what was worked out about one repeater.
type Setup struct {
	Lat, Lon float64
	HeightM  float64
	GainDB   float64 // against the usual antenna; negative is worse
	MovedM   float64
	Links    int     // heard
	Tests    int     // it could have answered
	Worked   bool    // out from evidence, rather than assumed
	Before   float64 // how badly the reported setup explains what's heard
	After    float64
}

const (
	maxKm       = 100.0
	strangeOdds = 0.03 // links and silences that no setup would explain
	silenceSays = 0.35 // a silence is weaker evidence than a link
	sureCount   = 20   // times heard that settle a link is real

	// What's usual, before looking at the evidence. Heights vary by a factor.
	usualHeightM = 3.0
	heightSpread = 1.5 // of its natural log
	gainSpreadDB = 7.0
	moveSpreadM  = 120.0

	moveMustGain = 4.0 // how much better a move must explain things than height does
	ringM        = 75.0
	minLinks     = 3
	minTests     = 10
	rounds       = 4

	softDB        = 6.0 // how gradually links stop working as the signal falls
	firstBarDB    = -15.0
	hopelessDB    = -90.0
	silentBelowDB = -40.0 // under this a silence is no surprise, so isn't weighed
)

var (
	heights = []float64{1, 2, 3, 5, 8, 12, 18, 26}
	gains   = []float64{-14, -12, -10, -8, -6, -4, -2, 0, 2, 4, 6, 8, 10}
)

// pair is two repeaters close enough to weigh.
type pair struct {
	a, b   int
	ground propagation.Ground
	weight float64
	heard  bool
}

type fit struct {
	grid     propagation.Grid
	p        propagation.Params
	reps     []Repeater
	pairs    []pair
	of       [][]int // the pairs each repeater is in
	now      []Setup
	barDB    float64 // signal to spare at which a link is as likely heard as not
	tests    []tested
	near     [][]testRef // the tests each repeater might have reached
	testBar  float64
	maxMoveM float64
}

// Fit works out every repeater's setup together, as each one's evidence is
// about the others too.
func Fit(grid propagation.Grid, p propagation.Params, reps []Repeater, seen Evidence, maxMoveM float64) []Setup {
	f := newFit(grid, p, reps)
	f.maxMoveM = maxMoveM
	f.addTests(seen.Tests)
	return f.run(seen.Heard)
}

func newFit(grid propagation.Grid, p propagation.Params, reps []Repeater) *fit {
	f := &fit{grid: grid, p: p, reps: reps, barDB: firstBarDB, testBar: testBarDB, near: make([][]testRef, len(reps)), of: make([][]int, len(reps)), now: make([]Setup, len(reps))}
	for i, r := range reps {
		f.now[i] = Setup{Lat: r.Lat, Lon: r.Lon, HeightM: usualHeightM}
	}
	return f
}

func (f *fit) run(heard []Heard) []Setup {
	f.pair(heard)
	f.setBar()
	f.setTestBar()
	for i := range f.reps {
		f.now[i].Tests = len(f.near[i])
		f.now[i].Before = f.misfit(i, f.now[i], nil)
	}
	for round := range rounds {
		for i := range f.reps {
			if f.now[i].Links >= minLinks || len(f.near[i]) >= minTests {
				f.improve(i, round == rounds-1)
			}
		}
		f.setBar()
		f.setTestBar()
	}
	for i := range f.reps {
		f.now[i].After = f.misfit(i, f.now[i], nil)
	}
	return f.now
}

// pair lists the pairs worth weighing, with the ground between them.
func (f *fit) pair(heard []Heard) {
	counts := map[[2]int]int{}
	for _, h := range heard {
		if h.A != h.B && h.Count > 0 {
			counts[[2]int{min(h.A, h.B), max(h.A, h.B)}] += h.Count
		}
	}
	for a := range f.reps {
		for b := a + 1; b < len(f.reps); b++ {
			n := counts[[2]int{a, b}]
			d := propagation.HaversineKm(f.reps[a].Lat, f.reps[a].Lon, f.reps[b].Lat, f.reps[b].Lon)
			if d > maxKm || d < 0.05 || (n == 0 && !silenceCounts(f.reps[a], f.reps[b])) {
				continue
			}
			x := pair{a: a, b: b, heard: n > 0, weight: silenceSays}
			if n > 0 {
				x.weight = min(1, math.Log1p(float64(n))/math.Log1p(sureCount))
				f.now[a].Links++
				f.now[b].Links++
			}
			x.ground = propagation.SampleGround(f.grid, f.reps[a].Lat, f.reps[a].Lon, f.reps[b].Lat, f.reps[b].Lon)
			if !x.heard && f.spare(&x, heights[len(heights)-1], heights[len(heights)-1]) < silentBelowDB {
				continue
			}
			f.of[a], f.of[b] = append(f.of[a], len(f.pairs)), append(f.of[b], len(f.pairs))
			f.pairs = append(f.pairs, x)
		}
	}
}

func silenceCounts(a, b Repeater) bool {
	if !a.Busy || !b.Busy {
		return false
	}
	for _, x := range a.Groups {
		for _, y := range b.Groups {
			if x == y {
				return true
			}
		}
	}
	return false
}

// spare is the signal to spare over a pair's ground, before antenna gains.
func (f *fit) spare(x *pair, aM, bM float64) float64 {
	return x.ground.Evaluate(f.p, aM, bM).MarginDB
}

// surprise is how unexpected a pair's result is with this much signal to spare.
func (f *fit) surprise(x *pair, spareDB float64) float64 {
	chance := strangeOdds + (1-2*strangeOdds)/(1+math.Exp(-(spareDB-f.barDB)/softDB))
	if !x.heard {
		chance = 1 - chance
	}
	return -x.weight * math.Log(chance)
}

// unlikely is how unusual a setup is, before looking at the evidence.
func unlikely(heightM, gainDB, movedM float64) float64 {
	h := math.Log(heightM/usualHeightM) / heightSpread
	g, m := gainDB/gainSpreadDB, movedM/moveSpreadM
	return (h*h + g*g + m*m) / 2
}

// misfit is how badly a setup explains what repeater i hears, given the others
// as they stand. grounds replaces its pairs' ground when it has been moved.
func (f *fit) misfit(i int, s Setup, grounds []propagation.Ground) float64 {
	sum := unlikely(s.HeightM, s.GainDB, s.MovedM)
	for k, v := range f.spares(i, s.HeightM, grounds) {
		sum += f.surprise(&f.pairs[f.of[i][k]], v+s.GainDB)
	}
	return sum + f.testSurprise(i, heightAt(s.HeightM), s.GainDB, f.others(i))
}

// spares is the signal to spare on each of i's pairs at a height, before its
// own gain.
func (f *fit) spares(i int, heightM float64, grounds []propagation.Ground) []float64 {
	out := make([]float64, len(f.of[i]))
	for k, at := range f.of[i] {
		x := f.pairs[at]
		if grounds != nil {
			x.ground = grounds[k]
		}
		if x.a == i {
			out[k] = f.spare(&x, heightM, f.now[x.b].HeightM) + f.now[x.b].GainDB
		} else {
			out[k] = f.spare(&x, f.now[x.a].HeightM, heightM) + f.now[x.a].GainDB
		}
	}
	return out
}

// improve finds i's best height and gain where it says it is, and moves it only
// if somewhere nearby explains things much better than that.
func (f *fit) improve(i int, mayMove bool) {
	best, score := f.bestAt(i, f.now[i], nil)
	if mayMove {
		r := f.reps[i]
		best.Lat, best.Lon, best.MovedM = r.Lat, r.Lon, 0
		bar := score - moveMustGain
		for _, c := range nearby(r.Lat, r.Lon, f.maxMoveM) {
			g := f.groundsFrom(i, c.Lat, c.Lon)
			if s, v := f.bestAt(i, c, g); v < bar {
				best, bar = s, v
			}
		}
		if best.MovedM > 0 {
			for k, g := range f.groundsFrom(i, best.Lat, best.Lon) {
				f.pairs[f.of[i][k]].ground = g
			}
		}
	}
	best.Links, best.Before, best.Worked = f.now[i].Links, f.now[i].Before, true
	f.now[i] = best
}

// bestAt is the height and gain that explain the evidence best at one spot.
func (f *fit) bestAt(i int, s Setup, grounds []propagation.Ground) (Setup, float64) {
	others := f.others(i)
	var gain, sum [8]float64 // by heights
	var wg sync.WaitGroup
	for at := range heights {
		wg.Add(1)
		go func() {
			defer wg.Done()
			gain[at], sum[at] = f.bestGain(i, at, s.MovedM, grounds, others)
		}()
	}
	wg.Wait()
	best := 0
	for at := range heights {
		if sum[at] < sum[best] {
			best = at
		}
	}
	s.HeightM, s.GainDB = heights[best], gain[best]
	return s, sum[best]
}

func (f *fit) bestGain(i, height int, movedM float64, grounds []propagation.Ground, others []float64) (gain, score float64) {
	score = math.Inf(1)
	spares := f.spares(i, heights[height], grounds)
	for _, g := range gains {
		sum := unlikely(heights[height], g, movedM) + f.testSurprise(i, height, g, others)
		for k, v := range spares {
			sum += f.surprise(&f.pairs[f.of[i][k]], v+g)
		}
		if sum < score {
			gain, score = g, sum
		}
	}
	return gain, score
}

// groundsFrom is the ground on each of i's pairs if it were somewhere else.
func (f *fit) groundsFrom(i int, lat, lon float64) []propagation.Ground {
	out := make([]propagation.Ground, len(f.of[i]))
	for k, at := range f.of[i] {
		x := f.pairs[at]
		if x.a == i {
			out[k] = propagation.SampleGround(f.grid, lat, lon, f.now[x.b].Lat, f.now[x.b].Lon)
		} else {
			out[k] = propagation.SampleGround(f.grid, f.now[x.a].Lat, f.now[x.a].Lon, lat, lon)
		}
	}
	return out
}

// nearby is the places to try a repeater, in rings around where it says it is.
func nearby(lat, lon, maxM float64) []Setup {
	var out []Setup
	for ring := 1; float64(ring)*ringM <= maxM; ring++ {
		m := float64(ring) * ringM
		for k := range 8 {
			a := (float64(k) + float64(ring%2)/2) * math.Pi / 4
			out = append(out, Setup{
				Lat: lat + m*math.Cos(a)/110574, Lon: lon + m*math.Sin(a)/(111320*math.Cos(lat*math.Pi/180)), MovedM: m,
			})
		}
	}
	return out
}

// setBar finds the signal to spare that best splits links from silences.
func (f *fit) setBar() {
	spares := make([]float64, len(f.pairs))
	for k := range f.pairs {
		x := &f.pairs[k]
		a, b := f.now[x.a], f.now[x.b]
		spares[k] = max(hopelessDB, f.spare(x, a.HeightM, b.HeightM)+a.GainDB+b.GainDB)
	}
	best, score := f.barDB, math.Inf(1)
	for bar := -45.0; bar <= 30; bar++ {
		f.barDB = bar
		sum := 0.0
		for k := range f.pairs {
			sum += f.surprise(&f.pairs[k], spares[k])
		}
		if sum < score {
			best, score = bar, sum
		}
	}
	f.barDB = best
}
