// The building walk on the GPU: propagation/buildings.go line for line, over
// the same ClutterGrid bytes, appended to the margins shader. Verify holds
// it to the CPU walk on a fixture with buildings before it is trusted.
package gpucompute

import (
	"fmt"
	"math"
	"sort"

	"github.com/rajveermalviya/go-webgpu/wgpu"

	"hopreach/internal/demgrid"
	"hopreach/internal/gpujob"
	"hopreach/internal/propagation"
)

// Bindings after the output buffer: the clutter index and its blocks. Both
// are always bound; a pass without buildings binds a 4-byte stand-in and
// sets clutter_enabled to 0.
const (
	clutterIndexBinding  = elevOutputBinding + 1
	clutterBlocksBinding = clutterIndexBinding + 1
)

// buildingCostFactor is how much more a pass with buildings costs per pixel
// than one without, for sizing dispatches under the driver watchdog: up to
// ~1,100 cell lookups per path on top of the terrain walk's 300 samples.
const buildingCostFactor = 6

// clutterBuffers uploads cg (or stand-ins for nil) and fills in the params
// fields the shader reads it by.
func clutterBuffers(be *Backend, cg *propagation.ClutterGrid, params *gpuParams) (index, blocks *wgpu.Buffer, indexSize, blocksSize uint64, err error) {
	idx, blk := []uint32{0}, []uint32{0}
	if cg != nil && cg.StoredBlocks() > 0 {
		idx, blk = cg.Index, cg.Blocks
		lon, merc := cg.GPUOrigin()
		params.ClutterEnabled = 1
		params.ClutterBlocksWide = uint32(cg.BlocksWide)
		params.ClutterBlocksHigh = uint32(cg.BlocksHigh)
		params.ClutterOriginLon = float32(lon)
		params.ClutterOriginMerc = float32(merc)
	}
	idxBytes, blkBytes := gpujob.Uint32ToBytesLE(idx), gpujob.Uint32ToBytesLE(blk)
	if uint64(len(blkBytes)) > be.maxBufferSize {
		return nil, nil, 0, 0, fmt.Errorf("building grid (%d bytes) exceeds the GPU's %d-byte buffer limit", len(blkBytes), be.maxBufferSize)
	}
	index, err = be.device.CreateBufferInit(&wgpu.BufferInitDescriptor{Label: "clutter-index", Contents: idxBytes, Usage: wgpu.BufferUsage_Storage})
	if err != nil {
		return nil, nil, 0, 0, fmt.Errorf("clutter index buffer: %w", err)
	}
	blocks, err = be.device.CreateBufferInit(&wgpu.BufferInitDescriptor{Label: "clutter-blocks", Contents: blkBytes, Usage: wgpu.BufferUsage_Storage})
	if err != nil {
		index.Release()
		return nil, nil, 0, 0, fmt.Errorf("clutter blocks buffer: %w", err)
	}
	return index, blocks, uint64(len(idxBytes)), uint64(len(blkBytes)), nil
}

