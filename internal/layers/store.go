package layers

import (
	"bytes"
	"compress/flate"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"strings"
	"time"

	"hopreach/internal/propagation"
)

const (
	suffix = ".layer"
	// modelVersion is part of every layer's name. Change it whenever the same
	// inputs would give different coverage, so old layers aren't reused.
	modelVersion = 1
	blockRows    = 128 // rows compressed together, so part of a layer can be read
	noCoverage   = math.MinInt16
	perDB        = 100 // margins are kept to a hundredth of a dB
	keepUnused   = 3 * 24 * time.Hour
)

// Key names a layer after everything that decides what it looks like.
type Key struct {
	Lattice Lattice
	Zoom    int
	Range   float64
	Params  propagation.Params
	Lat     float64
	Lon     float64
	HeightM float64
}

func (k Key) name() string {
	data, _ := json.Marshal(struct { // plain numbers, so this can't fail
		Version int
		Key
	}{modelVersion, k})
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:16]) + suffix
}

// Store is a folder of layers.
type Store struct{ Dir string }

// Has reports whether the layer is there, and marks it as still wanted.
func (s Store) Has(k Key) bool {
	now := time.Now()
	return os.Chtimes(filepath.Join(s.Dir, k.name()), now, now) == nil
}

// Remove deletes a layer.
func (s Store) Remove(k Key) { os.Remove(filepath.Join(s.Dir, k.name())) }

// Prune deletes layers that no map has used for a few days.
func (s Store) Prune() error {
	files, err := os.ReadDir(s.Dir)
	if err != nil {
		return err
	}
	for _, f := range files {
		info, err := f.Info()
		if err != nil || !strings.HasSuffix(strings.TrimSuffix(f.Name(), ".tmp"), suffix) {
			continue
		}
		if time.Since(info.ModTime()) > keepUnused {
			os.Remove(filepath.Join(s.Dir, f.Name()))
		}
	}
	return nil
}

// Save writes one repeater's margins, row by row, NaN where it doesn't reach.
//
// The file is the window, then where each block of rows ends, then the blocks.
func (s Store) Save(k Key, w Window, margins []float32) error {
	if len(margins) != w.Cols*w.Rows {
		return fmt.Errorf("layers: %d margins for a %dx%d window", len(margins), w.Cols, w.Rows)
	}
	var body bytes.Buffer
	var ends []uint32
	zip, err := flate.NewWriter(&body, flate.BestSpeed)
	if err != nil {
		return err
	}
	for from := 0; from < len(margins); from += blockRows * w.Cols {
		raw := encode(margins[from:min(from+blockRows*w.Cols, len(margins))])
		zip.Reset(&body)
		if _, err := zip.Write(raw); err != nil {
			return err
		}
		if err := zip.Close(); err != nil {
			return err
		}
		ends = append(ends, uint32(body.Len()))
	}
	var file bytes.Buffer
	for _, v := range []any{[]int32{int32(w.Col), int32(w.Row), int32(w.Cols), int32(w.Rows)}, ends, body.Bytes()} {
		if err := binary.Write(&file, binary.LittleEndian, v); err != nil {
			return err
		}
	}
	if err := os.MkdirAll(s.Dir, 0o755); err != nil {
		return err
	}
	return writeFile(filepath.Join(s.Dir, k.name()), file.Bytes())
}

func encode(margins []float32) []byte {
	out := make([]byte, len(margins)*2)
	for i, m := range margins {
		v := int16(noCoverage)
		if m == m {
			v = int16(math.Round(math.Max(-300, math.Min(300, float64(m))) * perDB))
		}
		binary.LittleEndian.PutUint16(out[i*2:], uint16(v))
	}
	return out
}

// layer is one saved layer, open for reading a block at a time.
type layer struct {
	path string
	Window
	ends []uint32
}

func (s Store) open(k Key) (*layer, error) {
	path := filepath.Join(s.Dir, k.name())
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	var head [4]int32
	if err := binary.Read(f, binary.LittleEndian, &head); err != nil {
		return nil, fmt.Errorf("layers: %s: %w", path, err)
	}
	l := &layer{path: path, Window: Window{int(head[0]), int(head[1]), int(head[2]), int(head[3])}}
	if l.Cols <= 0 || l.Rows <= 0 || l.Cols > 1<<20 || l.Rows > 1<<20 {
		return nil, fmt.Errorf("layers: %s is damaged", path)
	}
	l.ends = make([]uint32, (l.Rows+blockRows-1)/blockRows)
	if err := binary.Read(f, binary.LittleEndian, l.ends); err != nil {
		return nil, fmt.Errorf("layers: %s: %w", path, err)
	}
	return l, nil
}

// block returns one block of rows as hundredths of a dB.
func (l *layer) block(f *os.File, i int) ([]int16, error) {
	from := uint32(0)
	if i > 0 {
		from = l.ends[i-1]
	}
	start := int64(16 + 4*len(l.ends))
	raw := make([]byte, min(blockRows, l.Rows-i*blockRows)*l.Cols*2)
	zip := flate.NewReader(io.NewSectionReader(f, start+int64(from), int64(l.ends[i]-from)))
	if _, err := io.ReadFull(zip, raw); err != nil {
		return nil, fmt.Errorf("layers: %s: %w", l.path, err)
	}
	out := make([]int16, len(raw)/2)
	for j := range out {
		out[j] = int16(binary.LittleEndian.Uint16(raw[j*2:]))
	}
	return out, nil
}

// writeFile replaces path in one step, so a reader never sees half a file.
func writeFile(path string, data []byte) error {
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		os.Remove(tmp)
		return err
	}
	return os.Rename(tmp, path)
}
