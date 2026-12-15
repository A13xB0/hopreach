// What the buildings along a path cost it, ported from MeshBench's
// internal/rf/environ (pathloss.go, material.go) so the two tools price a
// roof the same way: the leading rooftop as an ITU-R P.526 knife edge, the
// rows behind it as Walfisch-Bertoni's settled field (18 log10 N), and the
// walls as a second route through rather than over, combined in power.
//
// Two things differ from MeshBench, both because HopReach's input is a
// raster rather than footprints:
//
//   - Crossings are found by walking the ClutterGrid one cell at a time, so
//     a building is a run of cells sharing a label. Entry and exit are cell
//     edges, which puts a building's depth within one cell (~5 m) of true.
//   - A building top gets the same k=4/3 earth bulge HopReach adds to
//     terrain. MeshBench prices against a straight ray; here a roof and a
//     hill of equal height must cost the same, as they do in the terrain
//     walk next to this one.
//
// Both ends are taken to be outdoors: the building a repeater or a receiver
// point stands in is its mount, not an obstruction, so a run that touches
// either end of the path is not charged.
package propagation

import "math"

const (
	// apertureM is how far from each end of a path a rooftop is priced.
	// A rooftop's few metres mid-way across tens of kilometres prices at a
	// decibel or two; beside an antenna it prices at ten or twenty.
	apertureM = 3000
	// TallBuildingM is where that stops holding: a structure this tall is
	// charged wherever it stands on the path.
	TallBuildingM = 20
	// multiScreenDB is the Walfisch-Bertoni rows-behind term, per decade.
	multiScreenDB = 18
	// insideDBPerM is 3GPP TR 38.901's per-metre indoor loss.
	insideDBPerM = 0.5
	// coarseCells is the middle-of-path step while looking for tall blocks.
	coarseCells = 32
)

// grazingDB is the knife-edge loss at v = 0, where a screen starts to count
// fully toward the multi-screen term.
var grazingDB = KnifeEdgeDiffractionDB(0)

// Material codes, the MeshBench taxonomy. The cell stores the code; the
// decibels are decided here, per frequency.
const (
	MaterialUnknown = iota
	MaterialBrick
	MaterialConcrete
	MaterialStone
	MaterialTimber
	MaterialMetal
	MaterialGlass
	MaterialLightweight
	MaterialMixed
)

// wallLossBaseDB is one exterior wall's sub-GHz loss per material, after
// ITU-R P.2040 as MeshBench uses it. Indexed by material code.
var wallLossBaseDB = [...]float64{6, 6, 10, 9, 3, 20, 2, 2, 6}

// WallLossDB is what one exterior wall costs at freqMHz.
func WallLossDB(material int, freqMHz float64) float64 {
	base := 6.0
	if material >= 0 && material < len(wallLossBaseDB) {
		base = wallLossBaseDB[material]
	}
	if freqMHz > 1500 {
		base *= 1.5
	}
	return base
}

// buildingPrice accumulates crossings into decibels, MeshBench's
// priceObstructions one crossing at a time.
type buildingPrice struct {
	principal, screens, walls float64
}

// crossing is one building the path passes through, in path terms.
type crossing struct {
	enter, exit float64 // fractions along the path
	heightM     float64 // tallest cell of the run, above its ground
	material    int
}

// pathEnds is what pricing needs to know about the path itself.
type pathEnds struct {
	txLat, txLon, txASL float64
	rxLat, rxLon, rxASL float64
	distM, freqMHz      float64
}

func (bp *buildingPrice) add(grid Grid, e pathEnds, c crossing) {
	mid := (c.enter + c.exit) / 2
	d1 := e.distM * mid
	d2 := e.distM - d1
	if d1 <= 0 || d2 <= 0 {
		return
	}
	if d1 > apertureM && d2 > apertureM && c.heightM < TallBuildingM {
		return
	}
	ground := grid.At(e.txLat+(e.rxLat-e.txLat)*mid, e.txLon+(e.rxLon-e.txLon)*mid)
	bulge := d1 * d2 / (2 * refractionK * earthRadiusM)
	ray := e.txASL + (e.rxASL-e.txASL)*mid
	h := ground + c.heightM + bulge - ray
	wavelength := speedOfLight / (e.freqMHz * 1e6)
	edge := KnifeEdgeDiffractionDB(h * math.Sqrt((2/wavelength)*(1/d1+1/d2)))
	if edge <= 0 {
		return
	}
	bp.principal = math.Max(bp.principal, edge)
	bp.screens += math.Min(1, edge/grazingDB)
	if h > 0 {
		// Through rather than over: in and out of both walls, plus the
		// interior between them.
		bp.walls += 2*WallLossDB(c.material, e.freqMHz) + insideDBPerM*(c.exit-c.enter)*e.distM
	}
}

