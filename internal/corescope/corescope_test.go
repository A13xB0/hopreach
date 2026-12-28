package corescope

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
)

// CoreScope's "total" is the size of the page it sent, not of the whole list.
func TestFetchNodesReadsEveryPage(t *testing.T) {
	const have = 1100
	for _, tc := range []struct {
		name    string
		have    int
		hasMore bool // whether this version says if there's more
	}{
		{"says when there's more", have, true},
		{"doesn't say", have, false},
		{"exactly one full page", pageLimit, false},
		{"nothing at all", 0, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
				offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
				nodes := []map[string]any{}
				for i := offset; i < min(offset+limit, tc.have); i++ {
					nodes = append(nodes, map[string]any{"public_key": fmt.Sprint(i), "role": "repeater"})
				}
				page := map[string]any{"nodes": nodes, "total": len(nodes)}
				if tc.hasMore {
					page["has_more"] = offset+len(nodes) < tc.have
				}
				_ = json.NewEncoder(w).Encode(page)
			}))
			defer srv.Close()

			c := NewClient(srv.URL, srv.Client())
			for what, fetch := range map[string]func(context.Context) ([]Node, error){
				"FetchRepeaters": c.FetchRepeaters, "FetchAllNodes": c.FetchAllNodes,
			} {
				got, err := fetch(context.Background())
				if err != nil {
					t.Fatalf("%s: %v", what, err)
				}
				seen := map[string]bool{}
				for _, n := range got {
					seen[n.PublicKey] = true
				}
				if len(got) != tc.have || len(seen) != tc.have {
					t.Errorf("%s: %d nodes, %d different, want %d", what, len(got), len(seen), tc.have)
				}
			}
		})
	}
}