const buildingsShaderWGSL = `
@group(0) @binding(19) var<storage, read> clutter_index: array<u32>;
@group(0) @binding(20) var<storage, read> clutter_blocks: array<u32>;

const APERTURE_M: f32 = 3000.0;
const TALL_M: f32 = 20.0;
const MULTI_SCREEN_DB: f32 = 18.0;
const INSIDE_DB_PER_M: f32 = 0.5;
const COARSE_CELLS: f32 = 32.0;
const CLUTTER_CELLS: f32 = 4194304.0;
const BLOCK_CELLS: i32 = 64;
const BLOCK_WORDS: u32 = 2048u;
const TALL_FLAG: u32 = 0x80000000u;

struct PathCtx {
	tx_lat: f32, tx_lon: f32, tx_asl: f32,
	rx_lat: f32, rx_lon: f32, rx_asl: f32,
	dist_m: f32,
};

struct BPrice { principal: f32, screens: f32, walls: f32, };

struct Run {
	open: bool, label: u32, first: f32, last: f32,
	h: f32, mat: u32, touches_end: bool, min_h: f32, half_step: f32,
};

fn clutter_entry(cx: i32, cy: i32) -> u32 {
	if (cx < 0 || cy < 0) { return 0u; }
	let bx = cx / BLOCK_CELLS;
	let by = cy / BLOCK_CELLS;
	if (bx >= i32(params.clutter_blocks_wide) || by >= i32(params.clutter_blocks_high)) { return 0u; }
	return clutter_index[u32(by) * params.clutter_blocks_wide + u32(bx)];
}

fn clutter_cell(p: vec2<f32>) -> u32 {
	let cx = i32(floor(p.x));
	let cy = i32(floor(p.y));
	let slot = clutter_entry(cx, cy) & ~TALL_FLAG;
	if (slot == 0u) { return 0u; }
	let i = u32((cy % BLOCK_CELLS) * BLOCK_CELLS + (cx % BLOCK_CELLS));
	let w = clutter_blocks[(slot - 1u) * BLOCK_WORDS + i / 2u];
	if ((i & 1u) == 1u) { return w >> 16u; }
	return w & 0xFFFFu;
}

fn clutter_tall(p: vec2<f32>) -> bool {
	return (clutter_entry(i32(floor(p.x)), i32(floor(p.y))) & TALL_FLAG) != 0u;
}

fn clutter_xy(lat: f32, lon: f32) -> vec2<f32> {
	let x = (lon - params.clutter_origin_lon) * (CLUTTER_CELLS / 360.0);
	let y = (params.clutter_origin_merc - asinh_f32(tan(lat * PI / 180.0))) * (CLUTTER_CELLS / (2.0 * PI));
	return vec2<f32>(x, y);
}

fn wall_loss_db(mat: u32) -> f32 {
	var base = 6.0;
	switch mat {
		case 2u: { base = 10.0; }
		case 3u: { base = 9.0; }
		case 4u: { base = 3.0; }
		case 5u: { base = 20.0; }
		case 6u, 7u: { base = 2.0; }
		default: {}
	}
	if (params.frequency_mhz > 1500.0) { base = base * 1.5; }
	return base;
}

fn price_add(bp: ptr<function, BPrice>, pc: PathCtx, enter: f32, exit: f32, hm: f32, mat: u32) {
	let mid = (enter + exit) / 2.0;
	let d1 = pc.dist_m * mid;
	let d2 = pc.dist_m - d1;
	if (d1 <= 0.0 || d2 <= 0.0) { return; }
	if (d1 > APERTURE_M && d2 > APERTURE_M && hm < TALL_M) { return; }
	let ground = dem_at(pc.tx_lat + (pc.rx_lat - pc.tx_lat) * mid, pc.tx_lon + (pc.rx_lon - pc.tx_lon) * mid);
	let bulge = d1 * d2 / (2.0 * REFRACTION_K * EARTH_RADIUS_M);
	let ray = pc.tx_asl + (pc.rx_asl - pc.tx_asl) * mid;
	let h = ground + hm + bulge - ray;
	let wavelength = SPEED_OF_LIGHT / (params.frequency_mhz * 1e6);
	let edge = knife_edge_diffraction_db(h * sqrt((2.0 / wavelength) * (1.0 / d1 + 1.0 / d2)));
	if (edge <= 0.0) { return; }
	(*bp).principal = max((*bp).principal, edge);
	(*bp).screens = (*bp).screens + min(1.0, edge / knife_edge_diffraction_db(0.0));
	if (h > 0.0) {
		(*bp).walls = (*bp).walls + 2.0 * wall_loss_db(mat) + INSIDE_DB_PER_M * (exit - enter) * pc.dist_m;
	}
}

fn run_flush(rs: ptr<function, Run>, bp: ptr<function, BPrice>, pc: PathCtx) {
	if (!(*rs).open) { return; }
	(*rs).open = false;
	if ((*rs).touches_end) { return; }
	price_add(bp, pc, (*rs).first - (*rs).half_step, (*rs).last + (*rs).half_step, (*rs).h, (*rs).mat);
}

fn run_sample(rs: ptr<function, Run>, bp: ptr<function, BPrice>, pc: PathCtx, frac: f32, c: u32, at_end: bool) {
	let h = f32(c & 0xFFu);
	if (h == 0.0 || h < (*rs).min_h) {
		run_flush(rs, bp, pc);
		return;
	}
	let label = (c >> 12u) & 3u;
	if ((*rs).open && label != (*rs).label) { run_flush(rs, bp, pc); }
	if (!(*rs).open) {
		(*rs).open = true;
		(*rs).label = label;
		(*rs).first = frac;
		(*rs).h = 0.0;
		(*rs).touches_end = false;
	}
	(*rs).last = frac;
	if (h > (*rs).h) {
		(*rs).h = h;
		(*rs).mat = (c >> 8u) & 0xFu;
	}
	(*rs).touches_end = (*rs).touches_end || at_end;
}

fn building_loss_db(pc: PathCtx) -> f32 {
	if (params.clutter_enabled == 0u || pc.dist_m <= 0.0) { return 0.0; }
	let t = clutter_xy(pc.tx_lat, pc.tx_lon);
	let r = clutter_xy(pc.rx_lat, pc.rx_lon);
	let step_m = 2.0 * PI * 6378137.0 * cos((pc.tx_lat + pc.rx_lat) * 0.5 * PI / 180.0) / CLUTTER_CELLS;

	var bp = BPrice(0.0, 0.0, 0.0);
	let a = min(APERTURE_M / pc.dist_m, 0.5);
	let n = i32(a * pc.dist_m / step_m) + 1;
	var rs = Run(false, 0u, 0.0, 0.0, 0.0, 0u, false, 0.0, 0.5 * a / f32(n));
	for (var k: i32 = 0; k < 2 * n; k = k + 1) {
		if (k == n && a < 0.5) { run_flush(&rs, &bp, pc); }
		var f = (f32(k) + 0.5) / f32(n) * a;
		if (k >= n) { f = 1.0 - a + (f32(k - n) + 0.5) / f32(n) * a; }
		run_sample(&rs, &bp, pc, f, clutter_cell(t + (r - t) * f), k == 0 || k == 2 * n - 1);
	}
	run_flush(&rs, &bp, pc);

	if (a < 0.5) {
		let span = 1.0 - 2.0 * a;
		let m = i32(span * pc.dist_m / (COARSE_CELLS * step_m)) + 1;
		rs.min_h = TALL_M;
		for (var j: i32 = 0; j < m; j = j + 1) {
			let fs = a + span * f32(j) / f32(m);
			let fe = a + span * f32(j + 1) / f32(m);
			if (!clutter_tall(t + (r - t) * fs) && !clutter_tall(t + (r - t) * fe)) {
				run_flush(&rs, &bp, pc);
				continue;
			}
			let nf = i32((fe - fs) * pc.dist_m / step_m) + 1;
			rs.half_step = 0.5 * (fe - fs) / f32(nf);
			for (var k: i32 = 0; k < nf; k = k + 1) {
				let f = fs + (fe - fs) * (f32(k) + 0.5) / f32(nf);
				run_sample(&rs, &bp, pc, f, clutter_cell(t + (r - t) * f), false);
			}
		}
		run_flush(&rs, &bp, pc);
	}

	if (bp.principal <= 0.0) { return 0.0; }
	let over_roof = bp.principal + MULTI_SCREEN_DB * max(0.0, log10_f32(bp.screens));
	if (bp.walls <= 0.0) { return over_roof; }
	return -10.0 * log10_f32(pow(10.0, -over_roof / 10.0) + pow(10.0, -bp.walls / 10.0));
}
`

