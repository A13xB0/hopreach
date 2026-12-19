package meshsource

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"hopreach/internal/corescope"
)

// A CoreScope that, like the real one, computes two uncached reach reports at
// once and sheds the rest with 429 + Retry-After: every node must still come
// back, and no more than reachWorkers requests may be in flight.
func TestFetchAllReachRetriesBusyAnswers(t *testing.T) {
	var inflight, peak atomic.Int64
	var mu sync.Mutex
	busy := map[string]int{} // each node answers 429 twice before its links

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := inflight.Add(1)
		defer inflight.Add(-1)
		for {
			p := peak.Load()
			if n <= p || peak.CompareAndSwap(p, n) {
				break
			}
		}
		key := strings.TrimSuffix(strings.TrimPrefix(r.URL.Path, "/api/nodes/"), "/reach")
		mu.Lock()
		busy[key]++
		tries := busy[key]
		mu.Unlock()
		if tries <= 2 {
			w.Header().Set("Retry-After", "0") // 0: use the default wait, kept short below
			w.WriteHeader(http.StatusTooManyRequests)
			return
		}
		fmt.Fprintf(w, `{"links":[{"pubkey":"%s-peer","name":"peer","lat":56,"lon":-3}]}`, key)
	}))
	defer srv.Close()

	src := NewCoreScopeSource(corescope.NewClient(srv.URL, srv.Client()))
	var nodes []Node
	for i := 0; i < 7; i++ {
		nodes = append(nodes, Node{PublicKey: fmt.Sprintf("node%d", i)})
	}

	got := FetchAllReach(context.Background(), src, nodes, 7, nil)

	if len(got) != len(nodes) {
		t.Fatalf("reach for %d of %d nodes; busy answers were dropped instead of retried", len(got), len(nodes))
	}
	for _, n := range nodes {
		if l := got[n.PublicKey]; len(l) != 1 || l[0].PublicKey != n.PublicKey+"-peer" {
			t.Errorf("%s: links %+v", n.PublicKey, l)
		}
	}
	if p := peak.Load(); p > reachWorkers {
		t.Errorf("%d requests in flight at once, want at most %d", p, reachWorkers)
	}
}

// Any other failure is not retried: a 404 is asked once and the node omitted.
func TestFetchAllReachDoesNotRetryOtherErrors(t *testing.T) {
	var calls atomic.Int64
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		w.WriteHeader(http.StatusNotFound)
	}))
	defer srv.Close()

	src := NewCoreScopeSource(corescope.NewClient(srv.URL, srv.Client()))
	got := FetchAllReach(context.Background(), src, []Node{{PublicKey: "gone"}}, 7, nil)
	if len(got) != 0 || calls.Load() != 1 {
		t.Fatalf("got %d results from %d calls, want 0 from 1", len(got), calls.Load())
	}
}
