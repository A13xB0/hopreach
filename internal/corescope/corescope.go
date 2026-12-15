// Package corescope is a client for a CoreScope instance's public API:
// listing repeater nodes and fetching each one's observed reach data (used
// by internal/calibration).
package corescope

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"strconv"
	"sync"
	"time"
)

// pageLimit is the page size used when paginating GET /api/nodes.
const pageLimit = 500

// Node mirrors one entry of CoreScope's GET /api/nodes response.
type Node struct {
	PublicKey     string   `json:"public_key"`
	Name          *string  `json:"name"`
	Role          string   `json:"role"`
	Lat           *float64 `json:"lat"`
	Lon           *float64 `json:"lon"`
	LastHeard     *string  `json:"last_heard"`
	FirstSeen     *string  `json:"first_seen"`
	AdvertCount   *int     `json:"advert_count"`
	RelayCount1h  *int     `json:"relay_count_1h"`
	RelayCount24h *int     `json:"relay_count_24h"`
	HashSize      *int     `json:"hash_size"`
	DefaultScope  *string  `json:"default_scope"`
}

type nodesResponse struct {
	Nodes []Node `json:"nodes"`
	Total int    `json:"total"`
}

// ReachLink mirrors one entry of CoreScope's GET /api/nodes/:pubkey/reach
// "links" array — real observed relay-path evidence between two repeaters,
// not a prediction. Bottleneck is the weaker direction's observation
// count, which CoreScope itself already frames as "how sure are we this
// link is real and mutually usable" — used directly as a confidence weight
// by internal/calibration.
type ReachLink struct {
	Pubkey     string   `json:"pubkey"`
	Name       string   `json:"name"`
	Lat        *float64 `json:"lat"`
	Lon        *float64 `json:"lon"`
	Bottleneck int      `json:"bottleneck"`
	Bidir      bool     `json:"bidir"`
	WeHear     int      `json:"we_hear"`
	TheyHear   int      `json:"they_hear"`
}

type reachResponse struct {
	Links []ReachLink `json:"links"`
}

// Client talks to one CoreScope instance.
type Client struct {
	BaseURL string
	HTTP    *http.Client
}

// NewClient returns a Client for baseURL. A nil httpClient uses
// http.DefaultClient.
func NewClient(baseURL string, httpClient *http.Client) *Client {
	if httpClient == nil {
		httpClient = http.DefaultClient
	}
	return &Client{BaseURL: baseURL, HTTP: httpClient}
}

// FetchRepeaters fetches every role=repeater node, paginating as needed.
func (c *Client) FetchRepeaters(ctx context.Context) ([]Node, error) {
	var nodes []Node
	offset := 0
	for {
		url := fmt.Sprintf("%s/api/nodes?role=repeater&limit=%d&offset=%d", c.BaseURL, pageLimit, offset)
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
		if err != nil {
			return nil, fmt.Errorf("corescope: building request for %s: %w", url, err)
		}
		resp, err := c.HTTP.Do(req)
		if err != nil {
			return nil, fmt.Errorf("corescope: fetching %s: %w", url, err)
		}
		if resp.StatusCode != http.StatusOK {
			resp.Body.Close()
			return nil, fmt.Errorf("corescope: fetching %s: unexpected status %d", url, resp.StatusCode)
		}
		var page nodesResponse
		err = json.NewDecoder(resp.Body).Decode(&page)
		resp.Body.Close()
		if err != nil {
			return nil, fmt.Errorf("corescope: decoding response from %s: %w", url, err)
		}
		nodes = append(nodes, page.Nodes...)
		offset += len(page.Nodes)
		if len(page.Nodes) == 0 || offset >= page.Total {
			break
		}
	}
	return nodes, nil
}

// FetchReach fetches one node's observed reach data for the given lookback
// window (days). CoreScope sheds load with 429 while it is busy computing
// reach for other nodes; that is retried after a pause (Retry-After when
// given) rather than read as "no links", which is what starved calibration
// of nearly all its evidence when a run asked for every repeater at once.
func (c *Client) FetchReach(ctx context.Context, pubkey string, days int) ([]ReachLink, error) {
	url := fmt.Sprintf("%s/api/nodes/%s/reach?days=%d", c.BaseURL, pubkey, days)
	for attempt := 0; ; attempt++ {
		links, wait, err := c.fetchReachOnce(ctx, url, reachBackoff<<attempt)
		if wait == 0 || attempt >= reachRetries {
			return links, err
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(wait):
		}
	}
}

// reachRetries is how many times a 429 is retried, after reachBackoff,
// doubling, unless the server says how long to wait.
const reachRetries = 5

var reachBackoff = 5 * time.Second

// reachTimeout is the least time a reach request is given. Reach is
// CoreScope's slow path (14-26 s a node, one at a time, in December 2026),
// past the 30 s request timeout as soon as two are computing at once.
const reachTimeout = 2 * time.Minute

// fetchReachOnce is one request. wait is non-zero when the server asked
// for a pause (429) and the request should be tried again: its Retry-After
// in seconds when it sent one, else backoff.
func (c *Client) fetchReachOnce(ctx context.Context, url string, backoff time.Duration) (links []ReachLink, wait time.Duration, err error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, 0, fmt.Errorf("corescope: building request for %s: %w", url, err)
	}
	hc := http.DefaultClient
	if c.HTTP != nil {
		hc = c.HTTP
	}
	if hc.Timeout != 0 && hc.Timeout < reachTimeout {
		slow := *hc
		slow.Timeout = reachTimeout
		hc = &slow
	}
	resp, err := hc.Do(req)
	if err != nil {
		return nil, 0, err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusTooManyRequests {
		wait = backoff
		if secs, perr := strconv.Atoi(resp.Header.Get("Retry-After")); perr == nil && secs > 0 {
			wait = time.Duration(secs) * time.Second
		}
		return nil, wait, fmt.Errorf("status %d", resp.StatusCode)
	}
	if resp.StatusCode != http.StatusOK {
		return nil, 0, fmt.Errorf("status %d", resp.StatusCode)
	}
	var parsed reachResponse
	if err := json.NewDecoder(resp.Body).Decode(&parsed); err != nil {
		return nil, 0, err
	}
	return parsed.Links, 0, nil
}

// FetchAllReach fetches reach data for every node concurrently, keyed by
// public key. A node whose fetch fails is simply omitted — treated as "no
// evidence available" for calibration — rather than aborting the whole
// batch, consistent with this tool's graceful-degradation approach
// elsewhere. progress is called with (done, total) as each node resolves.
func FetchAllReach(ctx context.Context, c *Client, nodes []Node, days int, progress func(done, total int)) map[string][]ReachLink {
	results := make(map[string][]ReachLink, len(nodes))
	var mu sync.Mutex

	jobs := make(chan string, len(nodes))
	for _, n := range nodes {
		jobs <- n.PublicKey
	}
	close(jobs)

	var wg sync.WaitGroup
	const workers = 12
	done := 0
	total := len(nodes)
	for w := 0; w < workers; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for pubkey := range jobs {
				links, err := c.FetchReach(ctx, pubkey, days)
				mu.Lock()
				if err != nil {
					log.Printf("corescope: reach fetch failed for %s: %v", pubkey, err)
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
