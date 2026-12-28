package planapi

import (
	"context"
	"fmt"
	"math"

	"hopreach/internal/propagation"
)

const (
	maxOutline  = 80
	maxHomes    = 20000
	maxAcrossKm = 130.0
	maxSpareDB  = 30.0
)

// Area is the ground a plan is judged on, and where people live in it.
type Area struct {
	Outline []LatLon     `json:"outline,omitempty"`  // in order, either way round
	Homes   [][3]float64 `json:"homes,omitempty"`    // lat, lon, how many
	SpareDB float64      `json:"spare_db,omitempty"` // count ground as covered only with this much to spare
}

// LatLon is a corner of an outline.
type LatLon [2]float64

// Reach is how much of an area is covered.
type Reach struct {
	Km2   float64 `json:"km2"`
	Homes float64 `json:"homes"`
}

// Progress is an area's cover now, and after each new site is added in turn.
type Progress struct {
	Total  Reach   `json:"total"`
	Before Reach   `json:"before"`
	Faint  Reach   `json:"faint"` // now, with no signal to spare
	Steps  []Reach `json:"steps"`
}

func (a *Area) check() error {
	if err := a.checkSpare(); err != nil {
		return err
	}
	if len(a.Outline) < 3 || len(a.Outline) > maxOutline {
		return badRequest(fmt.Sprintf("an outline needs between 3 and %d points", maxOutline))
	}
	if len(a.Homes) > maxHomes {
		return badRequest(fmt.Sprintf("too many homes, the most is %d places", maxHomes))
	}
	corners := a.corners()
	for i := range corners {
		if err := corners[i].check(fmt.Sprintf("outline point %d", i+1)); err != nil {
			return err
		}
	}
	mid, km := a.circle()
	if km*2 > maxAcrossKm {
		return badRequest(fmt.Sprintf("that area is about %.0f km across, too big for one plan: split it up", km*2))
	}
	if !a.hasGround(mid, km) {
		return badRequest("that outline has nothing inside it")
	}
	return nil
}

func (a *Area) checkSpare() error {
	if a.SpareDB < 0 || a.SpareDB > maxSpareDB {
		return badRequest(fmt.Sprintf("spare_db must be between 0 and %.0f", maxSpareDB))
	}
	return nil
}

// toHear is p for someone on the ground, who needs the spare signal. Links
// between repeaters don't.
func (a *Area) toHear(p propagation.Params) propagation.Params {
	p.FadeMarginDB += a.SpareDB
	return p
}

func (a *Area) corners() []Place {
	out := make([]Place, len(a.Outline))
	for i, c := range a.Outline {
		out[i] = Place{Lat: c[0], Lon: c[1]}
	}
	return out
}

// circle is the middle of the area and how far its furthest corner is.
func (a *Area) circle() (Place, float64) {
	b := around(a.corners(), 0)
	mid, km := Place{Lat: (b.South + b.North) / 2, Lon: (b.West + b.East) / 2}, 0.0
	for _, c := range a.corners() {
		km = math.Max(km, mid.kmTo(c))
	}
	return mid, km
}

func (a *Area) hasGround(mid Place, km float64) bool {
	const tries = 40
	for i := range tries * tries {
		x, y := float64(i%tries)/tries*2-1, float64(i/tries)/tries*2-1
		if a.has(mid.offset(x*km, y*km)) {
			return true
		}
	}
	return false
}

// has reports whether a place is inside the outline, by counting the edges
// between it and the far east.
func (a *Area) has(p Place) bool {
	in := false
	last := a.Outline[len(a.Outline)-1]
	for _, c := range a.Outline {
		if (c[0] > p.Lat) != (last[0] > p.Lat) && p.Lon < c[1]+(p.Lat-c[0])/(last[0]-c[0])*(last[1]-c[1]) {
			in = !in
		}
		last = c
	}
	return in
}

// tally counts cover inside an area, on a raster.
type tally struct {
	r     *raster
	land  cells
	homes []float64 // per cell
}

func (a *Area) tally(r *raster) *tally {
	t := &tally{r: r, land: make(cells, len(r.ground)), homes: make([]float64, len(r.ground))}
	for i := range t.land {
		lat, lon := r.centre(i%r.w, i/r.w)
		t.land[i] = r.land(i) && a.has(Place{Lat: lat, Lon: lon})
	}
	for _, h := range a.Homes {
		if i, ok := r.cellAt(h[0], h[1]); ok {
			t.homes[i] += h[2]
		}
	}
	return t
}

// of is how much of the area is in c, or all of it when c is nil.
func (t *tally) of(c cells) Reach {
	var out Reach
	for i := range t.land {
		if c != nil && !c[i] {
			continue
		}
		if t.land[i] {
			out.Km2 += t.r.cellKm2
		}
		out.Homes += t.homes[i]
	}
	return Reach{Km2: round(out.Km2, 1), Homes: round(out.Homes, 0)}
}

// start is the area's cover before anything is added. p asks for no spare.
func (a *Area) start(ctx context.Context, in *tally, grid propagation.Grid, p propagation.Params, near []Place, now cells) (*Progress, error) {
	faint := now
	if a.SpareDB > 0 {
		var err error
		if faint, err = in.r.covered(ctx, grid, p, near); err != nil {
			return nil, err
		}
	}
	return &Progress{Total: in.of(nil), Before: in.of(now), Faint: in.of(faint), Steps: []Reach{}}, nil
}

// cellAt is the cell a position is in.
func (r *raster) cellAt(lat, lon float64) (int, bool) {
	x := int(math.Floor((lon - r.b.West) / (r.b.East - r.b.West) * float64(r.w)))
	y := int(math.Floor((r.b.North - lat) / (r.b.North - r.b.South) * float64(r.h)))
	return y*r.w + x, x >= 0 && y >= 0 && x < r.w && y < r.h
}
