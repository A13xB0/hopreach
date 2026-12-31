package main

import (
	"fmt"
	"strings"
	"time"

	"hopreach/internal/clutter"
	yconfig "hopreach/internal/config"
	"hopreach/internal/propagation"
)

type appConfig struct {
	// source is the whole backend selection, carried through so run() can
	// build the Source without knowing which backend it got.
	source yconfig.Config

	apiURL        string
	activeHours   float64
	degradedHours float64
	outputDir     string
	timeout       time.Duration

	// requiredScope, if non-empty, restricts results to nodes whose
	// default_scope matches "#"+requiredScope. Empty disables this filter.
	requiredScope string

	// scopeObservationEnabled/scopeObservationWindowHours: the optional real
	// per-repeater scope tagging pass (see internal/corescope's own doc
	// comment on ObservedScopes for why this exists instead of trusting
	// each node's self-reported default_scope). Disabled by default.
	scopeObservationEnabled     bool
	scopeObservationWindowHours float64

	// regions are the areas shown, from regions or else the single region.
	// One with neither a path nor a URL is the embedded Scotland boundary.
	// regionBoundaryLabel is meta.json's "boundary" field.
	regions             []yconfig.MapRegion
	regionBoundaryLabel string

	demZoom        int
	demCacheDir    string
	demTileURLBase string

	propagation  propagation.Params
	clutterFile  string
	listenerLoss clutter.Loss

	coverageImageWidth           int
	coveragePrecisionWidth       int
	coveragePrecisionDemZoom     int
	coveragePrecisionSupersample int
	coverageMaxAlpha             uint8

	// "auto" (default): use the GPU if a compatible Vulkan device is found
	// and its output verifies against the CPU path, otherwise CPU. "cpu":
	// skip the GPU probe entirely. "gpu": force GPU, hard error instead of
	// falling back if it's unavailable or fails verification. See
	// internal/compute.
	gpuMode string

	// gpuBrokerAddr, if set, points at the local hopreach-shareapi process's
	// GPU broker routes (e.g. "127.0.0.1:8081") — enables the remote-GPU
	// dispatch path in compute.Engine for a VPS with no GPU of its own but a
	// connected remote worker. Empty disables the whole feature (the
	// default): no attempt is ever made to reach a broker that was never
	// configured.
	gpuBrokerAddr string

	// Per-tier GPU gating: when true, that tier is skipped entirely
	// (omitted from meta.json, same as an always-optional tier like
	// Calibrated) unless a GPU — local or a connected remote worker — is
	// available. All default false (nothing changes for anyone who
	// doesn't set these) — but Precision/Calibrated Precision are exactly
	// the tiers a low-powered, GPU-less VPS shouldn't attempt on CPU.
	standardRequiresGPU            bool
	calibratedRequiresGPU          bool
	precisionRequiresGPU           bool
	calibratedPrecisionRequiresGPU bool

	// Working out each repeater's setup: see internal/siting.
	calibrationMaxMoveM  float64
	calibrationReachDays int

	// minRecomputeIntervalHours/forceRecompute: run() skips the whole
	// fetch+compute pipeline entirely if the last successful run (per the
	// existing meta.json's generated_at) is younger than this — every
	// container restart shouldn't re-run a multi-minute (or, at Precision
	// zoom, much longer) computation that only just finished, e.g. during
	// iterative debugging. The real cron schedule (config.yaml's
	// schedule.cron, rendered by -prepare, not this Go binary) still fires
	// on its own terms; this is a separate, additional guard specifically
	// against redundant *startup* runs. The -force flag bypasses it
	// outright — but each raster tier still independently skips its own
	// recompute if it already finished earlier today (see
	// coverageMeta.GeneratedAt/tierFreshToday), so -force means "make sure
	// a run happens now" rather than "redo everything from scratch". Set
	// forceAllTiers too (via -force-all-tiers) for the old, blunter
	// "recompute literally everything regardless of freshness" behavior —
	// e.g. after changing a propagation-model setting, where every tier's
	// existing output is now stale even if it ran today.
	minRecomputeIntervalHours float64
	forceRecompute            bool
	forceAllTiers             bool
}

