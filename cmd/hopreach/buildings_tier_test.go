package main

import (
	"strings"
	"testing"
	"time"

	"hopreach/internal/buildings"
	"hopreach/internal/propagation"
)

func TestBuildingsNoteSaysWhatWasAssumed(t *testing.T) {
	set := &buildings.Set{
		FetchedAt: time.Date(2026, 12, 14, 0, 0, 0, 0, time.UTC),
		Patches:   []propagation.Bounds{{South: 55.9, North: 55.95, West: -3.2, East: -3.1}},
		Buildings: []buildings.Building{{HeightSource: "tag"}, {HeightSource: "default"}, {HeightSource: "default"}},
	}
	note := buildingsNote(set, 3)
	for _, want := range []string{"3 OpenStreetMap buildings", "1 tagged", "2 assumed 6 m", "outside those patches are not known"} {
		if !strings.Contains(note, want) {
			t.Errorf("note missing %q: %s", want, note)
		}
	}
}
