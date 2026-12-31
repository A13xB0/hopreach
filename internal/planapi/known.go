package planapi

import (
	"encoding/json"
	"errors"
	"io/fs"
	"log"
	"math"
	"os"
)

// spotKey is a position to about a metre.
type spotKey [2]int

func keyOf(lat, lon float64) spotKey {
	return spotKey{int(math.Round(lat * 1e5)), int(math.Round(lon * 1e5))}
}

// useKnown gives repeaters that are on the map the height and antenna worked
// out for them, whatever mast was asked for: see internal/siting.
func (h *Handler) useKnown(repeaters []Place) {
	known, err := readKnown(h.cfg.RepeatersFile)
	if err != nil {
		log.Printf("planapi: answering without the repeaters' own heights: %v", err)
	}
	for i := range repeaters {
		if k, ok := known[keyOf(repeaters[i].Lat, repeaters[i].Lon)]; ok {
			repeaters[i].MastM, repeaters[i].gainDB = k.MastM, k.gainDB
		}
	}
}

func readKnown(path string) (map[spotKey]Place, error) {
	if path == "" {
		return nil, nil
	}
	b, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var file struct {
		Features []struct {
			Geometry struct {
				Coordinates []float64 `json:"coordinates"`
			} `json:"geometry"`
			Properties struct {
				Worked  bool    `json:"calibrated"`
				HeightM float64 `json:"calibrated_height_m"`
				GainDB  float64 `json:"calibrated_gain_db"`
			} `json:"properties"`
		} `json:"features"`
	}
	if err := json.Unmarshal(b, &file); err != nil {
		return nil, err
	}
	out := map[spotKey]Place{}
	for _, f := range file.Features {
		if c, p := f.Geometry.Coordinates, f.Properties; len(c) >= 2 && p.Worked && p.HeightM > 0 {
			out[keyOf(c[1], c[0])] = Place{Lat: c[1], Lon: c[0], MastM: p.HeightM, gainDB: p.GainDB}
		}
	}
	return out, nil
}
