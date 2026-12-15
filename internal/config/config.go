// Package config is HopReach's single source of runtime configuration: one
// YAML file, resolved from (in order) an explicit -config flag, the
// HOPREACH_CONFIG environment variable, or the default path "config.yaml".
// Every other setting — site branding, the coverage/propagation model, GPU
// gating, calibration, the remote-GPU-worker broker, and plan sharing — is
// read from that one file rather than scattered across dozens of env vars.
//
// A config file at an explicitly-requested path (flag or env) that doesn't
// exist is a fatal error — the operator pointed somewhere on purpose, and a
// silent fallback would hide a typo'd path. A config file missing only at
// the bare default path is not: that's the expected shape of a fresh local
// checkout, so Load logs a notice and proceeds with built-in defaults
// instead.
package config

import (
	"fmt"
	"log"
	"os"
	"strings"

	"gopkg.in/yaml.v3"
)

// Config is the full YAML schema. Every field has a sensible built-in
// default (see Default) — a user's config.yaml only needs to set the values
// they actually want to change.
type Config struct {
	// OutputDir is where repeaters.geojson, meta.json, progress.json, and
	// the coverage tile PNGs are written. In the Docker image this is
	// baked into the image's shipped config.yaml as an absolute path
	// (/usr/share/nginx/html/data) so nginx can serve it directly; for a
	// bare-metal/local run the default below is relative to the working
	// directory.
	OutputDir string `yaml:"output_dir"`

	Site        SiteConfig        `yaml:"site"`
	Map         MapConfig         `yaml:"map"`
	Region      RegionConfig      `yaml:"region"`
	CoreScope   CoreScopeConfig   `yaml:"corescope"`
	Beacon      BeaconConfig      `yaml:"beacon"`
	Source      SourceConfig      `yaml:"source"`
	Terrain     TerrainConfig     `yaml:"terrain"`
	Propagation PropagationConfig `yaml:"propagation"`
	Coverage    CoverageConfig    `yaml:"coverage"`
	Calibration CalibrationConfig `yaml:"calibration"`
	Buildings   BuildingsConfig   `yaml:"buildings"`
	GPU         GPUConfig         `yaml:"gpu"`
	Schedule    ScheduleConfig    `yaml:"schedule"`
	Share       ShareConfig       `yaml:"share"`

	// RemoteWorker configures cmd/hopreach-shareapi's GPU broker — the
	// bearer token a remote cmd/hopreach-gpuworker must present, and how
	// long to wait for a submitted job before giving up. Distinct from
	// GPU.Remote (below), which is how cmd/hopreach itself finds that
	// broker; RemoteWorker is the broker's own, server-side configuration.
	RemoteWorker RemoteWorkerConfig `yaml:"remote_worker"`
}

// SiteConfig controls the frontend's branding and the active/degraded/
// silent status thresholds shown for each repeater.
type SiteConfig struct {
	Name          string  `yaml:"name"`
	Subtitle      string  `yaml:"subtitle"`
	ActiveHours   float64 `yaml:"active_hours"`
	DegradedHours float64 `yaml:"degraded_hours"`

	// ThemeCSS is a local CSS file that redefines the theme tokens at the
	// top of public/style.css. Copied to site-theme.css, which every page
	// loads last. Empty: the built-in look.
	ThemeCSS string `yaml:"theme_css"`
	// Logo is shown in the header: a local image file (copied into the
	// site) or an http(s) URL. Empty: no logo.
	Logo string `yaml:"logo"`
	// HomeURL makes the header's logo and title a link back to the
	// deployment's own website. Empty: not a link.
	HomeURL string `yaml:"home_url"`
}

// MapConfig is the frontend's initial map view.
type MapConfig struct {
	CenterLat float64 `yaml:"center_lat"`
	CenterLon float64 `yaml:"center_lon"`
	Zoom      int     `yaml:"zoom"`

	// CartoAPIKey unlocks CARTO's raster basemaps - the Dark base layer
	// and its label/road overlays - which serve an "API KEY REQUIRED"
	// watermark tile without one. Free from carto.com/basemaps/apikey.
	// The CARTO_API_KEY environment variable overrides this at container
	// startup, so docker-compose users never need a config.yaml just for
	// the key. Empty falls back to anonymous (watermarked) tiles.
	CartoAPIKey string `yaml:"carto_api_key"`
}

