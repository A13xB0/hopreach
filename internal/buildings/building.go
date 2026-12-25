// Package buildings supplies the optional building layer: footprints from
// OpenStreetMap around the repeaters, their heights and wall materials, the
// raster the propagation walk reads (see propagation.ClutterGrid), and the
// tiles the map draws them from.
//
// Heights and materials follow MeshBench's internal/rf/environ, so both
// tools read the same OSM building as the same obstacle: an explicit height
// tag, else three metres a level, else a stated 6 m default; a material tag,
// else one inferred from the building's type, else UNKNOWN. Where each came
// from is kept, because "this building is 6 m" and "we assumed 6 m" are not
// the same claim.
package buildings

import (
	"strconv"
	"strings"

	"hopreach/internal/propagation"
)

// Building is one footprint with its height and wall material.
type Building struct {
	// Footprint is lat/lon vertices of the outer ring, closed implicitly.
	Footprint [][2]float64 `json:"fp"`
	// HeightM is above the ground it stands on.
	HeightM float64 `json:"h"`
	// HeightSource is "tag", "levels" or "default".
	HeightSource string `json:"hs"`
	// Material is a propagation.Material* code.
	Material int `json:"m"`
}

// defaultHeightM is what a building with neither height nor levels is
// taken to be: MeshBench's envgen default, a two-storey house.
const defaultHeightM = 6

// FromOSMTags builds a Building from a way's geometry (lat/lon) and tags.
func FromOSMTags(ring [][2]float64, tags map[string]string) Building {
	b := Building{Footprint: ring}
	switch {
	case parseMetres(tags["height"]) > 0:
		b.HeightM, b.HeightSource = parseMetres(tags["height"]), "tag"
	case parseMetres(tags["building:levels"]) > 0:
		b.HeightM, b.HeightSource = 3*parseMetres(tags["building:levels"]), "levels"
	default:
		b.HeightM, b.HeightSource = defaultHeightM, "default"
	}
	b.Material = inferMaterial(tags["building:material"], tags["building"])
	return b
}

// parseMetres reads an OSM length: "12", "12.5", "12 m". Feet and other
// units are rare enough in the UK to read as absent rather than guessed.
func parseMetres(s string) float64 {
	s = strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(s), "m"))
	f, err := strconv.ParseFloat(s, 64)
	if err != nil || f < 0 {
		return 0
	}
	return f
}

// inferMaterial is MeshBench's InferMaterial: an explicit tag first, then
// the building's classification, then the UK regional default for houses.
func inferMaterial(tag, buildingType string) int {
	switch strings.ToLower(strings.TrimSpace(tag)) {
	case "brick":
		return propagation.MaterialBrick
	case "concrete", "reinforced_concrete":
		return propagation.MaterialConcrete
	case "stone", "sandstone", "granite", "masonry":
		return propagation.MaterialStone
	case "wood", "timber", "timber_framing":
		return propagation.MaterialTimber
	case "metal", "steel", "corrugated_metal", "tin":
		return propagation.MaterialMetal
	case "glass":
		return propagation.MaterialGlass
	case "plaster", "vinyl", "plastic":
		return propagation.MaterialLightweight
	}
	switch strings.ToLower(buildingType) {
	case "industrial", "warehouse":
		return propagation.MaterialMetal
	case "commercial", "retail", "office":
		return propagation.MaterialConcrete
	case "church", "cathedral", "castle", "ruins":
		return propagation.MaterialStone
	case "residential", "house", "detached", "semidetached_house", "terrace", "apartments":
		return propagation.MaterialBrick
	case "greenhouse":
		return propagation.MaterialGlass
	case "shed", "hut", "cabin":
		return propagation.MaterialTimber
	}
	return propagation.MaterialUnknown
}

// bbox is a footprint's extent.
func (b Building) bbox() propagation.Bounds {
	out := propagation.Bounds{South: 90, North: -90, West: 180, East: -180}
	for _, v := range b.Footprint {
		out.South = min(out.South, v[0])
		out.North = max(out.North, v[0])
		out.West = min(out.West, v[1])
		out.East = max(out.East, v[1])
	}
	return out
}

func overlaps(a, b propagation.Bounds) bool {
	return a.West <= b.East && b.West <= a.East && a.South <= b.North && b.South <= a.North
}
