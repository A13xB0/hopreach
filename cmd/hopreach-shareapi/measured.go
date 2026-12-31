package main

import (
	"context"
	"path/filepath"
	"time"

	yconfig "hopreach/internal/config"
	"hopreach/internal/meshmapper"
)

// keepMeasured keeps data/measured.json up to date. Its call count lives with
// the terrain cache, which is private and outlives the container.
func keepMeasured(c yconfig.Config) {
	meshmapper.New(meshmapper.Config{
		URL: c.MeshMapper.URL, Key: c.MeshMapper.APIKey,
		OutputDir: c.OutputDir, StateDir: filepath.Join(c.Terrain.DEMCacheDir, "meshmapper"),
		Every: time.Duration(c.MeshMapper.RefreshMinutes * float64(time.Minute)), MaxPerDay: c.MeshMapper.MaxPerDay,
		MarginGreenDB: c.Propagation.MarginGreenDB,
	}).Run(context.Background())
}
