package planapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"hopreach/internal/propagation"
)

// fakeGround is terrain made up by a function.
type fakeGround func(lat, lon float64) float64

func (f fakeGround) At(lat, lon float64) float64 { return f(lat, lon) }
func (fakeGround) Close() error                  { return nil }

func flat(float64, float64) float64 { return 50 }

// wall is flat ground with a 400m ridge running north-south at lon -3.
func wall(_, lon float64) float64 {
	if lon > -3.005 && lon < -2.995 {
		return 400
	}
	return 50
}

func newTestHandler(g fakeGround) *Handler {
	h := New(Config{Propagation: propagation.Params{
		FrequencyMHz: 868, TxPowerDBm: 22, TxAntennaGainDB: 3,
		RxSensitivityDB: -124, FadeMarginDB: 20, RxHeightM: 2, MaxRangeKm: 100,
	}})
	h.load = func(propagation.Bounds) (terrain, error) { return g, nil }
	return h
}

func post(t *testing.T, h *Handler, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	mux := http.NewServeMux()
	h.Register(mux)
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest(http.MethodPost, Prefix+path, strings.NewReader(body)))
	return w
}

func TestRejectsBadQuestions(t *testing.T) {
	h := newTestHandler(flat)
	for name, c := range map[string]struct{ path, body, want string }{
		"not json":        {"link", `nope`, "invalid JSON"},
		"unknown field":   {"link", `{"a":{"lat":56,"lon":-3},"z":1}`, "unknown field"},
		"no position":     {"link", `{"a":{"lat":56,"lon":-3},"b":{}}`, "b has no usable position"},
		"silly mast":      {"link", `{"a":{"lat":56,"lon":-3,"mast_m":500},"b":{"lat":56.1,"lon":-3}}`, "mast_m"},
		"too far":         {"link", `{"a":{"lat":56,"lon":-3},"b":{"lat":58,"lon":-3}}`, "222 km apart"},
		"same place":      {"link", `{"a":{"lat":56,"lon":-3},"b":{"lat":56,"lon":-3}}`, "same place"},
		"no sites":        {"site", `{"sites":[]}`, "between 1 and 10"},
		"too many sites":  {"site", `{"sites":[{"lat":56,"lon":-3},{"lat":56,"lon":-3},{"lat":56,"lon":-3},{"lat":56,"lon":-3},{"lat":56,"lon":-3},{"lat":56,"lon":-3},{"lat":56,"lon":-3},{"lat":56,"lon":-3},{"lat":56,"lon":-3},{"lat":56,"lon":-3},{"lat":56,"lon":-3}]}`, "between 1 and 10"},
		"sites far apart": {"site", `{"sites":[{"lat":56,"lon":-3},{"lat":58,"lon":-3}]}`, "too far to compare"},
		"silly area":      {"site", `{"sites":[{"lat":56,"lon":-3}],"area_km":900}`, "area_km"},
	} {
		w := post(t, h, c.path, c.body)
		if w.Code != http.StatusBadRequest || !strings.Contains(w.Body.String(), c.want) {
			t.Errorf("%s: got %d %s, want 400 mentioning %q", name, w.Code, w.Body, c.want)
		}
	}
}

func TestGetIsNotServed(t *testing.T) {
	mux := http.NewServeMux()
	newTestHandler(flat).Register(mux)
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest(http.MethodGet, Prefix+"link", nil))
	if w.Code != http.StatusMethodNotAllowed {
		t.Errorf("GET = %d, want 405", w.Code)
	}
}

func TestMissingTerrainIsAnErrorNotSeaLevel(t *testing.T) {
	h := newTestHandler(flat)
	h.load = func(propagation.Bounds) (terrain, error) { return nil, errTerrain }
	w := post(t, h, "link", `{"a":{"lat":56,"lon":-3},"b":{"lat":56.1,"lon":-3}}`)
	if w.Code != http.StatusServiceUnavailable || !strings.Contains(w.Body.String(), "terrain") {
		t.Errorf("got %d %s", w.Code, w.Body)
	}
}

func TestFaultsAreNotShownToTheCaller(t *testing.T) {
	h := newTestHandler(flat)
	h.load = func(propagation.Bounds) (terrain, error) { return nil, errors.New("open /secret/path") }
	w := post(t, h, "link", `{"a":{"lat":56,"lon":-3},"b":{"lat":56.1,"lon":-3}}`)
	if w.Code != http.StatusInternalServerError || strings.Contains(w.Body.String(), "secret") {
		t.Errorf("got %d %s", w.Code, w.Body)
	}
}

func TestOneAtATime(t *testing.T) {
	h := newTestHandler(flat)
	h.busy <- struct{}{} // someone else's plan
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	mux := http.NewServeMux()
	h.Register(mux)
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest(http.MethodPost, Prefix+"link", strings.NewReader(`{"a":{"lat":56,"lon":-3},"b":{"lat":56.1,"lon":-3}}`)).WithContext(ctx))
	if w.Body.Len() != 0 {
		t.Errorf("a caller who left while waiting should get nothing, got %s", w.Body)
	}
	<-h.busy
	if w := post(t, h, "link", `{"a":{"lat":56,"lon":-3},"b":{"lat":56.1,"lon":-3}}`); w.Code != http.StatusOK {
		t.Errorf("after the first finished: %d %s", w.Code, w.Body)
	}
	if len(h.busy) != 0 {
		t.Error("the turn wasn't given back")
	}
}

func decode[T any](t *testing.T, w *httptest.ResponseRecorder) T {
	t.Helper()
	var v T
	if w.Code != http.StatusOK {
		t.Fatalf("status %d: %s", w.Code, w.Body)
	}
	if err := json.Unmarshal(w.Body.Bytes(), &v); err != nil {
		t.Fatal(err)
	}
	return v
}
