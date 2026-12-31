package planapi

import (
	"fmt"
	"math"

	"hopreach/internal/propagation"
)

const (
	defaultMastM = 3.0
	maxMastM     = 100.0
)

// Place is somewhere an antenna is, or could be.
type Place struct {
	Lat   float64 `json:"lat"`
	Lon   float64 `json:"lon"`
	MastM float64 `json:"mast_m,omitempty"` // above ground; 0 means the default

	gainDB float64 // against the usual antenna, once worked out
}

// check fills in the default mast and rejects anything impossible.
func (p *Place) check(what string) error {
	// Web Mercator, which the terrain tiles use, stops at 85 degrees.
	if math.Abs(p.Lat) > 85 || math.Abs(p.Lon) > 180 || (p.Lat == 0 && p.Lon == 0) {
		return badRequest(what + " has no usable position")
	}
	if p.MastM == 0 {
		p.MastM = defaultMastM
	}
	if p.MastM < 0 || p.MastM > maxMastM {
		return badRequest(fmt.Sprintf("%s: mast_m must be between 0 and %.0f", what, maxMastM))
	}
	return nil
}

// offset is the place eastKm and northKm away. Its mast isn't carried over.
func (p Place) offset(eastKm, northKm float64) Place {
	return Place{Lat: p.Lat + northKm/kmPerDegLat, Lon: p.Lon + eastKm/kmPerDegLon(p.Lat)}
}

func (p Place) kmTo(q Place) float64 {
	return propagation.HaversineKm(p.Lat, p.Lon, q.Lat, q.Lon)
}
