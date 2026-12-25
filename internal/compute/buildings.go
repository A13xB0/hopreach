// Buildings on every backend. A pass with buildings set prices the same
// selection (buildings.Select) whether it runs on the local GPU, a remote
// worker or the CPU; a remote worker that cannot price them is not used for
// it, rather than quietly returning a terrain-only answer.
package compute

import (
	"encoding/json"
	"fmt"
	"net/http"
	"slices"

	"hopreach/internal/buildings"
	"hopreach/internal/gpujob"
	"hopreach/internal/propagation"
)

// SetBuildings makes every pass from now on price blds (nil: none, the
// default). Not safe to call while a pass is running.
func (e *Engine) SetBuildings(blds []buildings.Building) {
	e.buildings = blds
}

// buildingsFor is what one pass over bounds prices: the selected buildings
// (for a remote job) and their raster (for the local walk). Both nil when
// no buildings are set or none matter here.
func (e *Engine) buildingsFor(bounds propagation.Bounds, sites []propagation.Site, rangeKm float64) ([]buildings.Building, *propagation.ClutterGrid) {
	if e.buildings == nil {
		return nil, nil
	}
	sel := buildings.Select(e.buildings, bounds, sites, rangeKm)
	return sel, buildings.Rasterise(sel, padBounds(bounds, rangeKm))
}

// remoteSupportsBuildings asks the broker whether the connected worker
// advertised gpujob.FeatureBuildings in its Hello.
func (e *Engine) remoteSupportsBuildings() error {
	resp, err := http.Get(fmt.Sprintf("http://%s/gpu/status", e.brokerAddr))
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	var status struct {
		Features []string `json:"features"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&status); err != nil {
		return err
	}
	if !slices.Contains(status.Features, gpujob.FeatureBuildings) {
		return fmt.Errorf("the connected GPU worker predates building support; update hopreach-gpuworker")
	}
	return nil
}