// RegionConfig scopes which repeaters are included — both a geographic
// boundary (see internal/geo.LoadBoundary) and, optionally, a CoreScope
// scope tag.
type RegionConfig struct {
	// Name labels the region in meta.json's "boundary" field and (if
	// BoundaryPath/BoundaryURL are also set) is otherwise just cosmetic.
	// Empty (the default) describes the built-in Scotland boundary.
	Name string `yaml:"name"`

	// BoundaryPath, if set, loads the region boundary from a local GeoJSON
	// file (Feature, FeatureCollection, or bare Polygon/MultiPolygon
	// geometry) instead of the embedded Scotland default. Takes priority
	// over BoundaryURL if both are set.
	BoundaryPath string `yaml:"boundary_path"`

	// BoundaryURL, if set (and BoundaryPath is not), downloads the region
	// boundary from this URL instead of the embedded Scotland default —
	// e.g. a geoBoundaries.org gjDownloadURL for any other country/region.
	// Cached under terrain.dem_cache_dir/boundary after the first
	// successful download.
	BoundaryURL string `yaml:"boundary_url"`

	// RequiredScope, if non-empty, additionally restricts results to nodes
	// whose default_scope matches "#"+RequiredScope. Empty (the default)
	// keeps every repeater inside the boundary regardless of scope.
	RequiredScope string `yaml:"required_scope"`
}

// BeaconConfig points at a MeshCore Beacon server as an alternative source of
// repeater nodes, observed links and packets
// (docs/BEACON_COMPATIBILITY_PLAN.md). Disabled unless Enabled is set, in
// which case it replaces CoreScope as the data source.
// SourceConfig selects which observation backend HopReach reads from.
//
// One explicit choice, rather than a flag on one of the two backends: an
// `enabled` bool inside `beacon:` made an either/or read like an add-on, and
// left "both configured" meaning something only the factory's ordering
// decided.
type SourceConfig struct {
	// Type is "corescope" or "beacon". Empty means corescope, which is what
	// every deployment predating this key is running.
	Type string `yaml:"type"`

	// Scopes is the complete list of MeshCore regions on this network, e.g.
	// ["#sco", "#fif"]. Optional, and only needed when the backend cannot
	// enumerate them itself.
	//
	// The region features present themselves as the whole set, so a partial
	// list makes them quietly wrong — a missing region reads as a region with
	// no repeaters in it. Beacon's own /scopes is scoped to local observers
	// and so is usually a subset, which is why those features are off there
	// by default. Listing the regions here supplies what the backend cannot
	// and switches them back on.
	//
	// This is enumeration only. Which packets belong to which region is still
	// decoded from real traffic; a region listed here that nobody has been
	// heard on simply gets no observations.
	Scopes []string `yaml:"scopes"`
}

// SourceType names a backend. Kept as constants so a typo in config.yaml is
// rejected at load rather than silently selecting the default.
const (
	SourceCoreScope = "corescope"
	SourceBeacon    = "beacon"
)

// Resolve returns the effective backend name, applying the default and the
// deprecated beacon.enabled alias.
func (c Config) Resolve() (string, error) {
	t := strings.ToLower(strings.TrimSpace(c.Source.Type))
	if t == "" {
		// Deprecated: beacon.enabled predates source.type. Honour it so a
		// deployed config keeps working, but source.type wins if both are set.
		if c.Beacon.Enabled {
			return SourceBeacon, nil
		}
		return SourceCoreScope, nil
	}
	switch t {
	case SourceCoreScope, SourceBeacon:
		return t, nil
	default:
		return "", fmt.Errorf(
			"config: source.type %q is not a known backend (want %q or %q)",
			c.Source.Type, SourceCoreScope, SourceBeacon)
	}
}

type BeaconConfig struct {
	// Deprecated: use source.type: beacon. Still honoured when source.type
	// is unset so an existing config.yaml keeps working — see Config.Resolve.
	Enabled bool   `yaml:"enabled"`
	APIURL  string `yaml:"api_url"`

	// IATAs is REQUIRED when enabled. Beacon partitions the world by
	// 3-letter IATA code, and an unfiltered client pulls every network the
	// server observes — calibrating a local map against links on another
	// continent produces a plausible, wrong result. Startup fails rather
	// than defaulting.
	IATAs []string `yaml:"iatas"`

	RequestTimeoutSeconds float64 `yaml:"request_timeout_seconds"`

	// ReachStaleDays ages out neighbour edges. Beacon never deletes an edge
	// when it stops being reported, so without this, calibration is fed
	// links that no longer exist.
	ReachStaleDays int `yaml:"reach_stale_days"`

	// DetailConcurrency bounds the packet-detail fan-out used to recover
	// resolved paths (Beacon omits them from list responses by design).
	DetailConcurrency int `yaml:"detail_concurrency"`
}

