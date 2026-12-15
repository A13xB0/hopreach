// Where the buildings tier puts each repeater's antenna. The other tiers
// use propagation.antenna_height_m for everyone, which among buildings puts
// most repeaters below the next roof and their coverage in the street. Here
// a repeater standing in a building starts on its roof, and its observed
// links may raise it further (calibration.Mount).
package main

import (
	"fmt"
	"log"
	"math"
	"runtime"
	"slices"
	"sync"

	"hopreach/internal/buildings"
	"hopreach/internal/calibration"
	"hopreach/internal/meshsource"
	"hopreach/internal/propagation"
)

func (t *buildingsTier) mountConfig() calibration.MountConfig {
	return calibration.MountConfig{
		MinLinks: t.cfg.calibration.MinLinks,
		BaseM:    t.cfg.propagation.AntennaHeightM,
		MastM:    t.cfg.buildings.RoofMastM,
		MaxM:     t.cfg.buildings.MaxMountM,
	}
}

// fitMounts picks every repeater's antenna height against the regional
// terrain, its observed links and the buildings just pulled. A link's far
// end is put at its own start height (on its roof, or in the open at
// antenna_height_m), not its fitted one, so each repeater's answer depends
// on its own evidence only and the fit needs no iterating.
func (t *buildingsTier) fitMounts(grid propagation.Grid, reach [][]meshsource.ReachLink) []calibration.MountResult {
	t.prog.Update("fitting_mounts", 0, len(t.points), "Fitting antenna heights to observed links")
	cg := buildings.Rasterise(t.set.Buildings, propagation.Bounds{South: -90, North: 90, West: -180, East: 180})
	mc := t.mountConfig()
	neighbourM := func(l meshsource.ReachLink) float64 {
		start, _ := calibration.MountStart(cg, mc, *l.Lat, *l.Lon)
		return start
	}

	out := make([]calibration.MountResult, len(t.points))
	jobs := make(chan int)
	var wg sync.WaitGroup
	var mu sync.Mutex
	done := 0
	for w := 0; w < runtime.GOMAXPROCS(0); w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := range jobs {
				pt := t.points[i]
				start, ceiling := calibration.MountStart(cg, mc, pt.Lat, pt.Lon)
				site := calibration.MountSite{Lat: pt.Lat, Lon: pt.Lon, GroundM: grid.At(pt.Lat, pt.Lon), StartM: start, CeilingM: ceiling}
				if i < len(reach) {
					site.Links = reach[i]
				}
				out[i] = calibration.Mount(grid, cg, t.cfg.propagation, mc, site, neighbourM)
				mu.Lock()
				done++
				t.prog.Update("fitting_mounts", done, len(t.points), fmt.Sprintf("Fitting antenna heights (%d/%d)", done, len(t.points)))
				mu.Unlock()
			}
		}()
	}
	for i := range t.points {
		jobs <- i
	}
	close(jobs)
	wg.Wait()
	log.Printf("buildings: %s", mountsNote(out))
	return out
}

// mountsNote says where the antennas went, for the log and the tier's note.
func mountsNote(mounts []calibration.MountResult) string {
	var raised int
	hs := make([]float64, 0, len(mounts))
	for _, m := range mounts {
		hs = append(hs, m.HeightM)
		if m.Fitted {
			raised++
		}
	}
	if len(hs) == 0 {
		return "No repeaters."
	}
	lo, hi := math.Inf(1), math.Inf(-1)
	for _, h := range hs {
		lo, hi = math.Min(lo, h), math.Max(hi, h)
	}
	return fmt.Sprintf("Antennas: %.0f–%.0f m above ground (median %.0f m); a repeater in a building starts on its roof, and %d of %d were raised further by their observed links.",
		lo, hi, median(hs), raised, len(mounts))
}

func median(v []float64) float64 {
	s := slices.Clone(v)
	slices.Sort(s)
	if len(s)%2 == 1 {
		return s[len(s)/2]
	}
	return (s[len(s)/2-1] + s[len(s)/2]) / 2
}

// addMountProps puts each repeater's mount in repeaters.geojson. features
// and mounts are both in selected's order; nil mounts (tier not run) adds
// nothing.
func addMountProps(features []feature, mounts []calibration.MountResult) {
	if len(mounts) != len(features) {
		return
	}
	for i, m := range mounts {
		features[i].Properties["mount_height_m"] = round1(m.HeightM)
		features[i].Properties["mount_fitted"] = m.Fitted
	}
}
