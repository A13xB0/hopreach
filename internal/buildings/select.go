// Which buildings one coverage pass needs.
package buildings

import (
	"math"

	"hopreach/internal/propagation"
)

// apertureKm is propagation's rooftop aperture: buildings further than this
// from both ends of a path cost it nothing unless they are tall.
const apertureKm = 3

// Select keeps the buildings a pass over bounds can be charged for: those
// within the aperture of a receiver point (bounds, padded), those within the
// aperture of a site that can reach bounds, and tall ones anywhere a path
// can run. Every backend prices the same selection, so a pass gives the same
// answer whether it runs on CPU, a local GPU or a remote worker.
func Select(blds []Building, bounds propagation.Bounds, sites []propagation.Site, rangeKm float64) []Building {
	near := pad(bounds, apertureKm)
	reach := pad(bounds, rangeKm)
	var siteBoxes []propagation.Bounds
	for _, s := range sites {
		if s.Lat >= reach.South && s.Lat <= reach.North && s.Lon >= reach.West && s.Lon <= reach.East {
			siteBoxes = append(siteBoxes, pad(propagation.Bounds{South: s.Lat, North: s.Lat, West: s.Lon, East: s.Lon}, apertureKm))
		}
	}
	siteBoxes = mergeBoxes(siteBoxes)
	var out []Building
	for _, b := range blds {
		bb := b.bbox()
		keep := overlaps(bb, near) || (b.HeightM >= propagation.TallBuildingM && overlaps(bb, reach))
		for i := 0; !keep && i < len(siteBoxes); i++ {
			keep = overlaps(bb, siteBoxes[i])
		}
		if keep {
			out = append(out, b)
		}
	}
	return out
}

func pad(b propagation.Bounds, km float64) propagation.Bounds {
	dLat := km / 110.574
	dLon := km / (111.320 * math.Max(0.01, math.Cos((b.South+b.North)/2*math.Pi/180)))
	return propagation.Bounds{South: b.South - dLat, North: b.North + dLat, West: b.West - dLon, East: b.East + dLon}
}
