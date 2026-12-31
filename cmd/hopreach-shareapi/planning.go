package main

import (
	"hopreach/internal/clutter"
	"log"
	"net/http"
	"path/filepath"
	"time"

	yconfig "hopreach/internal/config"
	"hopreach/internal/meshmapper"
	"hopreach/internal/planapi"
	"hopreach/internal/propagation"
)

// servePlanning runs the planning API on its own port. If that port can't be
// used the rest of shareapi carries on without it.
func servePlanning(c yconfig.Config) {
	mux := http.NewServeMux()
	planapi.New(planningConfig(c)).Register(mux)
	srv := &http.Server{Addr: c.Planning.ListenAddr, Handler: mux, ReadTimeout: 10 * time.Second, WriteTimeout: 45 * time.Second}
	log.Printf("shareapi: planning API listening on %s", c.Planning.ListenAddr)
	log.Printf("shareapi: planning API stopped: %v", srv.ListenAndServe())
}

func planningConfig(c yconfig.Config) planapi.Config {
	p := c.Propagation
	return planapi.Config{
		Propagation: propagation.Params{
			FrequencyMHz: p.FrequencyMHz, TxPowerDBm: p.TxPowerDBm,
			TxAntennaGainDB: p.TxAntennaGainDB, RxAntennaGainDB: p.RxAntennaGainDB,
			RxSensitivityDB: p.RxSensitivityDB, FadeMarginDB: p.FadeMarginDB,
			AntennaHeightM: p.AntennaHeightM, RxHeightM: p.RxHeightM,
			MaxRangeKm: p.MaxRangeKm, MarginGreenDB: p.MarginGreenDB,
		},
		Loss:        clutter.Loss{TreesDB: p.TreeLossDB, BuiltDB: p.BuiltLossDB, AlwaysDB: p.ListenerLossDB},
		ClutterFile: c.Terrain.ClutterFile,
		DEMZoom:     c.Terrain.DEMZoom, DEMCacheDir: c.Terrain.DEMCacheDir, DEMTileURL: c.Terrain.DEMTileURLBase,
		AccessFile:    c.Planning.AccessFile,
		TestsFile:     filepath.Join(c.OutputDir, meshmapper.FileName),
		RepeatersFile: filepath.Join(c.OutputDir, "repeaters.geojson"),
	}
}
