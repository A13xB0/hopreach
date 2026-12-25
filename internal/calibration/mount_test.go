package calibration

import (
	"testing"

	"hopreach/internal/meshsource"
	"hopreach/internal/propagation"
)

type flatGrid struct{}

func (flatGrid) At(lat, lon float64) float64 { return 10 }

var mountParams = propagation.Params{
	FrequencyMHz: 868, TxPowerDBm: 22, TxAntennaGainDB: 3, RxSensitivityDB: -124,
	FadeMarginDB: 20, AntennaHeightM: 1, RxHeightM: 2, MaxRangeKm: 50, MarginGreenDB: 15,
}

var mountCfg = MountConfig{MinLinks: 1, BaseM: 1, MastM: 4, MaxM: 25}

// town is a repeater on a 9 m roof, a 12 m block 100 m east of it, and a
// neighbour 6 km east, past the block.
func town(t *testing.T) (*propagation.ClutterGrid, MountSite, meshsource.ReachLink) {
	t.Helper()
	const lat, lon = 55.95, -3.19
	nLat, nLon := lat, lon+0.096
	cg := propagation.NewClutterGrid(propagation.Bounds{South: lat - 0.01, North: lat + 0.01, West: lon - 0.01, East: nLon + 0.01})
	x, y := cg.CellXY(lat, lon)
	for dy := -2; dy <= 2; dy++ {
		for dx := -2; dx <= 2; dx++ {
			cg.SetCell(int(x)+dx, int(y)+dy, propagation.PackCell(9, propagation.MaterialBrick, 1))
		}
		for dx := 19; dx <= 24; dx++ { // ~100-130 m east, 40 m across
			for dyy := -4; dyy <= 4; dyy++ {
				cg.SetCell(int(x)+dx, int(y)+dy*4+dyy, propagation.PackCell(12, propagation.MaterialConcrete, 2))
			}
		}
	}
	start, ceil := MountStart(cg, mountCfg, lat, lon)
	s := MountSite{Lat: lat, Lon: lon, GroundM: 10, StartM: start, CeilingM: ceil}
	return cg, s, meshsource.ReachLink{Lat: &nLat, Lon: &nLon, Bottleneck: 20}
}

func TestMountStartsOnTheRoof(t *testing.T) {
	cg, s, _ := town(t)
	if s.StartM != 9 {
		t.Errorf("start = %v, want the 9 m roof", s.StartM)
	}
	if s.CeilingM != 13 {
		t.Errorf("ceiling = %v, want its own roof + 4 m mast (the block is not beside it)", s.CeilingM)
	}
	if start, ceil := MountStart(cg, mountCfg, 55.90, -3.19); start != 1 || ceil != 5 {
		t.Errorf("open ground: start %v ceiling %v, want 1 and 5", start, ceil)
	}
}

func TestMountRisesOnlyAsFarAsTheLinkNeeds(t *testing.T) {
	cg, s, link := town(t)
	at := func(meshsource.ReachLink) float64 { return 2 }
	s.Links = []meshsource.ReachLink{link}
	got := Mount(flatGrid{}, cg, mountParams, mountCfg, s, at)
	if !got.Fitted || got.HeightM <= 12 || got.HeightM > s.CeilingM {
		t.Fatalf("got %+v, want fitted above the 12 m block, within the ceiling", got)
	}
	if got.ScoreAfter >= got.ScoreBefore {
		t.Errorf("score did not improve: %+v", got)
	}
}

func TestMountWithoutEvidenceStaysAtTheStart(t *testing.T) {
	cg, s, link := town(t)
	at := func(meshsource.ReachLink) float64 { return 2 }
	if got := Mount(flatGrid{}, cg, mountParams, mountCfg, s, at); got.HeightM != s.StartM || got.Fitted {
		t.Errorf("no links: got %+v, want the start height", got)
	}
	s.Links = []meshsource.ReachLink{link}
	cfg := mountCfg
	cfg.MinLinks = 2
	if got := Mount(flatGrid{}, cg, mountParams, cfg, s, at); got.HeightM != s.StartM || got.Fitted {
		t.Errorf("below min_links: got %+v, want the start height", got)
	}
}
