// The ground a building pull covers: a patch around each repeater, merged
// where they overlap. MeshBench's environpatches.go, with the patch size
// tied to the walk's aperture rather than fixed.
package buildings

import (
	"math"

	"hopreach/internal/propagation"
)

// Patches is a box of patchKm around every point, overlapping boxes merged
// until none overlap. A national network's bounding box is mostly sea and
// empty hills; the towns that matter are the ones with repeaters in them.
func Patches(points [][2]float64, patchKm float64) []propagation.Bounds {
	boxes := make([]propagation.Bounds, 0, len(points))
	for _, p := range points {
		dLat := patchKm / 111.32
		dLon := patchKm / (111.32 * math.Cos(p[0]*math.Pi/180))
		boxes = append(boxes, propagation.Bounds{South: p[0] - dLat, North: p[0] + dLat, West: p[1] - dLon, East: p[1] + dLon})
	}
	return mergeBoxes(boxes)
}

// mergeBoxes merges overlapping boxes until none overlap.
func mergeBoxes(boxes []propagation.Bounds) []propagation.Bounds {
	// A merged box can newly overlap a third, so repeat until stable; the
	// count only shrinks, so it ends.
	for merged := true; merged; {
		merged = false
		for i := 0; i < len(boxes); i++ {
			for j := i + 1; j < len(boxes); j++ {
				if !overlaps(boxes[i], boxes[j]) {
					continue
				}
				boxes[i] = propagation.Bounds{
					South: math.Min(boxes[i].South, boxes[j].South), North: math.Max(boxes[i].North, boxes[j].North),
					West: math.Min(boxes[i].West, boxes[j].West), East: math.Max(boxes[i].East, boxes[j].East),
				}
				boxes = append(boxes[:j], boxes[j+1:]...)
				merged = true
				j--
			}
		}
	}
	return boxes
}

// AreaKm2 is the summed area of boxes.
func AreaKm2(boxes []propagation.Bounds) float64 {
	var a float64
	for _, b := range boxes {
		midLat := (b.South + b.North) / 2
		a += (b.North - b.South) * 111.32 * (b.East - b.West) * 111.32 * math.Cos(midLat*math.Pi/180)
	}
	return a
}
