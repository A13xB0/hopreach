package meshmapper

import (
	"encoding/json"
	"fmt"
	"math"
)

// GridSize is a square's size in degrees.
type GridSize struct {
	Lat float64 `json:"lat"`
	Lon float64 `json:"lon"`
}

// Predictions that aren't a margin.
const (
	PredictedNone    = -1 // the estimate has no coverage here
	PredictedUnknown = -2 // outside the estimate, or it hasn't been drawn
)

// Cell is one measured square. It is written as an array to keep the file small.
type Cell struct {
	Row, Col  int // south = Row*GridSize.Lat, west = Col*GridSize.Lon
	Mask      int // MeshMapper's type bits: every kind of result seen here
	Count     int
	SNR       *float64
	Seen      int64 // Unix seconds of the best result
	Predicted int   // dB of margin in our estimate, or one of the values above
}

// Result is the best that has come of testing a square.
type Result int

const (
	Failed Result = iota
	Partly        // heard one way only
	Worked
)

// Result reads the mask the way public/measured.js does.
func (c Cell) Result() Result {
	const bidir, tx, rx, disc, dead = 1, 2, 4, 8, 16
	switch {
	case c.Mask&(bidir|disc) != 0:
		return Worked
	case c.Mask&(tx|rx|dead) != 0:
		return Partly
	}
	return Failed
}

// MarshalJSON writes [row, col, mask, count, snr, seen, predicted].
func (c Cell) MarshalJSON() ([]byte, error) {
	return json.Marshal([]any{c.Row, c.Col, c.Mask, c.Count, c.SNR, c.Seen, c.Predicted})
}

// UnmarshalJSON reads what MarshalJSON wrote.
func (c *Cell) UnmarshalJSON(b []byte) error {
	return json.Unmarshal(b, &[]any{&c.Row, &c.Col, &c.Mask, &c.Count, &c.SNR, &c.Seen, &c.Predicted})
}

// Measured is the file the map reads.
type Measured struct {
	Source      string   `json:"source"`
	Region      string   `json:"region"`
	GeneratedAt int64    `json:"generated_at"`
	Pings       int      `json:"pings"`
	Grid        GridSize `json:"grid"`
	Cells       []Cell   `json:"cells"`
}

func fromAPI(r *apiResponse) (*Measured, error) {
	m := &Measured{Source: "MeshMapper", Region: r.Region, GeneratedAt: r.GeneratedAt, Pings: r.PointCount, Grid: r.GridSize,
		Cells: make([]Cell, 0, len(r.Squares))}
	for _, s := range r.Squares {
		c := Cell{Mask: s.StatusMask, Count: s.Count, SNR: s.SNR, Predicted: PredictedUnknown}
		if n, err := fmt.Sscanf(s.GridID, "%d_%d", &c.Row, &c.Col); n != 2 || err != nil {
			return nil, fmt.Errorf("meshmapper: unexpected grid_id %q", s.GridID)
		}
		if s.Timestamp != nil {
			c.Seen = *s.Timestamp
			if c.Seen > 2e10 { // some regions store milliseconds
				c.Seen /= 1000
			}
		}
		if c.SNR != nil {
			v := math.Round(*c.SNR*10) / 10
			c.SNR = &v
		}
		m.Cells = append(m.Cells, c)
	}
	return m, nil
}
