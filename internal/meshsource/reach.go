package meshsource

import (
	"context"
	"errors"
	"log"
	"sync"
	"time"
)

// reachWorkers bounds the fan-out. Reach is one request per node and a real
// mesh has hundreds, but it is someone else's server: CoreScope computes at
// most two uncached reach reports at once and answers the rest 429, so asking
// for more in parallel only turns them into failures. Two keeps it busy.
const reachWorkers = 2

// reachAttempts and the waits bound how long one node's reach is retried when
// the server says it is busy (429/503). A node still busy after that is
// omitted, as any other failure is.
const (
	reachAttempts    = 6
	reachDefaultWait = 2 * time.Second
	reachMaxWait     = 30 * time.Second
)

// retryAfter is what a backend's error offers when the request is worth
// repeating later; corescope.StatusError has it.
type retryAfter interface {
	RetryAfter() (time.Duration, bool)
}

// fetchReach asks once, and again after the server's suggested wait while it
// answers busy.
func fetchReach(ctx context.Context, src Source, pubkey string, days int) ([]ReachLink, error) {
	for attempt := 1; ; attempt++ {
		links, err := src.FetchReach(ctx, pubkey, days)
		var ra retryAfter
		if err == nil || attempt >= reachAttempts || !errors.As(err, &ra) {
			return links, err
		}
		wait, ok := ra.RetryAfter()
		if !ok {
			return links, err
		}
		if wait <= 0 {
			wait = reachDefaultWait * time.Duration(attempt)
		}
		if wait > reachMaxWait {
			wait = reachMaxWait
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(wait):
		}
	}
}

// FetchAllReach fetches observed links for every node, concurrently.
//
// Backend-agnostic on purpose: it used to be corescope.FetchAllReach, taking
// a *corescope.Client, which is what tied the render pipeline to one backend.
// Nothing about "ask for each node's reach in parallel" is CoreScope-specific.
//
// A node whose fetch fails is logged and omitted rather than failing the run:
// reach feeds calibration, which is an enrichment, and one unreachable node
// should not cost the whole render.
func FetchAllReach(
	ctx context.Context, src Source, nodes []Node, days int, progress func(done, total int),
) map[string][]ReachLink {
	results := make(map[string][]ReachLink, len(nodes))
	var mu sync.Mutex

	jobs := make(chan string, len(nodes))
	for _, n := range nodes {
		jobs <- n.PublicKey
	}
	close(jobs)

	var wg sync.WaitGroup
	done := 0
	total := len(nodes)
	for w := 0; w < reachWorkers; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for pubkey := range jobs {
				links, err := fetchReach(ctx, src, pubkey, days)
				mu.Lock()
				if err != nil {
					log.Printf("%s: reach fetch failed for %s: %v", src.Name(), pubkey, err)
				} else {
					results[pubkey] = links
				}
				done++
				if progress != nil {
					progress(done, total)
				}
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	return results
}
