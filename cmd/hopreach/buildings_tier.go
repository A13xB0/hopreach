// The optional "Precision + buildings" tier (buildings.enabled, off by
// default): the Precision tier's resolution and reported positions, with
// every path also paying for the OpenStreetMap buildings around the
// repeaters (see internal/buildings and propagation.BuildingLossDB). It is a
// tier of its own rather than a change to the others, so turning it on never
// alters a map anyone already relies on, and the two can be compared.
package main

import (
	"context"
	"fmt"
	"log"
	"net/http"
	"path/filepath"
	"time"

	"hopreach/internal/buildings"
	"hopreach/internal/compute"
	"hopreach/internal/coverage"
	"hopreach/internal/progress"
	"hopreach/internal/propagation"
)

// buildingsTier is what the tier needs from run().
type buildingsTier struct {
	cfg        appConfig
	engine     *compute.Engine
	prog       *progress.Writer
	client     *http.Client
	bounds     propagation.Bounds
	points     []coverage.Point
	existing   *coverageMeta
	writeTier  func(baseName string, img *imageResult, note string, assign func(cm *coverageMeta)) error
	recordTier func(name string, start time.Time, err error)
	assign     func(cm *coverageMeta)
}

func (t buildingsTier) run(ctx context.Context) error {
	bc := t.cfg.buildings
	if bc.RequiresGPU && !t.engine.Available() {
		log.Printf("coverage: buildings.requires_gpu=true but no GPU (local or remote) is available — skipping the buildings tier")
		return nil
	}
	if !t.cfg.forceAllTiers && tierFreshToday(t.existing, time.Now()) {
		log.Printf("coverage: buildings tier already computed today (%s) — skipping recompute (pass -force-all-tiers to override)", t.existing.GeneratedAt)
		return nil
	}
	start := time.Now()
	set, err := t.loadBuildings(ctx)
	if err != nil {
		// An optional layer whose data source is a shared public server:
		// a failed pull keeps the last good buildings tier (if any) rather
		// than failing a run whose other tiers all succeeded.
		log.Printf("coverage: skipping the buildings tier this run: %v", err)
		t.recordTier("precision_buildings", start, err)
		return nil
	}

	t.prog.Update("loading_precision_terrain", 0, 1, "Fetching high-resolution elevation tiles for repeater sites")
	siteGrid, err := loadLocalGrid(t.points, t.cfg.coveragePrecisionDemZoom, t.cfg.demCacheDir, t.cfg.demTileURLBase, t.client)
	if err != nil {
		t.recordTier("precision_buildings", start, err)
		return err
	}
	sites := make([]propagation.Site, len(t.points))
	for i, pt := range t.points {
		g := siteGrid.At(pt.Lat, pt.Lon)
		sites[i] = propagation.Site{Lat: pt.Lat, Lon: pt.Lon, GroundM: g, TxHeightM: g + t.cfg.propagation.AntennaHeightM}
	}
	siteGrid.Close()

	t.engine.SetBuildings(set.Buildings)
	defer t.engine.SetBuildings(nil)
	t.prog.Update("computing_coverage_precision_buildings", 0, 1, "Computing high-resolution coverage with buildings")
	raster, err := coverage.RasterSupersampledChunked(t.engine, t.bounds, t.cfg.coveragePrecisionDemZoom, t.cfg.demCacheDir, t.cfg.demTileURLBase, t.client, sites, t.cfg.coveragePrecisionWidth, t.cfg.coveragePrecisionSupersample, t.cfg.propagation, t.cfg.coverageMaxAlpha,
		func(done, total int) {
			t.prog.Update("computing_coverage_precision_buildings", done, total, fmt.Sprintf("Computing coverage with buildings: %d%%", done*100/total))
		})
	if err == nil {
		err = t.writeTier("coverage-precision-buildings", &imageResult{raster: raster, bounds: t.bounds}, buildingsNote(set, bc.PatchKm), t.assign)
	}
	if err != nil {
		t.prog.Update("error", 0, 0, err.Error())
	}
	t.recordTier("precision_buildings", start, err)
	return err
}

// loadBuildings pulls (or reads from cache) the buildings around the
// repeaters and publishes the map's copy of them.
func (t buildingsTier) loadBuildings(ctx context.Context) (*buildings.Set, error) {
	bc := t.cfg.buildings
	pts := make([][2]float64, len(t.points))
	for i, p := range t.points {
		pts[i] = [2]float64{p.Lat, p.Lon}
	}
	patches := buildings.Patches(pts, bc.PatchKm)
	t.prog.Update("fetching_buildings", 0, 1, fmt.Sprintf("Fetching OpenStreetMap buildings around %d repeaters (%.0f km²)", len(t.points), buildings.AreaKm2(patches)))
	f := &buildings.Fetcher{
		OverpassURL: bc.OverpassURL,
		CacheDir:    t.cfg.demCacheDir,
		MaxAge:      time.Duration(bc.MaxAgeDays * 24 * float64(time.Hour)),
		Client:      &http.Client{Timeout: 5 * time.Minute},
		Progress: func(done, total int) {
			t.prog.Update("fetching_buildings", done, total, fmt.Sprintf("Fetching OpenStreetMap buildings (%d/%d)", done, total))
		},
	}
	set, err := f.Load(ctx, patches)
	if err != nil {
		return nil, err
	}
	if _, err := buildings.WriteMapTiles(filepath.Join(t.cfg.outputDir, "buildings"), set); err != nil {
		return nil, fmt.Errorf("writing building map tiles: %w", err)
	}
	log.Printf("buildings: %d footprints in %d patches (%.0f km²), fetched %s", len(set.Buildings), len(patches), buildings.AreaKm2(patches), set.FetchedAt.Format(time.RFC3339))
	return set, nil
}

// buildingsNote is the tier's assumptions note: what was priced, where it
// came from, and the ground it does not cover.
func buildingsNote(set *buildings.Set, patchKm float64) string {
	heights := map[string]int{}
	for _, b := range set.Buildings {
		heights[b.HeightSource]++
	}
	return fmt.Sprintf("As Precision, plus %d OpenStreetMap buildings within %.1f km of a repeater (%.0f km², fetched %s). "+
		"Heights: %d tagged, %d from building:levels at 3 m a level, %d assumed 6 m. "+
		"Each path pays for the leading rooftop as a knife edge, 18 log10(N) for the rows behind it, and the walls as a route through, as in MeshBench. "+
		"Buildings outside those patches are not known and cost nothing; the ones a repeater or receiver point stands in are taken as its mount.",
		len(set.Buildings), patchKm, buildings.AreaKm2(set.Patches), set.FetchedAt.Format("2006-01-02"),
		heights["tag"], heights["levels"], heights["default"])
}
