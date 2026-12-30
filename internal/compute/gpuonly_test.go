package compute

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"hopreach/internal/demgrid"
	"hopreach/internal/propagation"
)

// brokerFailing is a broker whose first few jobs fail.
func brokerFailing(t *testing.T, times int, result []byte) (addr string, asked *int) {
	t.Helper()
	asked = new(int)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/gpu/submit" {
			http.NotFound(w, r)
			return
		}
		if *asked++; *asked <= times {
			http.Error(w, `{"error":"worker disconnected"}`, http.StatusBadGateway)
			return
		}
		w.Write(result)
	}))
	t.Cleanup(srv.Close)
	return strings.TrimPrefix(srv.URL, "http://"), asked
}

func TestGPUOnlyNeverUsesTheCPU(t *testing.T) {
	defer func(d time.Duration) { remoteRetryWait = d }(remoteRetryWait)
	remoteRetryWait = time.Millisecond

	job := LayerJob{Site: propagation.Site{Lat: 56, Lon: -4, TxHeightM: 10}, Bounds: propagation.Bounds{South: 55.99, North: 56.01, West: -4.01, East: -3.99}, Cols: 2, Rows: 2, RangeKm: 1, Zoom: 11}

	addr, asked := brokerFailing(t, 1000, nil)
	e := New()
	e.SetRemote(addr, "")
	e.SetGPUOnly(true)
	if _, _, err := e.Layer(job); !errors.Is(err, ErrNoGPU) {
		t.Errorf("Layer: %v, want ErrNoGPU", err)
	}
	if *asked != remoteTries {
		t.Errorf("asked the GPU %d times, want %d", *asked, remoteTries)
	}
	grid := &demgrid.Grid{Zoom: 11}
	if _, err := e.Margins(grid, []propagation.Site{job.Site}, job.Bounds, 2, 2, 1, propagation.Params{}, nil); !errors.Is(err, ErrNoGPU) {
		t.Errorf("Margins: %v, want ErrNoGPU", err)
	}

	addr, _ = brokerFailing(t, 2, make([]byte, 2*2*4))
	e = New()
	e.SetRemote(addr, "")
	e.SetGPUOnly(true)
	if margins, _, err := e.Layer(job); err != nil || len(margins) != 4 {
		t.Errorf("a worker that came back: %d margins, %v; want 4", len(margins), err)
	}
}