func (bp *buildingPrice) total() float64 {
	if bp.principal <= 0 {
		return 0
	}
	overRoof := bp.principal + multiScreenDB*math.Max(0, math.Log10(bp.screens))
	if bp.walls <= 0 {
		return overRoof
	}
	return -10 * math.Log10(math.Pow(10, -overRoof/10)+math.Pow(10, -bp.walls/10))
}

// runTracker turns consecutive cell samples into crossings.
type runTracker struct {
	open        bool
	label       int
	first, last float64 // fractions of the first and last sample
	heightM     float64
	material    int
	touchesEnd  bool
	minHeightM  float64 // cells below this are treated as empty
	halfStep    float64 // half a sample, as a fraction of the path
	grid        Grid
	ends        pathEnds
	price       *buildingPrice
}

func (rt *runTracker) sample(frac float64, c uint16, atEnd bool) {
	h := cellHeight(c)
	if h == 0 || h < rt.minHeightM {
		rt.flush()
		return
	}
	if rt.open && cellLabel(c) != rt.label {
		rt.flush()
	}
	if !rt.open {
		rt.open, rt.label, rt.first, rt.heightM, rt.touchesEnd = true, cellLabel(c), frac, 0, false
	}
	rt.last = frac
	if h > rt.heightM {
		rt.heightM, rt.material = h, cellMaterial(c)
	}
	rt.touchesEnd = rt.touchesEnd || atEnd
}

func (rt *runTracker) flush() {
	if !rt.open {
		return
	}
	rt.open = false
	if rt.touchesEnd {
		return
	}
	rt.price.add(rt.grid, rt.ends, crossing{
		enter: rt.first - rt.halfStep, exit: rt.last + rt.halfStep,
		heightM: rt.heightM, material: rt.material,
	})
}

// clutterStepM is one cell's width on the ground at lat.
func clutterStepM(lat float64) float64 {
	return 2 * math.Pi * 6378137 * math.Cos(lat*math.Pi/180) / math.Exp2(ClutterZoom)
}

// BuildingLossDB is what the buildings in cg cost the path from tx to rx.
// txASL/rxASL are the antenna heights above sea level and distM the path
// length. A nil cg costs nothing.
func BuildingLossDB(cg *ClutterGrid, grid Grid, freqMHz, txLat, txLon, txASL, rxLat, rxLon, rxASL, distM float64) float64 {
	if cg == nil || distM <= 0 {
		return 0
	}
	ends := pathEnds{txLat, txLon, txASL, rxLat, rxLon, rxASL, distM, freqMHz}
	tx, ty := cg.CellXY(txLat, txLon)
	rx, ry := cg.CellXY(rxLat, rxLon)
	at := func(f float64) uint16 { return cg.cell(tx+(rx-tx)*f, ty+(ry-ty)*f) }
	stepM := clutterStepM((txLat + rxLat) / 2)

	var price buildingPrice
	a := math.Min(apertureM/distM, 0.5)
	n := int(a*distM/stepM) + 1
	rt := runTracker{grid: grid, ends: ends, price: &price, halfStep: 0.5 * a / float64(n)}
	for k := 0; k < 2*n; k++ {
		if k == n && a < 0.5 {
			rt.flush() // the two ends' walks are not contiguous
		}
		f := (float64(k) + 0.5) / float64(n) * a
		if k >= n {
			f = 1 - a + (float64(k-n)+0.5)/float64(n)*a
		}
		rt.sample(f, at(f), k == 0 || k == 2*n-1)
	}
	rt.flush()

	if a < 0.5 {
		walkTallMiddle(cg, a, distM, stepM, tx, ty, rx, ry, at, &rt)
	}
	return price.total()
}

// walkTallMiddle looks for tall buildings between the two apertures: coarse
// steps check block flags, and only a step touching a tall block is walked
// cell by cell, counting only cells of TallBuildingM or more.
func walkTallMiddle(cg *ClutterGrid, a, distM, stepM, tx, ty, rx, ry float64, at func(float64) uint16, rt *runTracker) {
	span := 1 - 2*a
	m := int(span*distM/(coarseCells*stepM)) + 1
	isTall := func(f float64) bool { return cg.tall(tx+(rx-tx)*f, ty+(ry-ty)*f) }
	rt.minHeightM = TallBuildingM
	for j := 0; j < m; j++ {
		fs := a + span*float64(j)/float64(m)
		fe := a + span*float64(j+1)/float64(m)
		if !isTall(fs) && !isTall(fe) {
			rt.flush()
			continue
		}
		nf := int((fe-fs)*distM/stepM) + 1
		rt.halfStep = 0.5 * (fe - fs) / float64(nf)
		for k := 0; k < nf; k++ {
			f := fs + (fe-fs)*(float64(k)+0.5)/float64(nf)
			rt.sample(f, at(f), false)
		}
	}
	rt.flush()
	rt.minHeightM = 0
}
