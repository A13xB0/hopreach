package gpucompute

import (
	"fmt"
	"runtime"
	"sync"
	"unsafe"

	"github.com/rajveermalviya/go-webgpu/wgpu"

	"hopreach/internal/demgrid"
)

const (
	tileSize    = 256
	tileBytes   = demgrid.TilePixels * 4
	slotsPerBuf = elevChunkBudgetBytes / tileBytes
	// flushTiles is how many tiles are queued before the GPU takes them, so
	// the copies waiting to be sent stay small.
	flushTiles = 128
)

// Terrain keeps elevation tiles on the GPU from one pass to the next. A tile's
// slot depends only on its position, wrapping round at the edges, so moving to
// a neighbouring area loads just the tiles that weren't in the last one.
type Terrain struct {
	be         *Backend
	zoom       int
	wide, high int
	bufs       []*wgpu.Buffer // always maxElevChunks long once allocated
	held       []heldTile     // what each slot holds
}

type heldTile struct {
	x, y int
	ok   bool
}

// NewTerrain returns an empty Terrain. Call Release when finished with it.
func NewTerrain(be *Backend) *Terrain { return &Terrain{be: be} }

// Release frees the GPU memory. The Terrain can still be used again.
func (t *Terrain) Release() {
	for _, b := range t.bufs {
		b.Release()
	}
	t.bufs, t.held, t.wide, t.high = nil, nil, 0, 0
}

// Hold makes sure every tile of area is on the GPU, calling load for the ones
// that aren't, and returns how many it loaded. load is called from several
// goroutines at once; a tile it can't provide is left at sea level, counted as
// missing and asked for again next time.
func (t *Terrain) Hold(area demgrid.TileRange, load func(tx, ty int) ([]float32, error)) (loaded, missing int, err error) {
	if area.Zoom != t.zoom || area.Wide > t.wide || area.High > t.high {
		if err := t.allocate(area); err != nil {
			return 0, 0, err
		}
	}
	var wanted []heldTile
	for y := area.MinY; y < area.MinY+area.High; y++ {
		for x := area.MinX; x < area.MinX+area.Wide; x++ {
			if want := (heldTile{x: x, y: y, ok: true}); t.held[t.slot(x, y)] != want {
				wanted = append(wanted, want)
			}
		}
	}
	missing, err = t.upload(wanted, load)
	return len(wanted), missing, err
}

func (t *Terrain) slot(x, y int) int { return y%t.high*t.wide + x%t.wide }

func (t *Terrain) allocate(area demgrid.TileRange) error {
	wide, high := area.Wide, area.High
	if area.Zoom == t.zoom {
		wide, high = max(wide, t.wide), max(high, t.high)
	}
	t.Release()
	slots := wide * high
	if slots > slotsPerBuf*maxElevChunks {
		return fmt.Errorf("%dx%d tiles is more terrain than the GPU buffers can hold: lower the terrain zoom", wide, high)
	}
	for i := 0; i < maxElevChunks; i++ {
		// The layout always has every buffer, so unused ones are tiny.
		size := uint64(4)
		if n := min(slots-i*slotsPerBuf, slotsPerBuf); n > 0 {
			size = uint64(n) * tileBytes
		}
		buf, err := t.be.device.CreateBuffer(&wgpu.BufferDescriptor{
			Label: fmt.Sprintf("terrain-%d", i), Size: size, Usage: wgpu.BufferUsage_Storage | wgpu.BufferUsage_CopyDst,
		})
		if err != nil {
			t.Release()
			return fmt.Errorf("terrain buffer %d: %w", i, err)
		}
		t.bufs = append(t.bufs, buf)
	}
	t.zoom, t.wide, t.high = area.Zoom, wide, high
	t.held = make([]heldTile, slots)
	return nil
}

func (t *Terrain) upload(wanted []heldTile, load func(tx, ty int) ([]float32, error)) (missing int, err error) {
	type loadedTile struct {
		heldTile
		elev []float32
	}
	todo := make(chan heldTile, len(wanted))
	for _, m := range wanted {
		todo <- m
	}
	close(todo)
	ready := make(chan loadedTile, flushTiles)
	var wg sync.WaitGroup
	for range max(4, runtime.NumCPU()) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for m := range todo {
				elev, err := load(m.x, m.y)
				if err != nil || len(elev) != demgrid.TilePixels {
					elev, m.ok = make([]float32, demgrid.TilePixels), false
				}
				ready <- loadedTile{m, elev}
			}
		}()
	}
	go func() { wg.Wait(); close(ready) }()

	var firstErr error
	n := 0
	for l := range ready {
		if firstErr != nil {
			continue // let the loaders finish
		}
		s := t.slot(l.x, l.y)
		t.held[s] = heldTile{}
		if err := t.be.queue.WriteBuffer(t.bufs[s/slotsPerBuf], uint64(s%slotsPerBuf)*tileBytes, asBytes(l.elev)); err != nil {
			firstErr = fmt.Errorf("sending terrain to the GPU: %w", err)
			continue
		}
		t.held[s] = l.heldTile
		if !l.ok {
			missing++
		}
		if n++; n%flushTiles == 0 {
			t.be.queue.Submit()
			t.be.device.Poll(true, nil)
		}
	}
	return missing, firstErr
}

// asBytes views v as bytes without copying. The GPU and every CPU this runs on
// are little-endian.
func asBytes(v []float32) []byte {
	return unsafe.Slice((*byte)(unsafe.Pointer(&v[0])), len(v)*4)
}
