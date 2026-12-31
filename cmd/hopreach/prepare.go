package main

import (
	"encoding/json"
	"fmt"
	"log"
	"net/netip"
	"os"
	"strings"
	"text/template"

	yconfig "hopreach/internal/config"
)

// These paths are container-internal plumbing, not user configuration —
// they mirror nginx/cron's own fixed layout inside the image, set up by
// Dockerfile, and have no meaning for a non-containerized run (which never
// passes -prepare).
const (
	configJSPath      = "/usr/share/nginx/html/config.js"
	nginxConfTemplate = "/etc/nginx/conf.d/default.conf.template"
	nginxConfOut      = "/etc/nginx/conf.d/default.conf"
	cronFilePath      = "/etc/cron.d/hopreach"
)

// runPrepare renders every file the container needs at startup but that
// depends on config.yaml — replacing the old envsubst-based templating with
// plain Go, now that config.yaml (not four dozen env vars) is what actually
// holds these values. configPath is embedded in the cron file so the cron
// daemon's child processes (which don't inherit the container's own
// environment) know where to find it.
//
// Branding (theme, logo, home link) and the discovery manifest are
// cosmetic: a problem with them is logged and the site starts with the
// built-in look, rather than a typo in a logo path taking the map down.
func runPrepare(yc yconfig.Config, configPath string) error {
	logoURL, err := installLogo(yc.Site.Logo, webRoot)
	if err != nil {
		log.Printf("hopreach: -prepare: WARNING: %v — starting without a logo", err)
	}
	if err := installTheme(yc.Site.ThemeCSS, webRoot); err != nil {
		log.Printf("hopreach: -prepare: WARNING: %v — starting with the built-in theme", err)
	}
	if err := checkLogoURL(yc.Site.Logo); err != nil {
		log.Printf("hopreach: -prepare: WARNING: %v", err)
	}
	if err := checkHomeURL(yc.Site.HomeURL); err != nil {
		log.Printf("hopreach: -prepare: WARNING: %v", err)
	}
	if err := writeDiscovery(yc, webRoot); err != nil {
		log.Printf("hopreach: -prepare: WARNING: %s: %v", discoveryPath, err)
	}
	if err := writeConfigJS(buildJSConfig(yc, logoURL)); err != nil {
		return fmt.Errorf("config.js: %w", err)
	}
	if err := writeNginxConf(yc); err != nil {
		return fmt.Errorf("nginx config: %w", err)
	}
	if err := writeCronFile(yc, configPath); err != nil {
		return fmt.Errorf("cron file: %w", err)
	}
	return nil
}

// jsConfig mirrors window.HOPREACH_CONFIG's shape (see public/config.js,
// the local-development copy of this same structure) — built and
// json.Marshal'd rather than text-templated, so site names/subtitles with
// quotes or other special characters are always encoded safely.
type jsConfig struct {
	SiteName       string    `json:"siteName"`
	SiteSubtitle   string    `json:"siteSubtitle"`
	MapCenter      []float64 `json:"mapCenter"`
	MapZoom        int       `json:"mapZoom"`
	ClusterMarkers bool      `json:"clusterMarkers"`
	DataURL        string    `json:"dataUrl"`
	MetaURL        string    `json:"metaUrl"`
	DemZoom        int       `json:"demZoom"`
	DemTileURLBase string    `json:"demTileURLBase"`
	// CARTO's raster basemaps (the Dark base layer and its label/road
	// overlays) require an API key; without one every tile carries an
	// "API KEY REQUIRED" watermark. Empty means anonymous tiles.
	CartoApiKey string `json:"cartoApiKey"`
	// Measured says there is a data/measured.json to offer as a layer.
	Measured bool `json:"measured"`
	// The real CoreScope instance this deployment pulls repeater/reach data
	// from — exposed so the frontend can link out to it (e.g. "Replay a
	// real CoreScope packet"'s own description) rather than hardcoding one
	// specific installation's URL into the client, which would be wrong
	// for anyone else's deployment pointed at a different instance.
	CorescopeURL string `json:"corescopeUrl"`
	// Header branding — see public/site-brand.js. LogoURL is what
	// installLogo resolved site.logo to; "" means no logo.
	LogoURL     string `json:"logoUrl"`
	HomeURL     string `json:"homeUrl"`
	Propagation struct {
		FrequencyMhz     float64 `json:"frequencyMhz"`
		TxPowerDbm       float64 `json:"txPowerDbm"`
		TxAntennaGainDbi float64 `json:"txAntennaGainDbi"`
		RxAntennaGainDbi float64 `json:"rxAntennaGainDbi"`
		RxSensitivityDbm float64 `json:"rxSensitivityDbm"`
		FadeMarginDb     float64 `json:"fadeMarginDb"`
		AntennaHeightM   float64 `json:"antennaHeightM"`
		RxHeightM        float64 `json:"rxHeightM"`
		MaxRangeKm       float64 `json:"maxRangeKm"`
		MarginGreenDb    float64 `json:"marginGreenDb"`
	} `json:"propagation"`
}

