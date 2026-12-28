package propagation

import "math"

// Ground is the terrain along a straight path, sampled at the same points
// PathMargin uses, so a link can be tried at other antenna heights without
// reading the elevation grid again.
type Ground struct {
	DistanceKm float64
	HeightM    []float64 // evenly spaced, both ends included
}

// Link is how a path performs at a given pair of antenna heights.
type Link struct {
	MarginDB float64
	Worst    Spot
	Ridges   int // separate stretches of ground above the direct line
}

// Spot is the point that costs a path the most signal.
type Spot struct {
	Index      int
	DistanceKm float64 // from the first end
	GroundM    float64
	LineM      float64 // direct line, lowered by the earth's curve
	ClearanceM float64 // LineM - GroundM; negative means blocked
	NeedM      float64 // clearance at which the obstruction stops mattering
}

// Clear reports whether nothing on the path costs any signal.
func (l Link) Clear() bool { return l.Worst.ClearanceM >= l.Worst.NeedM }

// clearFresnelV is the diffraction parameter at which loss reaches zero.
const clearFresnelV = -0.78

// ridgeGapKm is how far apart two blocked stretches must be to count twice.
const ridgeGapKm = 1.0

// SampleGround reads the terrain between two points.
func SampleGround(grid Grid, aLat, aLon, bLat, bLon float64) Ground {
	d := HaversineKm(aLat, aLon, bLat, bLon)
	n := pathSamples(d)
	h := make([]float64, n+1)
	for i := range h {
		f := float64(i) / float64(n)
		h[i] = grid.At(aLat+(bLat-aLat)*f, aLon+(bLon-aLon)*f)
	}
	return Ground{DistanceKm: d, HeightM: h}
}

// Evaluate gives the same margin as PathMargin for these antenna heights
// (metres above ground at each end), and says what decided it.
func (g Ground) Evaluate(p Params, aHeightM, bHeightM float64) Link {
	n := len(g.HeightM) - 1
	distanceM := g.DistanceKm * 1000
	wavelengthM := speedOfLight / (p.FrequencyMHz * 1e6)
	a, b := g.HeightM[0]+aHeightM, g.HeightM[n]+bHeightM

	link := Link{}
	maxV, lastBlockedKm := math.Inf(-1), math.Inf(-1)
	for i := 1; i < n; i++ {
		frac := float64(i) / float64(n)
		d1M := distanceM * frac
		d2M := distanceM - d1M
		line := a + (b-a)*frac - earthBulgeM(d1M, d2M)
		perMetre := math.Sqrt((2 / wavelengthM) * (1/d1M + 1/d2M))
		over := g.HeightM[i] - line

		if over > 0 {
			km := d1M / 1000
			if km-lastBlockedKm > ridgeGapKm {
				link.Ridges++
			}
			lastBlockedKm = km
		}
		if v := over * perMetre; v > maxV {
			maxV = v
			link.Worst = Spot{
				Index: i, DistanceKm: d1M / 1000, GroundM: g.HeightM[i],
				LineM: line, ClearanceM: -over, NeedM: -clearFresnelV / perMetre,
			}
		}
	}
	link.MarginDB = marginDB(p, g.DistanceKm, maxV)
	return link
}

// MastNeeded is the lowest whole-metre height, the same at both ends, that
// gives at least wantDB of margin. ok is false when maxM isn't enough.
func (g Ground) MastNeeded(p Params, wantDB float64, maxM int) (heightM int, ok bool) {
	for h := 1; h <= maxM; h++ {
		if g.Evaluate(p, float64(h), float64(h)).MarginDB >= wantDB {
			return h, true
		}
	}
	return 0, false
}