// verifyBuildings holds the GPU building walk to the CPU's on Verify's
// terrain, with a town of terraced streets and two towers around it. Each
// path crosses tens of buildings, so it is checked at a finer raster.
//
// A building edge is a cell boundary, and float32 cannot place a point
// better than about a tenth of a cell (a latitude's own float32 step is
// ~0.4 m), so some samples land in the neighbouring cell. A path crossing
// tens of buildings then counts a row more or less, or a wall a cell
// thicker. That is noise around the CPU answer, not a different answer, so
// this checks the distribution: the median within 0.1 dB, the 95th
// percentile within 1.5 dB, and under 1% of pixels off by more than 6 dB.
// A wrong port (a missed term, a swapped axis) moves all three at once.
func verifyBuildings(be *Backend, grid *demgrid.Grid, sites []propagation.Site, bounds propagation.Bounds, rangeKm float64, p propagation.Params) error {
	town, cg := verifyTown()
	// 40 dB more power than the terrain check, so streets behind tens of
	// terraces stay covered and are compared in decibels, not just as
	// covered or not.
	p.TxPowerDBm += 40
	const w, h = 48, 48
	cpu := propagation.ComputeMarginsCPUWithClutter(grid, cg, sites, town, w, h, rangeKm, p, nil)
	gpuOut, err := ComputeMarginsWithClutter(be, grid, cg, sites, town, w, h, rangeKm, p, nil)
	if err != nil {
		return fmt.Errorf("GPU dispatch failed on the buildings fixture: %w", err)
	}
	terrainOnly := propagation.ComputeMarginsCPU(grid, sites, town, w, h, rangeKm, p, nil)
	return compareBuildings(cpu, gpuOut, terrainOnly)
}