func buildJSConfig(yc yconfig.Config, logoURL string) jsConfig {
	var c jsConfig
	c.SiteName = yc.Site.Name
	c.Measured = yc.MeshMapper.APIKey != ""
	c.SiteSubtitle = yc.Site.Subtitle
	c.LogoURL = logoURL
	c.HomeURL = yc.Site.HomeURL
	c.MapCenter = []float64{yc.Map.CenterLat, yc.Map.CenterLon}
	c.MapZoom = yc.Map.Zoom
	c.ClusterMarkers = yc.Map.ClusterMarkers
	c.DataURL = "data/repeaters.geojson"
	c.MetaURL = "data/meta.json"
	c.DemZoom = yc.Terrain.DEMZoom
	// Always proxied same-origin through nginx (see nginxConfTemplate),
	// never the upstream tile host directly — see terrain.js for why
	// (CORS/canvas).
	c.DemTileURLBase = "/dem-tiles"
	// The environment wins over config.yaml for this one value because a
	// tile key is deployment identity, not pipeline configuration - the
	// docker-compose file passes CARTO_API_KEY straight through so an
	// operator never has to maintain a config.yaml override just for it.
	c.CartoApiKey = yc.Map.CartoAPIKey
	if v := os.Getenv("CARTO_API_KEY"); v != "" {
		c.CartoApiKey = v
	}
	c.CorescopeURL = yc.CoreScope.APIURL
	c.Propagation.FrequencyMhz = yc.Propagation.FrequencyMHz
	c.Propagation.TxPowerDbm = yc.Propagation.TxPowerDBm
	c.Propagation.TxAntennaGainDbi = yc.Propagation.TxAntennaGainDB
	c.Propagation.RxAntennaGainDbi = yc.Propagation.RxAntennaGainDB
	c.Propagation.RxSensitivityDbm = yc.Propagation.RxSensitivityDB
	c.Propagation.FadeMarginDb = yc.Propagation.FadeMarginDB
	c.Propagation.AntennaHeightM = yc.Propagation.AntennaHeightM
	c.Propagation.RxHeightM = yc.Propagation.RxHeightM
	c.Propagation.MaxRangeKm = yc.Propagation.MaxRangeKm
	c.Propagation.MarginGreenDb = yc.Propagation.MarginGreenDB
	return c
}

func writeConfigJS(c jsConfig) error {
	body, err := json.MarshalIndent(c, "", "  ")
	if err != nil {
		return err
	}

	out := "// Generated at container startup by `hopreach -prepare` from config.yaml.\n" +
		"// See public/config.js for the local-development default.\n" +
		"window.HOPREACH_CONFIG = " + string(body) + ";\n"

	return os.WriteFile(configJSPath, []byte(out), 0o644)
}

// nginxTemplateData is the fields available to nginxConfTemplate.
type nginxTemplateData struct {
	CoreScopeAPIURL string
	Resolvers       string // DNS servers, as nginx's resolver directive takes them
}

const resolvConfPath = "/etc/resolv.conf"

// dockerDNS is Docker's own resolver, on every compose network.
const dockerDNS = "127.0.0.11"

// resolvers lists the nameservers in a resolv.conf the way nginx wants them.
func resolvers(resolvConf string) string {
	var out []string
	for _, line := range strings.Split(resolvConf, "\n") {
		f := strings.Fields(line)
		if len(f) < 2 || f[0] != "nameserver" {
			continue
		}
		ip, err := netip.ParseAddr(f[1])
		switch {
		case err != nil || ip.Zone() != "": // nginx can't use a scoped address
		case ip.Is6():
			out = append(out, "["+ip.String()+"]")
		default:
			out = append(out, ip.String())
		}
	}
	if len(out) == 0 {
		return dockerDNS
	}
	return strings.Join(out, " ")
}

func writeNginxConf(yc yconfig.Config) error {
	tmplBytes, err := os.ReadFile(nginxConfTemplate)
	if err != nil {
		return err
	}
	tmpl, err := template.New("default.conf").Parse(string(tmplBytes))
	if err != nil {
		return fmt.Errorf("parsing %s: %w", nginxConfTemplate, err)
	}

	f, err := os.Create(nginxConfOut)
	if err != nil {
		return err
	}
	defer f.Close()

	resolvConf, err := os.ReadFile(resolvConfPath)
	if err != nil {
		log.Printf("hopreach: -prepare: WARNING: %v — using Docker's DNS", err)
	}
	return tmpl.Execute(f, nginxTemplateData{
		CoreScopeAPIURL: yc.CoreScope.APIURL,
		Resolvers:       resolvers(string(resolvConf)),
	})
}

func writeCronFile(yc yconfig.Config, configPath string) error {
	content := fmt.Sprintf(
		"HOPREACH_CONFIG=%s\n"+
			"%s root /app/hopreach >> /var/log/fetch.log 2>&1\n"+
			"17 4 * * * root /app/hopreach-shareapi -prune >> /var/log/prune.log 2>&1\n",
		configPath, yc.Schedule.Cron,
	)
	if err := os.WriteFile(cronFilePath, []byte(content), 0o644); err != nil {
		return err
	}
	return os.Chmod(cronFilePath, 0o644)
}
