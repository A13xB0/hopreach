package main

import (
	"encoding/json"
	"errors"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"strings"

	"hopreach/internal/coverage"
	"hopreach/internal/meshmapper"
	"hopreach/internal/meshsource"
	"hopreach/internal/propagation"
	"hopreach/internal/siting"
)

// busyRelays is how many packets a day a repeater passes on before not hearing
// it means something.
const busyRelays = 20

// workOutSetups finds each repeater's height, antenna and position from what it
// hears, what hears it, and people's tests nearby.
func workOutSetups(grid propagation.Grid, cfg appConfig, around coverage.Ground, nodes []meshsource.Node, scopes map[string][]string, reach map[string][]meshsource.ReachLink) []siting.Setup {
	reps := make([]siting.Repeater, len(nodes))
	at := make(map[string]int, len(nodes))
	for i, n := range nodes {
		groups := scopes[strings.ToLower(n.PublicKey)]
		if n.DefaultScope != "" {
			groups = append([]string{n.DefaultScope}, groups...)
		}
		_, known := reach[n.PublicKey]
		reps[i] = siting.Repeater{Lat: *n.Lat, Lon: *n.Lon, Groups: groups, Busy: known && n.RelayCount24h >= busyRelays}
		at[strings.ToLower(n.PublicKey)] = i
	}
	seen := siting.Evidence{Heard: heardPairs(nodes, at, reach), Tests: groundTests(filepath.Join(cfg.outputDir, meshmapper.FileName), around)}
	setups := siting.Fit(grid, cfg.propagation, reps, seen, cfg.calibrationMaxMoveM)
	worked, moved := 0, 0
	for _, s := range setups {
		if s.Worked {
			worked++
		}
		if s.MovedM > 0 {
			moved++
		}
	}
	log.Printf("siting: worked out %d of %d repeaters from %d links and %d tests, moving %d", worked, len(setups), len(seen.Heard), len(seen.Tests), moved)
	return setups
}

// heardPairs is each link once, though both ends report it.
func heardPairs(nodes []meshsource.Node, at map[string]int, reach map[string][]meshsource.ReachLink) []siting.Heard {
	counts := map[[2]int]int{}
	var order [][2]int
	for i, n := range nodes {
		for _, l := range reach[n.PublicKey] {
			j, ok := at[strings.ToLower(l.PublicKey)]
			if !ok || j == i {
				continue
			}
			k := [2]int{min(i, j), max(i, j)}
			if _, had := counts[k]; !had {
				order = append(order, k)
			}
			counts[k] = max(counts[k], l.WeHear+l.TheyHear, l.Bottleneck)
		}
	}
	out := make([]siting.Heard, len(order))
	for i, k := range order {
		out[i] = siting.Heard{A: k[0], B: k[1], Count: counts[k]}
	}
	return out
}

// groundTests is people's own tests, or none if there aren't any. Those that
// only got through one way say too little.
func groundTests(path string, around coverage.Ground) []siting.Test {
	b, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	var m meshmapper.Measured
	if err == nil {
		err = json.Unmarshal(b, &m)
	}
	if err != nil {
		log.Printf("siting: going without people's tests: %v", err)
		return nil
	}
	loss := around.Loss
	loss.AlwaysDB = 0 // the fit finds this for itself
	var out []siting.Test
	for _, c := range m.Cells {
		if r := c.Result(); r != meshmapper.Partly {
			lat, lon := m.Centre(c)
			out = append(out, siting.Test{Lat: lat, Lon: lon, LossDB: around.Map.At(lat, lon, loss), Worked: r == meshmapper.Worked})
		}
	}
	return out
}

// siteOf is where to draw a repeater from, given the ground there.
func siteOf(s siting.Setup, groundM float64) propagation.Site {
	return propagation.Site{Lat: s.Lat, Lon: s.Lon, GroundM: groundM, TxHeightM: groundM + s.HeightM, GainDB: s.GainDB}
}

// onGround is the sites with their ground read again by groundAt, each keeping
// its height above it.
func onGround(sites []propagation.Site, groundAt func(propagation.Site) float64) []propagation.Site {
	out := make([]propagation.Site, len(sites))
	for i, s := range sites {
		mast := s.TxHeightM - s.GroundM
		s.GroundM = groundAt(s)
		s.TxHeightM = s.GroundM + mast
		out[i] = s
	}
	return out
}

// clutterName is what the page fetches the tree and building map as.
const clutterName = "clutter.bin"

// shareClutter puts the map of trees and buildings where the page can read it,
// so its planning tools agree with the server.
func shareClutter(path, outputDir string) error {
	if path == "" {
		return nil
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	to := filepath.Join(outputDir, clutterName)
	if err := os.WriteFile(to+".tmp", b, 0o644); err != nil {
		return err
	}
	return os.Rename(to+".tmp", to)
}
