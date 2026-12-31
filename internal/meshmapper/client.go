// Package meshmapper keeps a copy of MeshMapper's measured coverage: what
// people heard, or didn't, while driving around a region.
package meshmapper

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"time"

	"hopreach/internal/buildinfo"
)

const (
	// DefaultURL is MeshMapper's coverage API.
	DefaultURL = "https://meshmapper.net/coverage.php"

	maxResponseBytes = 256 << 20
)

// errNotModified means the copy we hold is still current.
var errNotModified = errors.New("meshmapper: not modified")

// limitError means the key has run out of calls. RetryAfter is 0 when the
// server didn't say.
type limitError struct{ RetryAfter time.Duration }

func (e limitError) Error() string { return "meshmapper: request limit reached" }

type apiSquare struct {
	GridID     string   `json:"grid_id"`
	StatusMask int      `json:"status_mask"`
	Count      int      `json:"count"`
	SNR        *float64 `json:"snr"`
	Timestamp  *int64   `json:"timestamp"`
}

type apiResponse struct {
	Success     bool        `json:"success"`
	Region      string      `json:"region"`
	GridSize    GridSize    `json:"grid_size"`
	GeneratedAt int64       `json:"generated_at"`
	PointCount  int         `json:"point_count"`
	Squares     []apiSquare `json:"grid_squares"`
}

type client struct {
	url, key string
	http     *http.Client
}

// coverage makes one request. The caller counts it, whatever comes back.
func (c client) coverage(ctx context.Context, etag string) (*apiResponse, string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.url, nil)
	if err != nil {
		return nil, "", err
	}
	req.Header.Set("X-API-Key", c.key)
	req.Header.Set("User-Agent", "HopReach/"+buildinfo.Version)
	if etag != "" {
		req.Header.Set("If-None-Match", etag)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, "", err
	}
	defer resp.Body.Close()

	switch resp.StatusCode {
	case http.StatusOK:
	case http.StatusNotModified:
		return nil, etag, errNotModified
	case http.StatusTooManyRequests, http.StatusServiceUnavailable:
		secs, _ := strconv.Atoi(resp.Header.Get("Retry-After"))
		return nil, "", limitError{RetryAfter: time.Duration(secs) * time.Second}
	default:
		return nil, "", fmt.Errorf("meshmapper: HTTP %d", resp.StatusCode)
	}

	var r apiResponse
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxResponseBytes)).Decode(&r); err != nil {
		return nil, "", fmt.Errorf("meshmapper: reading response: %w", err)
	}
	if !r.Success || r.GridSize.Lat <= 0 || r.GridSize.Lon <= 0 {
		return nil, "", errors.New("meshmapper: response has no usable grid")
	}
	return &r, resp.Header.Get("ETag"), nil
}
