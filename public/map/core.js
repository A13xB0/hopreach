// The 3D map: ground, coverage and repeaters. Everything else is drawn on top
// by the other files in this folder.
(function (root) {
  "use strict";
  const $ = (id) => document.getElementById(id),
    TIERS = ["calibrated_precision", "precision", "calibrated", "standard"];
  const esc = (t) => String(t).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`),
    plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? "" : "s"}`,
    day = (t) => new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  function ago(t) {
    const m = (Date.now() - Date.parse(t)) / 6e4;
    if (!(m >= 0)) return "not lately";
    if (m < 90) return `${plural(Math.round(m), "minute")} ago`;
    return m < 2880 ? `${plural(Math.round(m / 60), "hour")} ago` : `${plural(Math.round(m / 1440), "day")} ago`;
  }

  // Settings kept in this browser. Storage can be switched off, so it may forget.
  const keep = {
    get(k) {
      try {
        return localStorage.getItem(`hopreach.${k}`);
      } catch {
        return null;
      }
    },
    set(k, v) {
      try {
        localStorage.setItem(`hopreach.${k}`, v);
      } catch {
        /* not kept */
      }
    },
  };

  // MapLibre 5 drops a cancelled tile's controller while the tile is still in
  // its image queue, which then throws and stops loading. Keep it.
  function keepCancelledTiles() {
    maplibregl.RasterTileSource.prototype.abortTile = async (tile) => tile.abortController?.abort();
  }

  function create(cfg) {
    keepCancelledTiles();
    // prettier-ignore
    const H = {
      cfg, $, esc, plural, day, ago, keep, TIERS,
      mast: cfg.propagation.antennaHeightM,
      exag: +(keep.get("hills") || 1.8),
      tilt: false,
      calm: matchMedia("(prefers-reduced-motion: reduce)").matches,
      data: null,
      tier: "standard",
      shown: [],
    };
    const colours = root.HopMapStyle.colours(),
      dressers = [];
    const tiles = root.HopTiles.create({
      dem: cfg.demTileURLBase,
      colours: { weak: colours.weak, strong: colours.strong, full: cfg.propagation.marginGreenDb },
    });

    const map = (H.map = new maplibregl.Map({
      container: "map",
      style: root.HopMapStyle.build(colours),
      center: [cfg.mapCenter[1], cfg.mapCenter[0]],
      zoom: cfg.mapZoom - 1, // map tiles here are twice the size Leaflet's were
      pitch: 0,
      maxPitch: 75,
      minZoom: 3,
      boxZoom: false,
      attributionControl: false,
      canvasContextAttributes: { antialias: true },
      fadeDuration: 0,
    }));
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-left");
    map.addControl(
      new maplibregl.AttributionControl({
        compact: true,
        customAttribution:
          '<a href="https://github.com/A13xB0/hopreach">HopReach</a> <span id="version-tag"></span>, <a href="analytics.html">Analytics</a>' +
          (cfg.propagation.clutterUrl
            ? ', trees and buildings: <a href="https://esa-worldcover.org">© ESA WorldCover project 2021</a>, contains modified Copernicus Sentinel data (2021)'
            : ""),
      }),
    );
    // Shut until someone opens it; MapLibre starts with it open.
    const credits = map.getContainer().querySelector(".maplibregl-ctrl-attrib");
    credits?.classList.remove("maplibregl-compact-show");
    credits?.removeAttribute("open");

    const ground = () => map.setTerrain(H.tilt ? { source: "ground", exaggeration: H.exag } : null);
    H.beam = root.HopBeam.create(map, () => (H.tilt ? H.exag : 0));
    map.on("style.load", () => {
      ground();
      root.HopHills.dress(map);
      map.addLayer(H.beam.layer);
      for (const f of dressers) f();
    });
    // dress(f) runs f once the map can take layers.
    H.dress = (f) => {
      dressers.push(f);
      if (map.getLayer("beam")) f();
    };
    H.setHills = (times) => {
      H.exag = times;
      keep.set("hills", times);
      if (H.tilt) ground();
    };
    // The 3D button. Tilting the map by hand turns 3D on too, without moving it.
    H.setTilt = (on, byHand) => {
      H.tilt = on;
      ground();
      if (!byHand) map.easeTo({ pitch: on ? 52 : 0, bearing: on ? map.getBearing() : 0, duration: H.calm ? 0 : 700 });
      H.onTilt?.();
    };
    map.on("pitch", (e) => {
      if (!H.tilt && e.originalEvent && map.getPitch() > 1) H.setTilt(true, true);
    });

    // No scopes picked is the whole map; several are added together.
    H.useScopes = (names, tier) => {
      const { coverage, scope_coverage: scoped } = H.data.meta,
        whole = coverage[tier] || coverage[TIERS.find((t) => coverage[t])],
        green = cfg.propagation.marginGreenDb,
        use = names.length ? names.map((n) => scoped[n]).filter(Boolean) : [whole].filter(Boolean),
        fields = use.map((c) => root.HopField.serverField(c, green));
      H.field = fields.length === 1 ? fields[0] : root.HopScopes.together(fields);
      tiles.use(use);
      map.getSource("reach")?.setTiles([`reach://{z}/{x}/{y}?${Date.now()}`]);
    };
    // Several things can hide the coverage; it shows when none of them does.
    const hiddenBy = new Set(),
      apply = () =>
        map.getLayer("reach") && map.setLayoutProperty("reach", "visibility", hiddenBy.size ? "none" : "visible");
    H.dress(apply);
    H.hideReach = (why, on) => {
      on ? hiddenBy.add(why) : hiddenBy.delete(why);
      apply();
    };
    H.reachShown = () => !hiddenBy.size;
    H.reachWanted = () => !hiddenBy.has("choice");

    H.repeaters = (list) => {
      H.shown = list;
      const features = list.map((r) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [r.lon, r.lat] },
        properties: { name: r.name },
      }));
      map.getSource("repeaters")?.setData({ type: "FeatureCollection", features });
    };
    H.dress(() => H.repeaters(H.shown));

    // The path one signal takes, drawn between its two masts.
    H.path = (slice) =>
      H.beam.set(
        root.HopBeam.fromSlice(slice, { clear: colours.beam, blocked: colours.blocked, edge: colours.edging }),
      );

    // The view to open on: the area in the settings, or every repeater, centred
    // in the part of the map no panel covers.
    H.showAll = (list) => {
      // Leaves out the odd repeater with a wrong position.
      const ends = (k) => {
        const v = list.map((r) => r[k]).sort((a, b) => a - b),
          odd = Math.floor(v.length * 0.005);
        return [v[odd], v[v.length - 1 - odd]];
      };
      let area = cfg.mapArea;
      if (!area) {
        if (!list.length) return;
        const [s, n] = ends("lat"),
          [w, e] = ends("lon");
        area = [s, w, n, e];
      }
      const [s, w, n, e] = area,
        box = map.getContainer().getBoundingClientRect(),
        side = document.querySelector(".stack")?.getBoundingClientRect(),
        covered = side?.width && side.width < box.width / 3 ? box.right - side.left : 0;
      map.fitBounds([[w, s], [e, n]], { padding: { top: 12, bottom: 12, left: 12, right: 12 + covered }, maxZoom: 9, duration: 0 }); // prettier-ignore
    };

    // The nearest town or village the map has loaded, or "" if there's none.
    H.nameOf = (p) => {
      if (!map.getSource("map")) return "";
      const pull = { city: 0.4, town: 0.5, village: 0.8, hamlet: 1 };
      let name = "",
        least = 10;
      for (const f of map.querySourceFeatures("map", { sourceLayer: "place" })) {
        const k = pull[f.properties.class];
        if (!k || f.geometry.type !== "Point") continue;
        const [lon, lat] = f.geometry.coordinates,
          d = root.HopReach.kmBetween(p, { lat, lon }) * k;
        if (d < least) [least, name] = [d, f.properties["name:en"] || f.properties.name];
      }
      return name;
    };
    return H;
  }
  root.HopMap = { create };
})(self);
