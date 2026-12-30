package layers

import (
	"math"
	"math/rand"
	"os"
	"path/filepath"
	"testing"
	"time"

	"hopreach/internal/compute"
	"hopreach/internal/propagation"
)

var testLattice = Lattice{StepLat: 0.001, StepLon: 0.002}

func randomMargins(r *rand.Rand, w Window) []float32 {
	out := make([]float32, w.Cols*w.Rows)
	for i := range out {
		out[i] = float32(r.Float64()*60 - 5)
		if r.Intn(3) == 0 {
			out[i] = float32(math.NaN())
		}
	}
	return out
}

// Laying saved layers over each other must match working the whole map out at
// once: the strongest at each pixel, then shrunk.
func TestComposeMatchesOnePass(t *testing.T) {
	r := rand.New(rand.NewSource(1))
	s := Store{Dir: t.TempDir()}
	for _, factor := range []int{1, 2, 3} {
		frame := Window{Col: -300, Row: -600, Cols: 210, Rows: 480}
		whole := make([]float32, frame.Cols*frame.Rows)
		for i := range whole {
			whole[i] = float32(math.NaN())
		}
		// Inside the frame, hanging over each edge, and right outside it
		windows := []Window{{-280, -590, 90, 300}, {-350, -650, 120, 200}, {-150, -250, 200, 300}, {-250, -470, 40, 7}, {500, 500, 20, 20}}
		var keys []Key
		for i, w := range windows {
			k, m := Key{Lattice: testLattice, Lat: float64(i)}, randomMargins(r, w)
			if err := s.Save(k, w, m); err != nil {
				t.Fatal(err)
			}
			keys = append(keys, k)
			for j, v := range m {
				c, row := w.Col+j%w.Cols-frame.Col, w.Row+j/w.Cols-frame.Row
				if v != v || c < 0 || row < 0 || c >= frame.Cols || row >= frame.Rows {
					continue
				}
				if at := &whole[row*frame.Cols+c]; !(*at >= v) {
					*at = v
				}
			}
		}
		want, _, _ := compute.DownsampleMargins(whole, frame.Cols, frame.Rows, factor)
		got, err := s.Compose(keys, frame, factor)
		if err != nil {
			t.Fatal(err)
		}
		if len(got) != len(want) {
			t.Fatalf("shrunk by %d: %d pixels, want %d", factor, len(got), len(want))
		}
		for i := range want {
			if (got[i] != got[i]) != (want[i] != want[i]) || math.Abs(float64(got[i]-want[i])) > 0.0051 {
				t.Fatalf("shrunk by %d: pixel %d is %v, want %v", factor, i, got[i], want[i])
			}
		}
	}
}

func TestComposeReportsADamagedLayer(t *testing.T) {
	s, k, w := Store{Dir: t.TempDir()}, Key{}, Window{0, 0, 50, 300}
	if err := s.Save(k, w, randomMargins(rand.New(rand.NewSource(1)), w)); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(s.Dir, k.name())
	data, _ := os.ReadFile(path)
	if err := os.WriteFile(path, data[:len(data)/2], 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Compose([]Key{k}, w, 1); err == nil {
		t.Error("half a layer must be an error, not a hole in the map")
	}
}

func TestAroundHoldsEverythingInRange(t *testing.T) {
	for _, lat := range []float64{0, 56, -45, 71} {
		b := testLattice.Bounds(testLattice.Around(lat, -4, 78))
		for deg := 0.0; deg < 360; deg += 0.5 {
			at, r := deg*math.Pi/180, 78/6371.0088
			la := math.Asin(math.Sin(lat*math.Pi/180)*math.Cos(r) + math.Cos(lat*math.Pi/180)*math.Sin(r)*math.Cos(at))
			lo := -4*math.Pi/180 + math.Atan2(math.Sin(at)*math.Sin(r)*math.Cos(lat*math.Pi/180), math.Cos(r)-math.Sin(lat*math.Pi/180)*math.Sin(la))
			la, lo = la*180/math.Pi, lo*180/math.Pi
			if la > b.North || la < b.South || lo < b.West || lo > b.East {
				t.Fatalf("at %v, %v degrees round: %v, %v is outside %+v", lat, deg, la, lo, b)
			}
		}
	}
}

func TestLatticeIsKeptUntilTheMapChangesALot(t *testing.T) {
	dir := t.TempDir()
	b := propagation.Bounds{South: 54, North: 61, West: -8, East: 0}
	first, err := KeepLattice(dir, b, 8000)
	if err != nil {
		t.Fatal(err)
	}
	b.East = 0.8
	if grown, err := KeepLattice(dir, b, 8000); err != nil || grown != first {
		t.Errorf("a map 10%% wider got new pixels %+v (%v), want %+v", grown, err, first)
	}
	b.East = 4
	if bigger, err := KeepLattice(dir, b, 8000); err != nil || bigger == first {
		t.Errorf("a map 50%% wider kept its old pixels (%v)", err)
	}
}

func TestKeyChangesWithEverythingThatMatters(t *testing.T) {
	base := Key{Lattice: testLattice, Zoom: 13, Range: 78, Lat: 56, Lon: -4, HeightM: 100}
	names := map[string]bool{base.name(): true}
	for _, change := range []func(*Key){
		func(k *Key) { k.Lattice.StepLat *= 2 }, func(k *Key) { k.Zoom = 12 }, func(k *Key) { k.Range = 50 },
		func(k *Key) { k.Params.FadeMarginDB = 10 }, func(k *Key) { k.Lat += 1e-6 }, func(k *Key) { k.Lon += 1e-6 }, func(k *Key) { k.HeightM++ },
	} {
		k := base
		change(&k)
		names[k.name()] = true
	}
	if len(names) != 8 {
		t.Errorf("%d different names, want 8", len(names))
	}
}

func TestPruneKeepsWhatIsStillUsed(t *testing.T) {
	s, w := Store{Dir: t.TempDir()}, Window{0, 0, 4, 4}
	used, unused := Key{Lat: 1}, Key{Lat: 2}
	for _, k := range []Key{used, unused} {
		if err := s.Save(k, w, make([]float32, 16)); err != nil {
			t.Fatal(err)
		}
		old := time.Now().Add(-2 * keepUnused)
		if err := os.Chtimes(filepath.Join(s.Dir, k.name()), old, old); err != nil {
			t.Fatal(err)
		}
	}
	if !s.Has(used) {
		t.Fatal("a saved layer is missing")
	}
	if err := s.Prune(); err != nil {
		t.Fatal(err)
	}
	if !s.Has(used) || s.Has(unused) {
		t.Errorf("used kept: %v, unused kept: %v; want true, false", s.Has(used), s.Has(unused))
	}
}
