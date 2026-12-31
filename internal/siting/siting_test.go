package siting

import (
	"math"
	"testing"

	"hopreach/internal/propagation"
)

type ground func(lat, lon float64) float64

func (g ground) At(lat, lon float64) float64 { return g(lat, lon) }

var params = propagation.Params{FrequencyMHz: 868, TxPowerDBm: 22, TxAntennaGainDB: 3, RxSensitivityDB: -124, FadeMarginDB: 20, RxHeightM: 2, MaxRangeKm: 100}

// mesh is a square of repeaters about 6 km apart on rolling ground.
func mesh(n int) []Repeater {
	var out []Repeater
	for y := range n {
		for x := range n {
			out = append(out, Repeater{Lat: 56 + float64(y)*0.055, Lon: -4 + float64(x)*0.1, Groups: []string{"#a"}, Busy: true})
		}
	}
	return out
}

func rolling(lat, lon float64) float64 { return 100 + 25*math.Sin(lat*170)*math.Cos(lon*110) }

// hears lists the links there'd be if one repeater had an unusual set-up.
func hears(g ground, reps []Repeater, odd int, heightM, gainDB float64) []Heard {
	f := newFit(g, params, reps)
	f.now[odd].HeightM, f.now[odd].GainDB = heightM, gainDB
	f.pair(nil)
	var out []Heard
	for k := range f.pairs {
		x := &f.pairs[k]
		a, b := f.now[x.a], f.now[x.b]
		if f.spare(x, a.HeightM, b.HeightM)+a.GainDB+b.GainDB > firstBarDB {
			out = append(out, Heard{x.a, x.b, 50})
		}
	}
	return out
}

func TestAPoorAntennaIsNoticed(t *testing.T) {
	t.Parallel()
	reps := mesh(7)
	got := Fit(ground(rolling), params, reps, Evidence{Heard: hears(rolling, reps, 24, 3, -14)}, 300)
	if g := got[24]; !g.Worked || g.GainDB > -4 {
		t.Errorf("the deaf one came out as %+v, want a poor antenna", g)
	}
	if g := got[17]; g.GainDB < -4 {
		t.Errorf("its neighbour got the blame: %+v", g)
	}
}

// Before silences counted, everything unexplained was put down to being higher up.
func TestSilenceStopsARepeaterClimbing(t *testing.T) {
	t.Parallel()
	reps := mesh(7)
	heard := hears(rolling, reps, 24, 3, 0)
	for i, s := range Fit(ground(rolling), params, reps, Evidence{Heard: heard}, 300) {
		if s.HeightM > 8 || s.MovedM > 0 {
			t.Errorf("repeater %d fits as it is, but came out as %+v", i, s)
		}
	}
}

func TestAMoveHasToEarnIt(t *testing.T) {
	t.Parallel()
	// 24 sits in a pit that no mast would clear; what it hears needs the rim 150 m north.
	reps := mesh(7)
	home := reps[24]
	pit := ground(func(lat, lon float64) float64 {
		m := math.Hypot((lat-home.Lat)*110574, (lon-home.Lon)*111320*math.Cos(lat*math.Pi/180))
		if m < 120 {
			return -500
		}
		return 100
	})
	level := func(float64, float64) float64 { return 100 }
	got := Fit(pit, params, reps, Evidence{Heard: hears(level, reps, 24, 12, 8)}, 300)[24]
	if got.MovedM == 0 || got.MovedM > 300 {
		t.Errorf("stayed in the pit: %+v", got)
	}
	if stay := Fit(pit, params, reps, Evidence{Heard: hears(level, reps, 24, 12, 8)}, 0)[24]; stay.MovedM != 0 {
		t.Errorf("moved though told not to: %+v", stay)
	}
}

func TestPeoplesTestsCountToo(t *testing.T) {
	t.Parallel()
	reps := mesh(1)
	var failed, worked []Test
	for k := range 60 {
		a := float64(k) / 60 * 2 * math.Pi
		at := Test{Lat: reps[0].Lat + 0.03*math.Cos(a), Lon: reps[0].Lon + 0.05*math.Sin(a)}
		failed = append(failed, at)
		at.Worked = true
		worked = append(worked, at)
	}
	flat := ground(func(float64, float64) float64 { return 50 })
	f := newFit(flat, params, reps)
	f.addTests(failed)
	bad, _ := f.bestAt(0, f.now[0], nil)
	f = newFit(flat, params, reps)
	f.addTests(worked)
	good, _ := f.bestAt(0, f.now[0], nil)
	if bad.GainDB >= 0 || good.GainDB < 0 {
		t.Errorf("all failed gives %+v, all worked %+v", bad, good)
	}
}

func TestNothingHeardLeavesItAlone(t *testing.T) {
	t.Parallel()
	reps := mesh(2)
	for _, s := range Fit(ground(rolling), params, reps, Evidence{}, 300) {
		if s.Worked || s.HeightM != usualHeightM || s.GainDB != 0 || s.MovedM != 0 {
			t.Errorf("made something up: %+v", s)
		}
	}
}
