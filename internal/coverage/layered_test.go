package coverage

import (
	"image"
	"image/color"
	"image/png"
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"hopreach/internal/compute"
	"hopreach/internal/demgrid"
	"hopreach/internal/propagation"
)

// hillServer serves rolling hills, or nothing for paths ending in broken.
func hillServer(t *testing.T, broken *atomic.Value) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if b, _ := broken.Load().(string); b != "" && strings.HasSuffix(r.URL.Path, b) {
			http.NotFound(w, r)
			return
		}
		img := image.NewNRGBA(image.Rect(0, 0, 256, 256))
		for i := 0; i < 256*256; i++ {
			h := 32768 + 90 + 80*math.Sin(float64(i%256)*2*math.Pi/256)*math.Cos(float64(i/256)*2*math.Pi/256)
			img.SetNRGBA(i%256, i/256, color.NRGBA{R: uint8(int(h) / 256), G: uint8(int(h) % 256), A: 255})
		}
		_ = png.Encode(w, img)
	}))
	t.Cleanup(srv.Close)
	return srv
}

func TestRasterLayered(t *testing.T) {
	var broken atomic.Value
	srv := hillServer(t, &broken)
	p := propagation.Params{FrequencyMHz: 868, TxPowerDBm: 22, TxAntennaGainDB: 3, RxSensitivityDB: -124, FadeMarginDB: 20, AntennaHeightM: 1.6, RxHeightM: 2, MaxRangeKm: 12, MarginGreenDB: 15}
	d := Detail{Width: 60, Supersample: 2, Zoom: 11, CacheDir: t.TempDir(), TileURLBase: srv.URL, Client: srv.Client(), Propagation: p, MaxAlpha: 190}
	bounds := propagation.Bounds{South: 56, North: 56.5, West: -4.5, East: -3.7}
	sites := []propagation.Site{{Lat: 56.2, Lon: -4.2, TxHeightM: 180}, {Lat: 56.3, Lon: -4.0, TxHeightM: 190}, {Lat: 56.3, Lon: -4.0, TxHeightM: 190}}
	engine := compute.New()

	draw := func(sites []propagation.Site) (*image.NRGBA, propagation.Bounds, int) {
		t.Helper()
		drawn := 0
		img, b, err := RasterLayered(engine, bounds, sites, d, func(done, _ int) { drawn = done })
		if err != nil {
			t.Fatal(err)
		}
		return img, b, drawn
	}

	got, area, drawn := draw(sites)
	if drawn != 2 {
		t.Errorf("first map drew %d layers, want 2 (two repeaters share a place)", drawn)
	}

	// Everything at once, over the same area and pixels
	pad := demgrid.Bounds{South: area.South - 0.2, North: area.North + 0.2, West: area.West - 0.3, East: area.East + 0.3}
	grid, err := demgrid.Load(pad, d.Zoom, d.CacheDir, srv.URL, srv.Client(), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer grid.Close()
	w, h := got.Bounds().Dx(), got.Bounds().Dy()
	margins, err := engine.Margins(grid, sites, area, w*2, h*2, propagation.LinkBudgetMaxRangeKm(p), p, nil)
	if err != nil {
		t.Fatal(err)
	}
	margins, _, _ = compute.DownsampleMargins(margins, w*2, h*2, 2)
	want, covered := marginsToImage(margins, w, h, p, 190), 0
	for i, v := range want.Pix {
		if diff := int(v) - int(got.Pix[i]); diff < -1 || diff > 1 {
			t.Fatalf("byte %d is %d, want %d", i, got.Pix[i], v)
		}
		if i%4 == 3 && v > 0 {
			covered++
		}
	}
	if covered == 0 || covered == w*h {
		t.Fatalf("%d of %d pixels covered, so this proves nothing", covered, w*h)
	}

	if _, _, drawn := draw(sites); drawn != 0 {
		t.Errorf("the same map again drew %d layers, want 0", drawn)
	}
	sites[0].Lat += 0.01
	if _, _, drawn := draw(sites); drawn != 1 {
		t.Errorf("moving one repeater drew %d layers, want 1", drawn)
	}

	// A layer drawn without all its terrain isn't kept
	d.CacheDir = t.TempDir()
	broken.Store(".png")
	if _, _, drawn := draw(sites); drawn != 2 {
		t.Fatalf("drew %d layers, want 2", drawn)
	}
	broken.Store("")
	if _, _, drawn := draw(sites); drawn != 2 {
		t.Errorf("with the terrain back, drew %d layers, want 2", drawn)
	}
	if _, _, drawn := draw(sites); drawn != 0 {
		t.Errorf("then drew %d layers, want 0", drawn)
	}
}
