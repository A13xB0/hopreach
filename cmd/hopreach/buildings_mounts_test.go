package main

import (
	"testing"

	"hopreach/internal/calibration"
)

func TestAddMountProps(t *testing.T) {
	fs := []feature{{Properties: map[string]any{}}, {Properties: map[string]any{}}}
	addMountProps(fs, nil)
	if _, ok := fs[0].Properties["mount_height_m"]; ok {
		t.Fatal("no mounts (tier not run) must add nothing")
	}
	addMountProps(fs, []calibration.MountResult{{HeightM: 6}, {HeightM: 14.25, Fitted: true}})
	if fs[0].Properties["mount_height_m"] != 6.0 || fs[0].Properties["mount_fitted"] != false {
		t.Errorf("first: %v", fs[0].Properties)
	}
	if fs[1].Properties["mount_height_m"] != 14.3 || fs[1].Properties["mount_fitted"] != true {
		t.Errorf("second: %v", fs[1].Properties)
	}
}

func TestMountsNote(t *testing.T) {
	if got := mountsNote(nil); got != "No repeaters." {
		t.Errorf("empty: %q", got)
	}
	got := mountsNote([]calibration.MountResult{{HeightM: 1}, {HeightM: 6}, {HeightM: 12, Fitted: true}})
	want := "Antennas: 1–12 m above ground (median 6 m); a repeater in a building starts on its roof, and 1 of 3 were raised further by their observed links."
	if got != want {
		t.Errorf("got %q", got)
	}
}
