package planapi

import (
	"bufio"
	"compress/gzip"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
)

// accessMagic starts an access map file: gzip, then this, then the header
// below, then a byte per cell from the north-west corner.
const accessMagic = "HRACCESS1"

// What one cell of an access map holds.
const (
	accessRoad     = 1 << iota // a public road
	accessTrack                // a track or service road
	accessPath                 // a footpath only
	accessBuilding             // any building, so perhaps power
	accessWood
	accessMast // a mast or tower
)

// Access is what's near a spot, for judging how practical it is. Distances
// are in metres, and nil when there's nothing within accessReachM.
type Access struct {
	RoadM     *int `json:"road_m"`
	TrackM    *int `json:"track_m"`
	PathM     *int `json:"path_m"`
	BuildingM *int `json:"building_m"`
	MastM     *int `json:"mast_m"`
	Wood      bool `json:"wood"`
}

const accessReachM = 1500

// accessMap says what is on the ground, in cells of about 100m.
type accessMap struct {
	head  accessHeader
	cells []byte
}

type accessHeader struct {
	South, North, West, East float64
	Width, Height            uint32
}

func readAccessMap(path string) (*accessMap, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	z, err := gzip.NewReader(bufio.NewReader(f))
	if err != nil {
		return nil, fmt.Errorf("access map: %w", err)
	}
	magic := make([]byte, len(accessMagic))
	if _, err := io.ReadFull(z, magic); err != nil || string(magic) != accessMagic {
		return nil, errors.New("access map: not an access map file")
	}
	var m accessMap
	if err := binary.Read(z, binary.LittleEndian, &m.head); err != nil {
		return nil, fmt.Errorf("access map: %w", err)
	}
	const mostCells = 200_000_000
	n := uint64(m.head.Width) * uint64(m.head.Height)
	if n == 0 || n > mostCells || !(m.head.North > m.head.South) || !(m.head.East > m.head.West) {
		return nil, errors.New("access map: impossible size")
	}
	m.cells = make([]byte, n)
	if _, err := io.ReadFull(z, m.cells); err != nil {
		return nil, fmt.Errorf("access map: %w", err)
	}
	return &m, nil
}

// near looks around a spot. nil when there is no map of that area.
func (m *accessMap) near(lat, lon float64) *Access {
	if m == nil || lat <= m.head.South || lat >= m.head.North || lon <= m.head.West || lon >= m.head.East {
		return nil
	}
	w, h := int(m.head.Width), int(m.head.Height)
	cellLat := (m.head.North - m.head.South) / float64(h)
	cellLon := (m.head.East - m.head.West) / float64(w)
	x, y := int((lon-m.head.West)/cellLon), int((m.head.North-lat)/cellLat)
	stepX, stepY := cellLon*kmPerDegLon(lat)*1000, cellLat*kmPerDegLat*1000

	a := &Access{Wood: m.cells[y*w+x]&accessWood != 0}
	kinds := []struct {
		bit byte
		to  **int
	}{{accessRoad, &a.RoadM}, {accessTrack, &a.TrackM}, {accessPath, &a.PathM}, {accessBuilding, &a.BuildingM}, {accessMast, &a.MastM}}
	rx, ry := int(accessReachM/stepX), int(accessReachM/stepY)
	for cy := max(0, y-ry); cy <= min(h-1, y+ry); cy++ {
		for cx := max(0, x-rx); cx <= min(w-1, x+rx); cx++ {
			c := m.cells[cy*w+cx]
			if c == 0 {
				continue
			}
			d := int(math.Hypot(float64(cx-x)*stepX, float64(cy-y)*stepY))
			for _, k := range kinds {
				if c&k.bit != 0 && d <= accessReachM && (*k.to == nil || d < **k.to) {
					*k.to = &d
				}
			}
		}
	}
	return a
}

// effortDB is how much signal a spot's awkwardness is worth when choosing
// between spots: a far-off hilltop has to be that much better to win.
func (a *Access) effortDB() float64 {
	if a == nil {
		return 0
	}
	const farM = 2000 // stands for "further than we looked"
	drive := farM
	for _, m := range []*int{a.RoadM, a.TrackM} {
		if m != nil {
			drive = min(drive, *m)
		}
	}
	effort := math.Min(8, math.Max(0, float64(drive)-150)/200)
	if a.Wood {
		effort += 4
	}
	if a.MastM != nil && *a.MastM <= 200 || a.BuildingM != nil && *a.BuildingM <= 200 {
		effort -= 2
	}
	return effort
}