// CoreScopeConfig points at the CoreScope instance to pull repeater nodes
// and reach data from.
type CoreScopeConfig struct {
	APIURL                string  `yaml:"api_url"`
	RequestTimeoutSeconds float64 `yaml:"request_timeout_seconds"`

	// ScopeObservation is the resolved, canonical value after Load merges
	// the "scope_observation" key with its deprecated "scope_inference"
	// alias (see ScopeObservationRaw/ScopeInferenceRaw and Load's own
	// merge step). This is the only field anything outside this package
	// (or Load itself) should ever read.
	ScopeObservation ScopeObservationConfig `yaml:"-"`

	// ScopeObservationRaw/ScopeInferenceRaw are decode-only — never read
	// directly outside Load's merge step, which resolves them into
	// ScopeObservation above. Pointers so "the key was literally present
	// in the YAML" is distinguishable from "absent, Default()'s value
	// stands" without relying on a fragile zero-value comparison.
	// ScopeInferenceRaw exists purely as a deprecated alias for
	// ScopeObservationRaw: this exact key ("scope_inference") lives in a
	// deployed production config.yaml, so renaming it out from under that
	// file without a fallback would silently disable scope observation
	// there (falling back to the enabled:false zero value) and
	// reintroduce the missing-scope-coverage bug this key was already
	// used to fix once. Drop ScopeInferenceRaw a release after every known
	// deployment has migrated its config.yaml to the new key.
	ScopeObservationRaw *ScopeObservationConfig `yaml:"scope_observation"`
	ScopeInferenceRaw   *ScopeObservationConfig `yaml:"scope_inference"`
}

// ScopeObservationConfig controls the optional real-scope-tagging pass:
// which region(s) each repeater actually relays, and whether it relays
// unscoped traffic, observed from CoreScope's own real packet data (each
// packet's own cryptographic transport code — see
// internal/corescope.ObservedScopes/ObservedUnscoped) rather than each
// node's own self-reported default_scope, which in production is empty for
// roughly three quarters of real repeaters. Off by default — it means
// fetching (and prefix-resolving) a real window's worth of raw packet
// traffic from CoreScope, real extra load neither every deployment needs
// nor every CoreScope instance may welcome.
type ScopeObservationConfig struct {
	Enabled     bool    `yaml:"enabled"`
	WindowHours float64 `yaml:"window_hours"`
}

// TerrainConfig controls elevation data fetching for the standard-tier
// coverage passes (Precision has its own separate DEM zoom, see
// CoverageConfig.PrecisionDEMZoom).
type TerrainConfig struct {
	DEMZoom        int    `yaml:"dem_zoom"`
	DEMCacheDir    string `yaml:"dem_cache_dir"`
	DEMTileURLBase string `yaml:"dem_tile_url_base"`
}

// PropagationConfig is the RF link-budget/terrain model, shared verbatim by
// the frontend's in-browser planning tools (see cmd/hopreach's -prepare
// mode, which mirrors this into config.js).
type PropagationConfig struct {
	FrequencyMHz    float64 `yaml:"frequency_mhz"`
	TxPowerDBm      float64 `yaml:"tx_power_dbm"`
	TxAntennaGainDB float64 `yaml:"tx_antenna_gain_dbi"`
	RxAntennaGainDB float64 `yaml:"rx_antenna_gain_dbi"`
	RxSensitivityDB float64 `yaml:"rx_sensitivity_dbm"`
	FadeMarginDB    float64 `yaml:"fade_margin_db"`
	AntennaHeightM  float64 `yaml:"antenna_height_m"`
	RxHeightM       float64 `yaml:"rx_height_m"`
	MaxRangeKm      float64 `yaml:"max_range_km"`
	MarginGreenDB   float64 `yaml:"margin_green_db"`
}

