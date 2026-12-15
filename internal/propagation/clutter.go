// The building layer as the propagation walk reads it: a sparse raster of
// building cells, laid out exactly as the GPU shader receives it, so the CPU
// reference and the GPU read the same bytes rather than two encodings of the
// same buildings.
//
// Cells are Web Mercator pixels at ClutterZoom (2^22 across the world, about
// 5.3 m at 56°N), grouped into ClutterBlockCells-square blocks. Only blocks
// that hold a building are stored; Index maps every block in the grid's
// rectangle to its slot in Blocks, or to zero for an empty one.
package propagation

import "math"

const (
	// ClutterZoom is the cell grid's resolution: x = (lon+180)/360 * 2^ClutterZoom.
	ClutterZoom = 22
	// ClutterBlockCells is a block's side in cells.
	ClutterBlockCells = 64
	// clutterBlockWords is one block in packed uint32s, two cells a word.
	clutterBlockWords = ClutterBlockCells * ClutterBlockCells / 2
	// ClutterTallFlag marks an Index entry whose block holds a building of
	// TallBuildingM or more, which the walk charges anywhere on a path.
	ClutterTallFlag = uint32(1) << 31
)

// Cell values pack one building's height, material and label:
// bits 0-7 height in whole metres (0 = no building), 8-11 material code,
// 12-13 a label that differs between most neighbouring buildings, so a
// terrace reads as several buildings and not one long one.
const (
	cellHeightMask   = 0xFF
	cellMaterialMask = 0xF
	cellLabelMask    = 0x3
)

// PackCell encodes one building cell. heightM is clamped to 1..255: a
// building is never zero metres tall, since zero means no building.
func PackCell(heightM float64, material, label int) uint16 {
	h := int(math.Round(heightM))
	if h < 1 {
		h = 1
	}
	if h > cellHeightMask {
		h = cellHeightMask
	}
	return uint16(h) | uint16(material&cellMaterialMask)<<8 | uint16(label&cellLabelMask)<<12
}

func cellHeight(c uint16) float64 { return float64(c & cellHeightMask) }
func cellMaterial(c uint16) int   { return int(c>>8) & cellMaterialMask }
func cellLabel(c uint16) int      { return int(c>>12) & cellLabelMask }

// ClutterGrid is the rasterised building layer for one coverage pass.
type ClutterGrid struct {
	// OriginBX/OriginBY are the block coordinates of Index's first entry.
	OriginBX, OriginBY int
	// BlocksWide/BlocksHigh are Index's dimensions, in blocks.
	BlocksWide, BlocksHigh int
	// Index holds, row-major, 0 for an empty block or slot+1 for a stored
	// one, with ClutterTallFlag set when the block holds a tall building.
	Index []uint32
	// Blocks is every stored block, clutterBlockWords words each, cells
	// row-major with the even cell in a word's low half.
	Blocks []uint32
}

// CellXY is the cell-space position of a point, relative to the grid's
// first block — the coordinates the walk interpolates along a path.
func (g *ClutterGrid) CellXY(lat, lon float64) (x, y float64) {
	n := math.Exp2(ClutterZoom)
	latRad := lat * math.Pi / 180
	x = (lon+180)/360*n - float64(g.OriginBX*ClutterBlockCells)
	y = (1-math.Asinh(math.Tan(latRad))/math.Pi)/2*n - float64(g.OriginBY*ClutterBlockCells)
	return x, y
}

// entry is the Index word for the block holding cell (cx, cy), or 0 when
// that block is empty or outside the grid.
func (g *ClutterGrid) entry(cx, cy int) uint32 {
	if cx < 0 || cy < 0 {
		return 0
	}
	bx, by := cx/ClutterBlockCells, cy/ClutterBlockCells
	if bx >= g.BlocksWide || by >= g.BlocksHigh {
		return 0
	}
	return g.Index[by*g.BlocksWide+bx]
}

