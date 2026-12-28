package planapi

import (
	"context"
	"fmt"
	"math"

	"hopreach/internal/propagation"
)

// maxAdvisedMastM is the tallest mast worth suggesting to a volunteer.
const maxAdvisedMastM = 30

// LinkQuestion asks how two places would hear each other.
type LinkQuestion struct {
	A Place `json:"a"`
	B Place `json:"b"`
}

// LinkAnswer is the predicted link. The model gives both ends the same radio,
// so the margin holds in both directions; real links can differ.
type LinkAnswer struct {
	DistanceKm float64 `json:"distance_km"`
	MarginDB   float64 `json:"margin_db"`
	Clear      bool    `json:"clear"`
	Worst      Worst   `json:"worst"`
	Ridges     int     `json:"ridges"`

	// MastNeededM is the lowest height, the same at both ends, that brings
	// the margin to zero. Null when no mast up to 30m would.
	MastNeededM *int `json:"mast_needed_m"`

	A       Place     `json:"a"`
	B       Place     `json:"b"`
	GroundM []float64 `json:"ground_m"` // evenly spaced from A to B
	Model   Model     `json:"model"`
}

// Worst is the point costing the link the most.
type Worst struct {
	Index      int     `json:"index"` // into ground_m
	FromAKm    float64 `json:"from_a_km"`
	ClearanceM float64 `json:"clearance_m"` // negative: this far above the line
	NeedM      float64 `json:"need_m"`      // clearance at which it stops mattering
}

// Model is what a caller needs to redo the sums at other mast heights.
type Model struct {
	FrequencyMHz float64 `json:"frequency_mhz"`
	BudgetDB     float64 `json:"budget_db"` // loss a link can take before its margin is zero
}

func modelOf(p propagation.Params) Model {
	return Model{
		FrequencyMHz: p.FrequencyMHz,
		BudgetDB:     p.TxPowerDBm + p.TxAntennaGainDB + p.RxAntennaGainDB - p.RxSensitivityDB - p.FadeMarginDB,
	}
}

func (h *Handler) link(_ context.Context, q LinkQuestion) (LinkAnswer, error) {
	if err := q.A.check("a"); err != nil {
		return LinkAnswer{}, err
	}
	if err := q.B.check("b"); err != nil {
		return LinkAnswer{}, err
	}
	p := h.cfg.Propagation
	switch d := q.A.kmTo(q.B); {
	case d > p.MaxRangeKm:
		return LinkAnswer{}, badRequest(fmt.Sprintf("those are %.0f km apart, the most this can check is %.0f km", d, p.MaxRangeKm))
	case d < 0.05:
		return LinkAnswer{}, badRequest("those are the same place")
	}

	grid, err := h.load(around([]Place{q.A, q.B}, 1))
	if err != nil {
		return LinkAnswer{}, err
	}
	defer grid.Close()

	g := propagation.SampleGround(grid, q.A.Lat, q.A.Lon, q.B.Lat, q.B.Lon)
	l := g.Evaluate(p, q.A.MastM, q.B.MastM)
	a := LinkAnswer{
		DistanceKm: round(g.DistanceKm, 3), MarginDB: round(l.MarginDB, 1), Clear: l.Clear(), Ridges: l.Ridges,
		Worst: Worst{
			Index: l.Worst.Index, FromAKm: round(l.Worst.DistanceKm, 2),
			ClearanceM: round(l.Worst.ClearanceM, 1), NeedM: round(l.Worst.NeedM, 1),
		},
		A: q.A, B: q.B, GroundM: roundAll(g.HeightM), Model: modelOf(p),
	}
	if m, ok := g.MastNeeded(p, 0, maxAdvisedMastM); ok {
		a.MastNeededM = &m
	}
	return a, nil
}

func round(v float64, places int) float64 {
	f := math.Pow(10, float64(places))
	return math.Round(v*f) / f
}

func roundAll(in []float64) []float64 {
	out := make([]float64, len(in))
	for i, v := range in {
		out[i] = round(v, 1)
	}
	return out
}
