package config

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func loadText(t *testing.T, text string) (Config, error) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "config.yaml")
	if err := os.WriteFile(path, []byte(text), 0o600); err != nil {
		t.Fatal(err)
	}
	cfg, _, err := Load(path)
	return cfg, err
}

func TestRegions(t *testing.T) {
	cfg, err := loadText(t, `
regions:
  - {name: A, boundary_path: a.geojson}
  - {name: B, boundary_url: "https://example.com/b", scopes: any}
  - {name: C, boundary_path: c.geojson, scopes: ["#abc", def]}
`)
	if err != nil {
		t.Fatal(err)
	}
	r := cfg.Regions
	if len(r) != 3 || r[0].Scopes.Any || r[0].Scopes.Names != nil || !r[1].Scopes.Any ||
		!slices.Equal(r[2].Scopes.Names, []string{"abc", "def"}) {
		t.Errorf("got %+v", r)
	}
}

func TestRegionsMistakes(t *testing.T) {
	for want, text := range map[string]string{
		"put quotes around": "regions:\n  - name: A\n    boundary_path: a\n    scopes: #abc\n",
		"scopes must be":    "regions:\n  - {name: A, boundary_path: a, scopes: scoped}\n",
		"needs either":      "regions:\n  - {name: A}\n",
		"needs a name":      "regions:\n  - {boundary_path: a}\n",
		"not both":          "region: {boundary_path: x}\nregions:\n  - {name: A, boundary_path: a}\n",
	} {
		if _, err := loadText(t, text); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("want an error with %q, got %v", want, err)
		}
	}
}
