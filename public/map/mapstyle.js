// The map: relief first, then water, woods, roads and names.
(function (root) {
  "use strict";
  const LOOK = {
    land: "#1b1b1b",
    wood: "#1e211e",
    town: "#262626",
    water: "#4a545c",
    road: "#6b6b6b",
    ink: "#E6EDF7",
    soft: "#9DB0CB",
    halo: "rgba(10,20,36,.85)",
    sky: "#0A1424",
    haze: "#16243B",
    weak: [249, 115, 22, 190],
    strong: [34, 197, 94, 190],
    beam: [1, 1, 1, 1],
    blocked: [1, 0.36, 0.33, 1],
    edging: [0.04, 0.08, 0.14, 0.9],
  };

  // A site's theme can change any of these: --map-water: #123456, or for the
  // coverage colours --map-strong: 34 197 94 190.
  function colours() {
    const css = getComputedStyle(document.documentElement),
      out = { ...LOOK };
    for (const k in out) {
      const v = css.getPropertyValue(`--map-${k}`).trim();
      if (v) out[k] = Array.isArray(out[k]) ? v.split(/\s+/).map(Number) : v;
    }
    return out;
  }

  function build(c) {
    const v = { source: "map" },
      font = ["Noto Sans Regular"],
      bold = ["Noto Sans Bold"];
    const halo = { "text-halo-color": c.halo, "text-halo-width": 1.4 };
    const road = (id, classes, min, w) => ({
      id,
      type: "line",
      ...v,
      "source-layer": "transportation",
      minzoom: min,
      filter: ["match", ["get", "class"], classes, true, false],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": c.road,
        "line-opacity": 0.85,
        "line-width": ["interpolate", ["exponential", 1.5], ["zoom"], min, 0.6, 16, w],
      },
    });
    const place = (id, classes, min, max, size, f) => ({
      id,
      type: "symbol",
      ...v,
      "source-layer": "place",
      minzoom: min,
      maxzoom: max,
      filter: ["match", ["get", "class"], classes, true, false],
      layout: {
        "text-field": ["coalesce", ["get", "name:en"], ["get", "name"]],
        "text-font": f,
        "text-size": size,
        "text-max-width": 8,
        "symbol-sort-key": ["get", "rank"],
      },
      paint: { "text-color": c.ink, ...halo },
    });
    return {
      version: 8,
      glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
      sources: {
        map: { type: "vector", url: "https://tiles.openfreemap.org/planet" },
        ground: {
          type: "raster-dem",
          tiles: ["heights://{z}/{x}/{y}"],
          tileSize: 512,
          maxzoom: 11,
          encoding: "terrarium",
          attribution: "Heights: Mapzen, AWS",
        },
        reach: { type: "raster", tiles: ["reach://{z}/{x}/{y}"], tileSize: 256, minzoom: 4, maxzoom: 12 },
        repeaters: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
      },
      sky: {
        "sky-color": c.sky,
        "horizon-color": c.haze,
        "fog-color": c.haze,
        "sky-horizon-blend": 0.6,
        "horizon-fog-blend": 0.6,
        "fog-ground-blend": 0.75,
      },
      layers: [
        { id: "land", type: "background", paint: { "background-color": c.land } },
        {
          id: "wood",
          type: "fill",
          ...v,
          "source-layer": "landcover",
          filter: ["==", ["get", "class"], "wood"],
          paint: { "fill-color": c.wood, "fill-opacity": 0.8 },
        },
        {
          id: "town",
          type: "fill",
          ...v,
          "source-layer": "landuse",
          filter: ["match", ["get", "class"], ["residential", "suburb", "neighbourhood"], true, false],
          paint: { "fill-color": c.town },
        },
        { id: "water", type: "fill", ...v, "source-layer": "water", paint: { "fill-color": c.water } },
        {
          id: "reach",
          type: "raster",
          source: "reach",
          paint: { "raster-opacity": 1, "raster-fade-duration": 150, "raster-resampling": "linear" },
        },
        {
          id: "river",
          type: "line",
          ...v,
          "source-layer": "waterway",
          minzoom: 9,
          paint: { "line-color": c.water, "line-width": 1.2 },
        },
        road("minor", ["minor", "service", "tertiary", "secondary"], 11, 9),
        road("primary", ["primary", "trunk"], 8, 13),
        road("motorway", ["motorway"], 6, 15),
        {
          id: "peak",
          type: "symbol",
          ...v,
          "source-layer": "mountain_peak",
          minzoom: 9,
          layout: {
            "text-field": ["concat", ["get", "name"], "\n", ["to-string", ["get", "ele"]], " m"],
            "text-font": ["Noto Sans Italic"],
            "text-size": 11,
            "text-max-width": 7,
            "symbol-sort-key": ["get", "rank"],
          },
          paint: { "text-color": c.soft, ...halo },
        },
        place("village", ["village", "suburb"], 10, 16, 12, font),
        place("townname", ["town"], 7, 16, 13, font),
        place("city", ["city"], 5, 14, 16, bold),
        // Nothing is drawn here: pins.js stands the repeaters up. Lines go under it.
        { id: "repeaters", type: "circle", source: "repeaters", layout: { visibility: "none" } },
        {
          id: "names",
          type: "symbol",
          source: "repeaters",
          minzoom: 11,
          layout: {
            "text-field": ["get", "name"],
            "text-font": bold,
            "text-size": 11,
            "text-offset": [0, 1.1],
            "text-anchor": "top",
            "text-optional": true,
          },
          paint: { "text-color": c.ink, ...halo },
        },
      ],
    };
  }
  root.HopMapStyle = { colours, build };
})(self);