// CoverageConfig controls the four coverage-raster tiers (Standard,
// Calibrated, Precision, Calibrated Precision) and the per-tier GPU gating.
type CoverageConfig struct {
	ImageWidth           int `yaml:"image_width"`
	PrecisionWidth       int `yaml:"precision_width"`
	PrecisionDEMZoom     int `yaml:"precision_dem_zoom"`
	PrecisionSupersample int `yaml:"precision_supersample"`
	MaxAlpha             int `yaml:"max_alpha"`

	// MinRecomputeIntervalHours: run() skips the whole fetch+compute
	// pipeline entirely if the last successful run finished more recently
	// than this — see -force (cmd/hopreach's flag) to bypass it for one run.
	MinRecomputeIntervalHours float64 `yaml:"min_recompute_interval_hours"`

	StandardRequiresGPU            bool `yaml:"standard_requires_gpu"`
	CalibratedRequiresGPU          bool `yaml:"calibrated_requires_gpu"`
	PrecisionRequiresGPU           bool `yaml:"precision_requires_gpu"`
	CalibratedPrecisionRequiresGPU bool `yaml:"calibrated_precision_requires_gpu"`

	// PrecisionChunkBudgetMB overrides compute.Engine's automatic per-tile
	// memory budget for the chunked Precision/Calibrated Precision tiers
	// (see compute.Engine.SetChunkBudgetBytes) — normal deployments should
	// leave this at 0 and let it auto-size from whichever box (this one, or
	// a connected remote GPU worker) will actually load a tile's elevation
	// grid, based on real available memory. Only worth setting if
	// auto-sizing picks a value that doesn't suit a specific box for some
	// reason auto-detection can't see.
	PrecisionChunkBudgetMB int `yaml:"precision_chunk_budget_mb"`
}

// CalibrationConfig controls the position-calibration search — see
// internal/calibration for the scoring/search model itself.
type CalibrationConfig struct {
	MinLinks          int     `yaml:"min_links"`
	NeedsScore        float64 `yaml:"needs_score"`
	MaxOffsetM        float64 `yaml:"max_offset_m"`
	MinImprovementPct float64 `yaml:"min_improvement_pct"`
	ReachDays         int     `yaml:"reach_days"`
}

// GPUConfig controls local GPU compute and, optionally, dispatching to a
// remote GPU worker via cmd/hopreach-shareapi's broker.
type GPUConfig struct {
	// Mode is "auto" (use GPU if a compatible device verifies against CPU,
	// else CPU), "cpu" (skip the GPU probe entirely), or "gpu" (force GPU,
	// hard error instead of falling back).
	Mode   string          `yaml:"mode"`
	Remote GPURemoteConfig `yaml:"remote"`
}

// GPURemoteConfig is how cmd/hopreach finds the remote-GPU broker — the
// counterpart to RemoteWorkerConfig, which is the broker's own
// configuration.
type GPURemoteConfig struct {
	// BrokerAddr, if set, enables the remote-GPU dispatch path — normally
	// "127.0.0.1:8081", cmd/hopreach-shareapi's own listen address (the
	// same always-on process, just a different route). Empty (the default)
	// disables the whole feature.
	BrokerAddr string `yaml:"broker_addr"`
}

// ScheduleConfig controls cmd/hopreach's -prepare mode, which renders the
// cron file from this.
type ScheduleConfig struct {
	// Cron is a standard 5-field cron expression for the daily refresh job.
	Cron string `yaml:"cron"`
}

// ShareConfig controls cmd/hopreach-shareapi's plan-sharing store.
type ShareConfig struct {
	TTLDays    float64 `yaml:"ttl_days"`
	StoreDir   string  `yaml:"store_dir"`
	ListenAddr string  `yaml:"listen_addr"`
}

// RemoteWorkerConfig is cmd/hopreach-shareapi's GPU-broker-side
// configuration — see GPURemoteConfig for the client (cmd/hopreach) side.
type RemoteWorkerConfig struct {
	// Token is a real trust boundary, not a formality: the WebSocket
	// endpoint a worker connects to is reachable from the public internet
	// (nginx proxies it), and whoever holds this token can feed data into
	// the live public map. Empty (the default) disables the endpoint
	// entirely rather than defaulting to open.
	Token string `yaml:"token"`

	// JobTimeoutSeconds bounds how long the broker waits for a submitted
	// job's result before giving up and letting the caller fall back to
	// CPU. Generous by default — a large Precision-tier job on a worker
	// with a cold DEM tile cache can spend several minutes just fetching
	// tiles before GPU compute even starts.
	JobTimeoutSeconds float64 `yaml:"job_timeout_seconds"`
}

