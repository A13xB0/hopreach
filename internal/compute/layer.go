package compute

import (
	"fmt"
	"log"
	"net/http"

	"hopreach/internal/demgrid"
	"hopreach/internal/gpucompute"
	"hopreach/internal/gpujob"
	"hopreach/internal/propagation"
)

// LayerJob is the coverage of one repeater on its own. Bounds must hold
// everywhere in range of it, as only the terrain inside is loaded.
type LayerJob struct {
	Site        propagation.Site
	Bounds      propagation.Bounds
	Cols, Rows  int
	RangeKm     float64
	Propagation propagation.Params
	Zoom        int
	CacheDir    string
	TileURLBase string
	Client      *http.Client
}

// Layer draws one repeater's margins on the local GPU, the remote GPU or the
// CPU (unless SetGPUOnly rules it out), whichever is there first. missingTiles is how many terrain tiles
// couldn't be fetched and were taken as sea level.
func (e *Engine) Layer(j LayerJob) (margins []float32, missingTiles int, err error) {
	if e.localBE != nil {
		e.reportBackend("gpu")
		margins, missingTiles, err = e.layerOnGPU(j)
		if err == nil {
			return margins, missingTiles, nil
		}
		if e.forced {
			return nil, 0, fmt.Errorf("GPU dispatch failed (gpu.mode=gpu, not falling back): %w", err)
		}
		log.Printf("coverage: GPU dispatch failed, not using it again this run: %v", err)
		e.localBE, e.terrain = nil, nil
	}
	if e.remoteConfigured() {
		e.reportBackend("remote_gpu")
		margins, missingTiles, err = e.marginsRemoteRetrying(gpujob.Job{
			Sites: []propagation.Site{j.Site}, Bounds: j.Bounds, DemBounds: j.Bounds, DemZoom: j.Zoom,
			ImageWidth: j.Cols, ImageHeight: j.Rows, RangeKm: j.RangeKm, Propagation: j.Propagation,
		}, nil)
		if err == nil {
			return margins, missingTiles, nil
		}
		e.remoteLogOnce.Do(func() {
			log.Printf("coverage: remote GPU worker dispatch failed: %v", err)
		})
	}
	if e.gpuOnly {
		return nil, 0, ErrNoGPU
	}
	e.reportBackend("cpu")
	grid, err := demgrid.Load(demgrid.Bounds(j.Bounds), j.Zoom, j.CacheDir, j.TileURLBase, j.Client, nil)
	if err != nil {
		return nil, 0, fmt.Errorf("local terrain: %w", err)
	}
	defer grid.Close()
	return propagation.ComputeMarginsCPU(grid, []propagation.Site{j.Site}, j.Bounds, j.Cols, j.Rows, j.RangeKm, j.Propagation, nil), grid.MissingTiles, nil
}

func (e *Engine) layerOnGPU(j LayerJob) ([]float32, int, error) {
	area, err := demgrid.RangeFor(demgrid.Bounds(j.Bounds), j.Zoom)
	if err != nil {
		return nil, 0, err
	}
	if e.terrain == nil {
		e.terrain = gpucompute.NewTerrain(e.localBE)
	}
	_, missing, err := e.terrain.Hold(area, func(tx, ty int) ([]float32, error) {
		return demgrid.LoadTile(tx, ty, j.Zoom, j.CacheDir, j.TileURLBase, j.Client)
	})
	if err != nil {
		return nil, 0, err
	}
	margins, err := e.terrain.ComputeMargins(area, []propagation.Site{j.Site}, j.Bounds, j.Cols, j.Rows, j.RangeKm, j.Propagation, nil)
	return margins, missing, err
}
