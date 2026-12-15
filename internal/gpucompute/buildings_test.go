package gpucompute

import (
	"math"
	"strings"
	"testing"
)

// fixture returns cpu/terrain margins where every pixel changed by buildings.
func compareFixture(n int) (cpu, terrain []float32) {
	cpu, terrain = make([]float32, n), make([]float32, n)
	for i := range cpu {
		cpu[i] = 10 + float32(i%5)
		terrain[i] = cpu[i] + 20
	}
	return cpu, terrain
}

func TestCompareBuildingsAcceptsCellEdgeNoise(t *testing.T) {
	cpu, terrain := compareFixture(400)
	gpu := append([]float32(nil), cpu...)
	gpu[7] += 8 // one sample across a cell edge
	if err := compareBuildings(cpu, gpu, terrain); err != nil {
		t.Fatal(err)
	}
}

func TestCompareBuildingsRejectsOneSidedCoverage(t *testing.T) {
	cpu, terrain := compareFixture(400)
	gpu := append([]float32(nil), cpu...)
	for i := 0; i < 10; i++ { // 2.5% of pixels well inside coverage on CPU only
		gpu[i] = float32(math.NaN())
	}
	err := compareBuildings(cpu, gpu, terrain)
	if err == nil || !strings.Contains(err.Error(), "covered on one side") {
		t.Fatalf("err = %v, want a one-sided coverage rejection", err)
	}
}

func TestCompareBuildingsRejectsAShiftedModel(t *testing.T) {
	cpu, terrain := compareFixture(400)
	gpu := make([]float32, len(cpu))
	for i := range cpu {
		gpu[i] = cpu[i] - 3 // e.g. a constant changed in the shader
	}
	if err := compareBuildings(cpu, gpu, terrain); err == nil {
		t.Fatal("a 3 dB shift everywhere was accepted")
	}
}