// Default returns the built-in defaults — identical to the values every
// env var defaulted to before HopReach moved to YAML config, except
// OutputDir/Terrain.DEMCacheDir/Share.StoreDir, which assume a local,
// non-containerized run; the Docker image ships its own config.yaml with
// container-correct absolute paths for those three.
func Default() Config {
	return Config{
		OutputDir: "public/data",
		Site: SiteConfig{
			Name:          "HopReach Coverage",
			Subtitle:      "MeshCore repeater map, refreshed daily",
			ActiveHours:   6,
			DegradedHours: 24,
		},
		Map: MapConfig{
			CenterLat: 56.8,
			CenterLon: -4.2,
			Zoom:      6,
		},
		Region: RegionConfig{
			RequiredScope: "",
		},
		Beacon: BeaconConfig{
			Enabled:               false,
			RequestTimeoutSeconds: 30,
			ReachStaleDays:        14,
			DetailConcurrency:     8,
		},
		CoreScope: CoreScopeConfig{
			APIURL:                "https://scotmesh-corescope.mm7roq.compute.oarc.uk",
			RequestTimeoutSeconds: 30,
			ScopeObservation: ScopeObservationConfig{
				Enabled:     false,
				WindowHours: 168, // 7 days
			},
		},
		Terrain: TerrainConfig{
			DEMZoom:        11,
			DEMCacheDir:    "dem-cache",
			DEMTileURLBase: "https://s3.amazonaws.com/elevation-tiles-prod/terrarium",
		},
		Propagation: PropagationConfig{
			FrequencyMHz:    868,
			TxPowerDBm:      22,
			TxAntennaGainDB: 3,
			RxAntennaGainDB: 0,
			RxSensitivityDB: -124,
			FadeMarginDB:    20,
			AntennaHeightM:  1,
			RxHeightM:       2,
			MaxRangeKm:      100,
			MarginGreenDB:   15,
		},
		Coverage: CoverageConfig{
			ImageWidth:                     2000,
			PrecisionWidth:                 6000,
			PrecisionDEMZoom:               13,
			PrecisionSupersample:           2,
			MaxAlpha:                       190,
			MinRecomputeIntervalHours:      6,
			StandardRequiresGPU:            false,
			CalibratedRequiresGPU:          false,
			PrecisionRequiresGPU:           false,
			CalibratedPrecisionRequiresGPU: false,
		},
		Buildings: BuildingsConfig{
			Enabled:     false,
			PatchKm:     3,
			OverpassURL: "https://overpass-api.de/api/interpreter",
			MaxAgeDays:  30,
			RequiresGPU: true,
			RoofMastM:   4,
			MaxMountM:   25,
		},
		Calibration: CalibrationConfig{
			MinLinks:          2,
			NeedsScore:        5,
			MaxOffsetM:        300,
			MinImprovementPct: 20,
			ReachDays:         14,
		},
		GPU: GPUConfig{
			Mode: "auto",
			Remote: GPURemoteConfig{
				BrokerAddr: "",
			},
		},
		Schedule: ScheduleConfig{
			Cron: "0 3 * * *",
		},
		Share: ShareConfig{
			TTLDays:    7,
			StoreDir:   "shared-plans",
			ListenAddr: "127.0.0.1:8081",
		},
		RemoteWorker: RemoteWorkerConfig{
			Token:             "",
			JobTimeoutSeconds: 1800,
		},
	}
}

// BuildingsConfig is the optional "Precision + buildings" tier: OSM
// buildings around each repeater, priced into every path (see
// internal/buildings). Off by default.
type BuildingsConfig struct {
	Enabled bool `yaml:"enabled"`
	// PatchKm is how far around each repeater buildings are pulled. 3 km is
	// the walk's rooftop aperture, so a repeater's own end of every path is
	// fully covered; receiver points further than that from any repeater
	// have no building data and pay nothing.
	PatchKm float64 `yaml:"patch_km"`
	// OverpassURL is the Overpass API endpoint the pull uses.
	OverpassURL string `yaml:"overpass_url"`
	// MaxAgeDays is how long a cached pull is reused before asking again.
	MaxAgeDays float64 `yaml:"max_age_days"`
	// RequiresGPU skips the tier when no GPU (local or remote) is available.
	// On by default: on CPU the building walk makes a whole-region pass
	// several times slower than Precision already is.
	RequiresGPU bool `yaml:"requires_gpu"`
	// RoofMastM is how far above the tallest roof within 30 m of a repeater
	// its observed links may raise its antenna (see calibration.Mount).
	RoofMastM float64 `yaml:"roof_mast_m"`
	// MaxMountM caps a repeater's antenna height above ground in this tier.
	MaxMountM float64 `yaml:"max_mount_m"`
}

