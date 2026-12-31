//go:build !js

package demgrid

import (
	"bytes"
	"fmt"
	"image"
	"image/png"
	"io"
	"log"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"syscall"
	"unsafe"
)

// mmapFloat32 allocates n float32s backed by a temp file memory-mapped
// MAP_SHARED, returning the slice and a cleanup func that unmaps and
// deletes the backing file. The returned slice behaves like a normal Go
// slice for every existing read/write call site (Grid.At, tile decode
// writes) — only the allocation strategy changes.
// scratchDir is where the file lives — this matters: it must be genuinely
// disk-backed. The OS default temp directory is a tempting default but is
// not safe to assume here — it's tmpfs (RAM-backed) on some hosts, which
// would make writes to it consume real memory identically to a plain heap
// allocation, defeating the entire point. Callers pass the DEM tile cache
// directory instead, which is already required to be a real (typically
// Docker-volume-backed) disk location for tile persistence across runs.
func mmapFloat32(scratchDir string, n int) ([]float32, func() error, error) {
	if n <= 0 {
		return nil, nil, fmt.Errorf("demgrid: invalid grid size %d", n)
	}
	if err := os.MkdirAll(scratchDir, 0o755); err != nil {
		return nil, nil, fmt.Errorf("demgrid: scratch dir: %w", err)
	}
	f, err := os.CreateTemp(scratchDir, "hopreach-dem-grid-*.bin")
	if err != nil {
		return nil, nil, fmt.Errorf("demgrid: create scratch file: %w", err)
	}
	path := f.Name()
	size := int64(n) * 4
	if err := f.Truncate(size); err != nil {
		f.Close()
		os.Remove(path)
		return nil, nil, fmt.Errorf("demgrid: truncate scratch file: %w", err)
	}
	data, err := syscall.Mmap(int(f.Fd()), 0, int(size), syscall.PROT_READ|syscall.PROT_WRITE, syscall.MAP_SHARED)
	f.Close() // the mapping itself keeps the underlying file usable; the fd isn't needed once mmap'd
	if err != nil {
		os.Remove(path)
		return nil, nil, fmt.Errorf("demgrid: mmap: %w", err)
	}
	elev := unsafe.Slice((*float32)(unsafe.Pointer(&data[0])), n)
	release := func() error {
		err := syscall.Munmap(data)
		if rmErr := os.Remove(path); err == nil {
			err = rmErr
		}
		return err
	}
	return elev, release, nil
}

// Load ensures every tile covering b is cached on disk, downloading any
// that are missing (with limited concurrency), then decodes them into a
// single in-memory grid. progress is called with (done, total) as tiles are
// resolved (cache hit or download).
func Load(b Bounds, zoom int, cacheDir, tileURLBase string, client *http.Client, progress func(done, total int)) (*Grid, error) {
	r, err := RangeFor(b, zoom)
	if err != nil {
		return nil, err
	}
	minTileX, minTileY, tilesWide, tilesHigh := r.MinX, r.MinY, r.Wide, r.High

	total := tilesWide * tilesHigh
	grid := &Grid{
		Zoom:      zoom,
		MinTileX:  minTileX,
		MinTileY:  minTileY,
		TilesWide: tilesWide,
		TilesHigh: tilesHigh,
		Width:     tilesWide * tileSize,
		Height:    tilesHigh * tileSize,
	}
	elev, release, err := mmapFloat32(filepath.Join(cacheDir, "grid-scratch"), grid.Width*grid.Height)
	if err != nil {
		return nil, fmt.Errorf("demgrid: allocating grid: %w", err)
	}
	grid.Elev = elev
	grid.release = release

	type job struct{ tx, ty int }
	jobs := make(chan job, total)
	for ty := minTileY; ty < minTileY+tilesHigh; ty++ {
		for tx := minTileX; tx < minTileX+tilesWide; tx++ {
			jobs <- job{tx, ty}
		}
	}
	close(jobs)

	var mu sync.Mutex
	done := 0
	var wg sync.WaitGroup
	const workers = 16
	for w := 0; w < workers; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for j := range jobs {
				elev, err := LoadTile(j.tx, j.ty, zoom, cacheDir, tileURLBase, client)
				if err != nil {
					log.Printf("demgrid: tile %d/%d/%d failed, treating as sea level: %v", zoom, j.tx, j.ty, err)
					elev = nil // leave as zero-filled
				}
				if elev != nil {
					ox := (j.tx - minTileX) * tileSize
					oy := (j.ty - minTileY) * tileSize
					for row := 0; row < tileSize; row++ {
						copy(grid.Elev[(oy+row)*grid.Width+ox:(oy+row)*grid.Width+ox+tileSize], elev[row*tileSize:(row+1)*tileSize])
					}
				}
				mu.Lock()
				if err != nil {
					grid.MissingTiles++
				}
				done++
				if progress != nil {
					progress(done, total)
				}
				mu.Unlock()
			}
		}()
	}
	wg.Wait()

	return grid, nil
}

