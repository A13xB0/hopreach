package clutter

import (
	"bytes"
	"compress/gzip"
	"encoding/binary"
	"math"
	"os"
	"path/filepath"
	"testing"
)

func write(t *testing.T, start string, cells []byte) string {
	t.Helper()
	var b bytes.Buffer
	z := gzip.NewWriter(&b)
	z.Write([]byte(start))
	binary.Write(z, binary.LittleEndian, header{South: 56, North: 58, West: -4, East: -2, Width: 2, Height: 2})
	z.Write(cells)
	z.Close()
	p := filepath.Join(t.TempDir(), "clutter.bin")
	if err := os.WriteFile(p, b.Bytes(), 0o644); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestAt(t *testing.T) {
	m, err := Read(write(t, magic, []byte{0xf0, 0x0f, 0x00, 0x33}))
	if err != nil {
		t.Fatal(err)
	}
	l := Loss{TreesDB: 12, BuiltDB: 10, AlwaysDB: 5}
	for _, c := range []struct{ lat, lon, want float64 }{
		{57.5, -3.5, 17}, {57.5, -2.5, 15}, {56.5, -3.5, 5}, {56.5, -2.5, 9.4}, {50, 0, 5},
	} {
		if got := m.At(c.lat, c.lon, l); math.Abs(got-c.want) > 1e-9 {
			t.Errorf("At(%v, %v) = %v, want %v", c.lat, c.lon, got, c.want)
		}
	}
	var none *Map
	if got := none.At(57, -3, l); got != 5 {
		t.Errorf("bare ground costs %v, want 5", got)
	}
}

func TestReadRefusesOtherFiles(t *testing.T) {
	if _, err := Read(write(t, "HRACCESS10", []byte{1, 2, 3, 4})); err == nil {
		t.Error("read something else as a map")
	}
	if _, err := Read(write(t, magic, []byte{1})); err == nil {
		t.Error("read half a map")
	}
	if m, err := Read(""); m != nil || err != nil {
		t.Errorf("no path gave %v, %v", m, err)
	}
}