// verifyTown is the synthetic town the check runs on: 4-cell streets
// between 3-cell-deep terraces of 2-cell houses, with a 45 m tower block
// now and then.
func verifyTown() (propagation.Bounds, *propagation.ClutterGrid) {
	town := propagation.Bounds{South: 56.10, North: 56.20, West: -4.20, East: -4.08}
	cg := propagation.NewClutterGrid(town)
	x0, y0 := cg.CellXY(town.North, town.West)
	x1, y1 := cg.CellXY(town.South, town.East)
	for y := int(y0); y < int(y1); y++ {
		for x := int(x0); x < int(x1); x++ {
			if y%7 >= 3 {
				continue
			}
			h := 6.0 + float64((x/2)%3)*2
			if (x/40)%9 == 4 && (y/40)%7 == 3 {
				h = 45
			}
			cg.SetCell(x, y, propagation.PackCell(h, (x/2)%9, (x/2)%3+1))
		}
	}
	return town, cg
}

// compareBuildings accepts the GPU's building walk when it matches the
// CPU's in distribution: float32 positions put a sample across a cell edge
// now and then, so a few pixels differ by a building, but the bulk must
// agree closely. A pixel covered on one side only counts against it unless
// the covered side is within 1 dB of the threshold.
func compareBuildings(cpu, gpuOut, terrainOnly []float32) error {
	var diffs []float64
	mismatches, changed := 0, 0
	for i := range cpu {
		c, g := float64(cpu[i]), float64(gpuOut[i])
		if t := float64(terrainOnly[i]); math.IsNaN(c) != math.IsNaN(t) || math.Abs(c-t) > 1 {
			changed++
		}
		switch {
		case math.IsNaN(c) && math.IsNaN(g):
		case math.IsNaN(c) || math.IsNaN(g):
			if math.Max(nanTo(c), nanTo(g)) > 1 {
				mismatches++
			}
		default:
			d := math.Abs(c - g)
			diffs = append(diffs, d)
			if d > 6 {
				mismatches++
			}
		}
	}
	if changed < len(cpu)/4 {
		return fmt.Errorf("buildings fixture: only %d/%d pixels changed by buildings on CPU, so it proves nothing", changed, len(cpu))
	}
	if len(diffs) < len(cpu)/2 {
		return fmt.Errorf("buildings fixture: only %d/%d pixels covered on both, too few to compare", len(diffs), len(cpu))
	}
	sort.Float64s(diffs)
	median, p95 := diffs[len(diffs)/2], diffs[len(diffs)*95/100]
	if median > 0.1 || p95 > 1.5 || mismatches > len(cpu)/100 {
		return fmt.Errorf("buildings: GPU differs from CPU by median %.2f dB, p95 %.2f dB, %d/%d pixels past 6 dB or covered on one side only", median, p95, mismatches, len(cpu))
	}
	return nil
}

func nanTo(v float64) float64 {
	if math.IsNaN(v) {
		return math.Inf(-1)
	}
	return v
}