// toAppConfig maps the YAML config schema onto the subset of fields run()
// and output.go actually need — kept as a separate, narrower struct (rather
// than passing yconfig.Config straight through) so those files don't need
// to know about config sections (site/schedule/share/...) that are none of
// their concern.
func toAppConfig(yc yconfig.Config) appConfig {
	return appConfig{
		source:        yc,
		apiURL:        yc.CoreScope.APIURL,
		activeHours:   yc.Site.ActiveHours,
		degradedHours: yc.Site.DegradedHours,
		outputDir:     yc.OutputDir,
		timeout:       time.Duration(yc.CoreScope.RequestTimeoutSeconds * float64(time.Second)),

		requiredScope: strings.TrimPrefix(yc.Region.RequiredScope, "#"),

		scopeObservationEnabled:     yc.CoreScope.ScopeObservation.Enabled,
		scopeObservationWindowHours: yc.CoreScope.ScopeObservation.WindowHours,

		regions:             mapRegions(yc),
		regionBoundaryLabel: regionBoundaryLabel(yc),

		demZoom:        yc.Terrain.DEMZoom,
		demCacheDir:    yc.Terrain.DEMCacheDir,
		demTileURLBase: yc.Terrain.DEMTileURLBase,

		propagation: propagation.Params{
			FrequencyMHz:    yc.Propagation.FrequencyMHz,
			TxPowerDBm:      yc.Propagation.TxPowerDBm,
			TxAntennaGainDB: yc.Propagation.TxAntennaGainDB,
			RxAntennaGainDB: yc.Propagation.RxAntennaGainDB,
			RxSensitivityDB: yc.Propagation.RxSensitivityDB,
			FadeMarginDB:    yc.Propagation.FadeMarginDB,
			AntennaHeightM:  yc.Propagation.AntennaHeightM,
			RxHeightM:       yc.Propagation.RxHeightM,
			MaxRangeKm:      yc.Propagation.MaxRangeKm,
			MarginGreenDB:   yc.Propagation.MarginGreenDB,
		},

		clutterFile:  yc.Terrain.ClutterFile,
		listenerLoss: clutter.Loss{TreesDB: yc.Propagation.TreeLossDB, BuiltDB: yc.Propagation.BuiltLossDB, AlwaysDB: yc.Propagation.ListenerLossDB},

		coverageImageWidth:           yc.Coverage.ImageWidth,
		coveragePrecisionWidth:       yc.Coverage.PrecisionWidth,
		coveragePrecisionDemZoom:     yc.Coverage.PrecisionDEMZoom,
		coveragePrecisionSupersample: yc.Coverage.PrecisionSupersample,
		coverageMaxAlpha:             uint8(yc.Coverage.MaxAlpha),

		gpuMode:       yc.GPU.Mode,
		gpuBrokerAddr: yc.GPU.Remote.BrokerAddr,

		standardRequiresGPU:            yc.Coverage.StandardRequiresGPU,
		calibratedRequiresGPU:          yc.Coverage.CalibratedRequiresGPU,
		precisionRequiresGPU:           yc.Coverage.PrecisionRequiresGPU,
		calibratedPrecisionRequiresGPU: yc.Coverage.CalibratedPrecisionRequiresGPU,

		calibrationMaxMoveM:  yc.Calibration.MaxOffsetM,
		calibrationReachDays: yc.Calibration.ReachDays,

		minRecomputeIntervalHours: yc.Coverage.MinRecomputeIntervalHours,
	}
}

func mapRegions(yc yconfig.Config) []yconfig.MapRegion {
	if len(yc.Regions) > 0 {
		return yc.Regions
	}
	r := yc.Region
	return []yconfig.MapRegion{{Name: r.Name, BoundaryPath: r.BoundaryPath, BoundaryURL: r.BoundaryURL}}
}

// regionBoundaryLabel describes which boundary a run used, for meta.json's
// "boundary" field. An explicit region.name always wins; otherwise it
// lists the names in regions, or describes the boundary_path/boundary_url
// source, falling back to the built-in default's own description.
func regionBoundaryLabel(yc yconfig.Config) string {
	r := yc.Region
	if r.Name != "" {
		return r.Name
	}
	switch {
	case len(yc.Regions) > 0:
		names := make([]string, len(yc.Regions))
		for i, m := range yc.Regions {
			names[i] = m.Name
		}
		return strings.Join(names, ", ")
	case r.BoundaryPath != "":
		return fmt.Sprintf("Custom region (local file: %s)", r.BoundaryPath)
	case r.BoundaryURL != "":
		return fmt.Sprintf("Custom region (downloaded: %s)", r.BoundaryURL)
	default:
		return "Scotland (ADM1, geoBoundaries.org / Eurostat-GISCO, CC BY 4.0)"
	}
}
