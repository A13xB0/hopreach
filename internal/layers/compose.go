package layers

import (
	"math"
	"os"
	"runtime"
	"sync"

	"hopreach/internal/compute"
)

// maxComposers limits how many bands are in memory at once.
const maxComposers = 4

// Compose lays the layers over each other, keeping the strongest margin at each
// pixel of frame, and shrinks the result by factor. frame must be a multiple of
// factor each way.
func (s Store) Compose(keys []Key, frame Window, factor int) ([]float32, error) {
	open := make([]*layer, len(keys))
	for i, k := range keys {
		l, err := s.open(k)
		if err != nil {
			return nil, err
		}
		open[i] = l
	}
	outCols, outRows := frame.Cols/factor, frame.Rows/factor
	out := make([]float32, outCols*outRows)

	bandRows := blockRows * factor
	bands := make(chan int, frame.Rows/bandRows+1)
	for row := 0; row < frame.Rows; row += bandRows {
		bands <- row
	}
	close(bands)
	var wg sync.WaitGroup
	errs := make(chan error, maxComposers)
	for range min(maxComposers, runtime.NumCPU()) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for row := range bands {
				band := Window{Col: frame.Col, Row: frame.Row + row, Cols: frame.Cols, Rows: min(bandRows, frame.Rows-row)}
				strongest, err := composeBand(open, band)
				if err != nil {
					errs <- err
					return
				}
				small, _, _ := compute.DownsampleMargins(strongest, band.Cols, band.Rows, factor)
				copy(out[row/factor*outCols:], small)
			}
		}()
	}
	wg.Wait()
	close(errs)
	return out, <-errs
}

func composeBand(open []*layer, band Window) ([]float32, error) {
	out := make([]float32, band.Cols*band.Rows)
	for i := range out {
		out[i] = float32(math.NaN())
	}
	for _, l := range open {
		if err := l.addTo(out, band); err != nil {
			return nil, err
		}
	}
	return out, nil
}

// addTo raises each pixel of band that this layer covers more strongly.
func (l *layer) addTo(out []float32, band Window) error {
	top, bottom := max(l.Row, band.Row), min(l.Row+l.Rows, band.Row+band.Rows)
	left, right := max(l.Col, band.Col), min(l.Col+l.Cols, band.Col+band.Cols)
	if top >= bottom || left >= right {
		return nil
	}
	f, err := os.Open(l.path)
	if err != nil {
		return err
	}
	defer f.Close()
	for b := (top - l.Row) / blockRows; b <= (bottom-1-l.Row)/blockRows; b++ {
		values, err := l.block(f, b)
		if err != nil {
			return err
		}
		first := l.Row + b*blockRows
		for row := max(top, first); row < min(bottom, first+blockRows); row++ {
			from := values[(row-first)*l.Cols+left-l.Col : (row-first)*l.Cols+right-l.Col]
			to := out[(row-band.Row)*band.Cols+left-band.Col:]
			for i, v := range from {
				if v == noCoverage {
					continue
				}
				if m := float32(v) / perDB; !(to[i] >= m) { // true for NaN too
					to[i] = m
				}
			}
		}
	}
	return nil
}