// HeightAt returns the ground height at one point, loading only the tiles
// around it.
func HeightAt(lat, lon float64, zoom int, cacheDir, tileURLBase string, client *http.Client) (float64, error) {
	pixel := 360 / math.Exp2(float64(zoom)) / tileSize // the height is worked out from its neighbours
	g, err := Load(Bounds{South: lat - pixel, North: lat + pixel, West: lon - pixel, East: lon + pixel}, zoom, cacheDir, tileURLBase, client, nil)
	if err != nil {
		return 0, err
	}
	defer g.Close()
	if g.MissingTiles > 0 {
		return 0, fmt.Errorf("demgrid: no terrain at %.5f, %.5f", lat, lon)
	}
	return g.At(lat, lon), nil
}

// repairTile checks a tile's steep steps, fetching only the detailed tiles that
// cover them. Without one, that part is left as it was.
func repairTile(elev []float32, tx, ty, zoom int, cacheDir, tileURLBase string, client *http.Client) {
	n := Parts(zoom)
	for _, p := range Suspects(elev, zoom) {
		fine, err := fetchTile(tx*n+p.X, ty*n+p.Y, FineZoom, cacheDir, tileURLBase, client)
		if err != nil {
			log.Printf("demgrid: tile %d/%d/%d has a steep step that couldn't be checked: %v", zoom, tx, ty, err)
			continue
		}
		Repair(elev, zoom, p, fine)
	}
}

// fetchTile returns a tileSize*tileSize row-major elevation slice, using the
// on-disk cache when present.
func fetchTile(tx, ty, zoom int, cacheDir, tileURLBase string, client *http.Client) ([]float32, error) {
	cachePath := filepath.Join(cacheDir, fmt.Sprintf("%d", zoom), fmt.Sprintf("%d", tx), fmt.Sprintf("%d.png", ty))

	if data, err := os.ReadFile(cachePath); err == nil {
		return decodeTerrarium(data)
	}

	url := fmt.Sprintf("%s/%d/%d/%d.png", tileURLBase, zoom, tx, ty)
	resp, err := client.Get(url)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("status %d", resp.StatusCode)
	}

	if err := os.MkdirAll(filepath.Dir(cachePath), 0o755); err != nil {
		return nil, err
	}
	tmp := cachePath + ".tmp"
	f, err := os.Create(tmp)
	if err != nil {
		return nil, err
	}
	img, err := png.Decode(io.TeeReader(resp.Body, f))
	f.Close()
	if err != nil {
		os.Remove(tmp)
		return nil, err
	}
	if err := os.Rename(tmp, cachePath); err != nil {
		return nil, err
	}

	return terrariumFromImage(img)
}

func decodeTerrarium(data []byte) ([]float32, error) {
	img, err := png.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	return terrariumFromImage(img)
}

// terrariumFromImage decodes a terrarium-encoded tile image into a
// tileSize*tileSize row-major elevation slice (metres).
func terrariumFromImage(img image.Image) ([]float32, error) {
	b := img.Bounds()
	if b.Dx() != tileSize || b.Dy() != tileSize {
		return nil, fmt.Errorf("unexpected tile size %dx%d", b.Dx(), b.Dy())
	}
	out := make([]float32, tileSize*tileSize)
	if fromPixels(img, out) {
		return out, nil
	}
	for y := 0; y < tileSize; y++ {
		for x := 0; x < tileSize; x++ {
			r, g, bl, _ := img.At(b.Min.X+x, b.Min.Y+y).RGBA()
			// image.Color.RGBA() returns 16-bit-scaled channels; scale back to 8-bit.
			r8 := float64(r >> 8)
			g8 := float64(g >> 8)
			b8 := float64(bl >> 8)
			out[y*tileSize+x] = float32((r8*256 + g8 + b8/256) - 32768)
		}
	}
	return out, nil
}

// fromPixels reads heights straight from the image's bytes, which is several
// times faster than asking for each colour. It reports false for an image it
// can't read that way.
func fromPixels(img image.Image, out []float32) bool {
	var pix []uint8
	var stride int
	switch m := img.(type) {
	case *image.RGBA:
		pix, stride = m.Pix, m.Stride
	case *image.NRGBA:
		pix, stride = m.Pix, m.Stride
	default:
		return false
	}
	for y := 0; y < tileSize; y++ {
		row := pix[y*stride : y*stride+tileSize*4]
		for x := 0; x < tileSize; x++ {
			p := row[x*4 : x*4+4]
			if p[3] != 255 { // see-through pixels are scaled by their alpha
				return false
			}
			out[y*tileSize+x] = float32((float64(p[0])*256 + float64(p[1]) + float64(p[2])/256) - 32768)
		}
	}
	return true
}