// EnvVar is the environment variable Load checks for the config file path
// when no -config flag was given.
const EnvVar = "HOPREACH_CONFIG"

// DefaultPath is used when neither -config nor HOPREACH_CONFIG is set. A
// missing file at this bare default is not an error (see Load); the Docker
// image always sets HOPREACH_CONFIG explicitly, so this path is only ever
// actually used for a local/bare-metal run.
const DefaultPath = "config.yaml"

// resolvePath decides which config file path to use and whether it was
// explicitly requested (flag or env) as opposed to falling back to the bare
// default — Load treats a missing file differently in each case.
func resolvePath(flagVal string) (path string, explicit bool) {
	if flagVal != "" {
		return flagVal, true
	}
	if v := os.Getenv(EnvVar); v != "" {
		return v, true
	}
	return DefaultPath, false
}

// Load resolves the config file path (flagVal, then $HOPREACH_CONFIG, then
// DefaultPath), reads and parses it over top of Default(), validates the
// result, and returns it along with the path actually used. A missing file
// at an explicitly-requested path (flagVal or $HOPREACH_CONFIG) is a fatal
// error; missing only at the bare DefaultPath falls back to Default() with
// a logged notice.
func Load(flagVal string) (Config, string, error) {
	path, explicit := resolvePath(flagVal)

	data, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) && !explicit {
			fmt.Printf("config: no config file at %q, using built-in defaults\n", path)
			return Default(), path, nil
		}
		return Config{}, path, fmt.Errorf("config: reading %s: %w", path, err)
	}

	cfg := Default()
	if err := yaml.Unmarshal(data, &cfg); err != nil {
		return Config{}, path, fmt.Errorf("config: parsing %s: %w", path, err)
	}

	// Resolve corescope.scope_observation vs. its deprecated alias
	// corescope.scope_inference — see CoreScopeConfig's own doc comment.
	switch {
	case cfg.CoreScope.ScopeObservationRaw != nil:
		cfg.CoreScope.ScopeObservation = *cfg.CoreScope.ScopeObservationRaw
		if cfg.CoreScope.ScopeInferenceRaw != nil {
			log.Printf("config: %s sets both corescope.scope_observation and its deprecated alias corescope.scope_inference — using scope_observation, ignoring scope_inference", path)
		}
	case cfg.CoreScope.ScopeInferenceRaw != nil:
		cfg.CoreScope.ScopeObservation = *cfg.CoreScope.ScopeInferenceRaw
		log.Printf("config: %s uses the deprecated corescope.scope_inference key — rename it to corescope.scope_observation (same shape); using it for now", path)
	}

	if err := cfg.Validate(); err != nil {
		return Config{}, path, fmt.Errorf("config: %s: %w", path, err)
	}

	return cfg, path, nil
}

// Validate reports whether cfg is usable — deliberately light-touch (most
// fields are physical/business parameters with no wrong answer), catching
// only the handful of mistakes that would otherwise fail confusingly deep
// inside the pipeline (or, for GPU.Mode, silently do the wrong thing).
func (c Config) Validate() error {
	if c.OutputDir == "" {
		return fmt.Errorf("output_dir must not be empty")
	}
	if c.CoreScope.APIURL == "" {
		return fmt.Errorf("corescope.api_url must not be empty")
	}
	if c.CoreScope.ScopeObservation.Enabled && c.CoreScope.ScopeObservation.WindowHours <= 0 {
		return fmt.Errorf("corescope.scope_observation.window_hours must be positive when scope_observation.enabled is true")
	}
	if c.Coverage.ImageWidth <= 0 {
		return fmt.Errorf("coverage.image_width must be positive")
	}
	if c.Coverage.PrecisionWidth <= 0 {
		return fmt.Errorf("coverage.precision_width must be positive")
	}
	if c.Coverage.PrecisionChunkBudgetMB < 0 {
		return fmt.Errorf("coverage.precision_chunk_budget_mb must not be negative (0 means auto-size)")
	}
	switch c.GPU.Mode {
	case "auto", "cpu", "gpu":
	default:
		return fmt.Errorf("gpu.mode must be \"auto\", \"cpu\", or \"gpu\", got %q", c.GPU.Mode)
	}
	return nil
}
