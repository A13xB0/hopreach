// Package clutter knows how wooded or built-up the ground is around a place,
// which is the main thing beside hills that keeps a signal from someone there.
package clutter

import (
	"bufio"
	"compress/gzip"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"os"
)

// magic starts a file made by tools/build-clutter.py: gzip, then this, then the
// header, then a byte for each cell from the north-west corner. The high four
// bits are the share of trees around it, from 0 to 15, and the low four the
// share of buildings.
const magic = "HRCLUTTER1"

const maxCells = 200_000_000

type header struct {
	South, North, West, East float64
	Width, Height            uint32
}

// Loss is what someone on the ground loses to what's around them, in dB.
type Loss struct {
	TreesDB  float64 // in the middle of a wood
	BuiltDB  float64 // in the middle of a town
	AlwaysDB float64 // anywhere
}

// Map is the surroundings over an area. A nil Map is bare ground everywhere.
type Map struct {
	head  header
	cells []byte
}

// Read loads a map, or gives nil for an empty path.
func Read(path string) (*Map, error) {
	if path == "" {
		return nil, nil
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, fmt.Errorf("clutter: %w", err)
	}
	defer f.Close()
	z, err := gzip.NewReader(bufio.NewReader(f))
	if err != nil {
		return nil, fmt.Errorf("clutter: %w", err)
	}
	start := make([]byte, len(magic))
	if _, err := io.ReadFull(z, start); err != nil || string(start) != magic {
		return nil, errors.New("clutter: not a map made by tools/build-clutter.py")
	}
	m := &Map{}
	if err := binary.Read(z, binary.LittleEndian, &m.head); err != nil {
		return nil, fmt.Errorf("clutter: %w", err)
	}
	h := m.head
	n := uint64(h.Width) * uint64(h.Height)
	if n == 0 || n > maxCells || !(h.North > h.South) || !(h.East > h.West) {
		return nil, errors.New("clutter: the map's size makes no sense")
	}
	m.cells = make([]byte, n)
	if _, err := io.ReadFull(z, m.cells); err != nil {
		return nil, fmt.Errorf("clutter: %w", err)
	}
	return m, nil
}

// At is the signal someone at a place loses, in dB.
func (m *Map) At(lat, lon float64, l Loss) float64 {
	if m == nil {
		return l.AlwaysDB
	}
	h := m.head
	if lat <= h.South || lat > h.North || lon < h.West || lon >= h.East {
		return l.AlwaysDB
	}
	x := min(int((lon-h.West)/(h.East-h.West)*float64(h.Width)), int(h.Width)-1)
	y := min(int((h.North-lat)/(h.North-h.South)*float64(h.Height)), int(h.Height)-1)
	c := m.cells[y*int(h.Width)+x]
	return l.AlwaysDB + (float64(c>>4)*l.TreesDB+float64(c&15)*l.BuiltDB)/15
}
