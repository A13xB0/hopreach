//go:build js && wasm

package main

import (
	"encoding/binary"
	"math"
	"syscall/js"

	"hopreach/internal/demgrid"
)

func elevFromJS(v js.Value) []float32 {
	buf := make([]byte, v.Get("length").Int())
	js.CopyBytesToGo(buf, v)
	out := make([]float32, len(buf)/4)
	for i := range out {
		out[i] = math.Float32frombits(binary.LittleEndian.Uint32(buf[i*4:]))
	}
	return out
}

func elevToJS(elev []float32) js.Value {
	buf := make([]byte, len(elev)*4)
	for i, e := range elev {
		binary.LittleEndian.PutUint32(buf[i*4:], math.Float32bits(e))
	}
	out := js.Global().Get("Uint8Array").New(len(buf))
	js.CopyBytesToJS(out, buf)
	return out
}

// jsSuspectParts(elevBytes, zoom) -> [{x, y, of, zoom}], the detailed tiles
// that would settle this tile's steep steps.
func jsSuspectParts(_ js.Value, args []js.Value) any {
	zoom := args[1].Int()
	out := []any{}
	for _, p := range demgrid.Suspects(elevFromJS(args[0]), zoom) {
		out = append(out, map[string]any{"x": p.X, "y": p.Y, "of": demgrid.Parts(zoom), "zoom": demgrid.FineZoom})
	}
	return out
}

// jsRepairTile(elevBytes, zoom, partX, partY, fineElevBytes) -> elevBytes
func jsRepairTile(_ js.Value, args []js.Value) any {
	elev := elevFromJS(args[0])
	demgrid.Repair(elev, args[1].Int(), demgrid.Part{X: args[2].Int(), Y: args[3].Int()}, elevFromJS(args[4]))
	return elevToJS(elev)
}
