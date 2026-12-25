package buildings

import (
	"testing"

	"hopreach/internal/propagation"
)

func TestFromOSMTagsHeightPrecedence(t *testing.T) {
	cases := []struct {
		tags   map[string]string
		h      float64
		source string
	}{
		{map[string]string{"height": "14.5 m", "building:levels": "2"}, 14.5, "tag"},
		{map[string]string{"building:levels": "4"}, 12, "levels"},
		{map[string]string{"height": "tall"}, 6, "default"},
		{map[string]string{}, 6, "default"},
	}
	for _, c := range cases {
		b := FromOSMTags(nil, c.tags)
		if b.HeightM != c.h || b.HeightSource != c.source {
			t.Errorf("%v -> %v m (%s), want %v m (%s)", c.tags, b.HeightM, b.HeightSource, c.h, c.source)
		}
	}
}

func TestInferMaterial(t *testing.T) {
	cases := []struct {
		tag, typ string
		want     int
	}{
		{"granite", "house", propagation.MaterialStone}, // explicit tag wins over type
		{"", "warehouse", propagation.MaterialMetal},
		{"", "terrace", propagation.MaterialBrick},
		{"", "yes", propagation.MaterialUnknown},
	}
	for _, c := range cases {
		if got := inferMaterial(c.tag, c.typ); got != c.want {
			t.Errorf("inferMaterial(%q, %q) = %d, want %d", c.tag, c.typ, got, c.want)
		}
	}
}
