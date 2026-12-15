package corescope

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestFetchReachRetriesTooManyRequests(t *testing.T) {
	defer func(b time.Duration) { reachBackoff = b }(reachBackoff)
	reachBackoff = time.Millisecond
	calls := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if calls < 3 {
			w.WriteHeader(http.StatusTooManyRequests)
			return
		}
		_, _ = w.Write([]byte(`{"links":[{"pubkey":"ab","bottleneck":4,"bidir":true}]}`))
	}))
	defer srv.Close()
	c := &Client{BaseURL: srv.URL, HTTP: srv.Client()}
	links, err := c.FetchReach(context.Background(), "ff", 14)
	if err != nil || len(links) != 1 || calls != 3 {
		t.Fatalf("links %v err %v after %d calls, want 1 link after 3", links, err, calls)
	}
}

func TestFetchReachGivesUpAfterRetries(t *testing.T) {
	defer func(b time.Duration) { reachBackoff = b }(reachBackoff)
	reachBackoff = time.Millisecond
	calls := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		w.WriteHeader(http.StatusTooManyRequests)
	}))
	defer srv.Close()
	c := &Client{BaseURL: srv.URL, HTTP: srv.Client()}
	if _, err := c.FetchReach(context.Background(), "ff", 14); err == nil || calls != reachRetries+1 {
		t.Fatalf("err %v after %d calls, want an error after %d", err, calls, reachRetries+1)
	}
}

func TestFetchReachDoesNotRetryOtherErrors(t *testing.T) {
	calls := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer srv.Close()
	c := &Client{BaseURL: srv.URL, HTTP: srv.Client()}
	if _, err := c.FetchReach(context.Background(), "ff", 14); err == nil || calls != 1 {
		t.Fatalf("err %v after %d calls, want an error after 1", err, calls)
	}
}
