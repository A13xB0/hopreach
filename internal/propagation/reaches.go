package propagation

import "math"

// Reaches reports whether PathMargin would be at least zero. It stops at the
// first point that rules the path out, so it is much faster when most paths
// are blocked.
func Reaches(grid Grid, p Params, txLat, txLon, txHeightM, rxLat, rxLon, distanceKm float64) bool {
	spareDB := marginDB(p, distanceKm, math.Inf(-1))
	if spareDB < 0 {
		return false
	}
	worstV := maxFresnelV(spareDB)
	rxHeightASL := grid.At(rxLat, rxLon) + p.RxHeightM
	distanceM := distanceKm * 1000
	twoOverWavelength := 2 * p.FrequencyMHz * 1e6 / speedOfLight
	samples := pathSamples(distanceKm)

	// The receiver is usually the low end, so what blocks it is usually near it.
	for i := samples - 1; i >= 1; i-- {
		frac := float64(i) / float64(samples)
		d1M := distanceM * frac
		d2M := distanceM - d1M
		ground := grid.At(txLat+(rxLat-txLat)*frac, txLon+(rxLon-txLon)*frac) + earthBulgeM(d1M, d2M)
		over := ground - (txHeightM + (rxHeightASL-txHeightM)*frac)
		if over*math.Sqrt(twoOverWavelength*(1/d1M+1/d2M)) > worstV {
			return false
		}
	}
	return true
}

// maxFresnelV is the largest diffraction parameter costing no more than
// lossDB: KnifeEdgeDiffractionDB the other way round.
func maxFresnelV(lossDB float64) float64 {
	x := math.Pow(10, (lossDB-6.9)/20)
	return math.Max(clearFresnelV, (x-1/x)/2+0.1)
}