// cell is the packed value at cell-space position (x, y).
func (g *ClutterGrid) cell(x, y float64) uint16 {
	cx, cy := int(math.Floor(x)), int(math.Floor(y))
	e := g.entry(cx, cy)
	if e&^ClutterTallFlag == 0 {
		return 0
	}
	slot := int(e&^ClutterTallFlag) - 1
	lx, ly := cx%ClutterBlockCells, cy%ClutterBlockCells
	i := ly*ClutterBlockCells + lx
	w := g.Blocks[slot*clutterBlockWords+i/2]
	if i%2 == 1 {
		w >>= 16
	}
	return uint16(w & 0xFFFF)
}

// tall reports whether the block holding (x, y) has a tall building.
func (g *ClutterGrid) tall(x, y float64) bool {
	return g.entry(int(math.Floor(x)), int(math.Floor(y)))&ClutterTallFlag != 0
}

// SetCell writes one cell, allocating its block on first use. For the
// rasteriser; the walk never writes.
func (g *ClutterGrid) SetCell(cx, cy int, v uint16) {
	if cx < 0 || cy < 0 || cx >= g.BlocksWide*ClutterBlockCells || cy >= g.BlocksHigh*ClutterBlockCells {
		return
	}
	bi := (cy/ClutterBlockCells)*g.BlocksWide + cx/ClutterBlockCells
	if g.Index[bi]&^ClutterTallFlag == 0 {
		g.Blocks = append(g.Blocks, make([]uint32, clutterBlockWords)...)
		g.Index[bi] |= uint32(len(g.Blocks) / clutterBlockWords)
	}
	slot := int(g.Index[bi]&^ClutterTallFlag) - 1
	i := (cy%ClutterBlockCells)*ClutterBlockCells + cx%ClutterBlockCells
	w := &g.Blocks[slot*clutterBlockWords+i/2]
	if i%2 == 1 {
		*w = *w&0x0000FFFF | uint32(v)<<16
	} else {
		*w = *w&0xFFFF0000 | uint32(v)
	}
	if cellHeight(v) >= TallBuildingM {
		g.Index[bi] |= ClutterTallFlag
	}
}

// NewClutterGrid is an empty grid covering every block that touches bounds.
func NewClutterGrid(b Bounds) *ClutterGrid {
	g := &ClutterGrid{}
	x0, y0 := g.CellXY(b.North, b.West)
	x1, y1 := g.CellXY(b.South, b.East)
	g.OriginBX = int(math.Floor(x0 / ClutterBlockCells))
	g.OriginBY = int(math.Floor(y0 / ClutterBlockCells))
	g.BlocksWide = int(math.Floor(x1/ClutterBlockCells)) - g.OriginBX + 1
	g.BlocksHigh = int(math.Floor(y1/ClutterBlockCells)) - g.OriginBY + 1
	g.Index = make([]uint32, g.BlocksWide*g.BlocksHigh)
	return g
}

// StoredBlocks is how many blocks hold at least one building.
func (g *ClutterGrid) StoredBlocks() int { return len(g.Blocks) / clutterBlockWords }

// GPUOrigin is the grid's first cell as a longitude and a Mercator ordinate
// (asinh(tan(lat))), which the shader subtracts before scaling so its
// float32 cell coordinates stay small and precise.
func (g *ClutterGrid) GPUOrigin() (lon, merc float64) {
	n := math.Exp2(ClutterZoom)
	lon = float64(g.OriginBX*ClutterBlockCells)/n*360 - 180
	merc = math.Pi * (1 - 2*float64(g.OriginBY*ClutterBlockCells)/n)
	return lon, merc
}

// RoofNearM is the tallest building with a cell within radiusM of (lat,
// lon), in metres above its ground, or 0 when there is none (or no grid).
// It answers "what could this antenna be mounted on": a reported position
// is rarely exact to the metre, so a building just beside it counts.
func (g *ClutterGrid) RoofNearM(lat, lon, radiusM float64) float64 {
	if g == nil {
		return 0
	}
	x, y := g.CellXY(lat, lon)
	r := radiusM / clutterStepM(lat)
	best := 0.0
	for dy := -math.Ceil(r); dy <= math.Ceil(r); dy++ {
		for dx := -math.Ceil(r); dx <= math.Ceil(r); dx++ {
			if dx*dx+dy*dy > (r+0.5)*(r+0.5) {
				continue
			}
			best = math.Max(best, cellHeight(g.cell(x+dx, y+dy)))
		}
	}
	return best
}
