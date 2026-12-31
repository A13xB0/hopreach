// The map: relief first, then water, woods, roads and names, in light and dark.
(function (root) {
  "use strict";
  const LOOK = {
    light: {
      land: "#F1F3EC", wood: "#DDE5D3", water: "#C3CDD9", road: "#FFFFFF", edge: "#C9CFC6", town: "#E3E3DC", ink: "#0A1424", soft: "#4C5B73", halo: "rgba(244,247,252,.9)", shade: "#33415C", shine: "#FFFFFF", sky: "#DCE7F5", haze: "#F4F7FC",
      weak: [112, 178, 240, 105], strong: [0, 84, 178, 185], worked: "#005EB8", partly: "#C98200", failed: "#D3302F", quietDot: "#8793A6", dot: "#0A1424", ring: "#FFFFFF", beam: [0.0, 0.3, 0.72, 1], blocked: [0.86, 0.16, 0.16, 1], edging: [1, 1, 1, 0.95],
    },
    dark: {
      land: "#101C2C", wood: "#132330", water: "#070E1A", road: "#33445F", edge: "#1A2940", town: "#1A2940", ink: "#E6EDF7", soft: "#9DB0CB", halo: "rgba(10,20,36,.85)", shade: "#02060C", shine: "#4B6388", sky: "#0A1424", haze: "#16243B",
      weak: [30, 92, 160, 120], strong: [86, 180, 245, 190], worked: "#3B9BE8", partly: "#D9971E", failed: "#F0554C", quietDot: "#5F718D", dot: "#FFFFFF", ring: "#0A1424", beam: [1, 1, 1, 1], blocked: [1, 0.36, 0.33, 1], edging: [0.04, 0.08, 0.14, 0.9],
    },
  };

  // A site's theme can change any of these: --map-water: #123456, or for the
  // coverage colours --map-strong: 0 84 178 185.
  function colours(theme) {
    const css = getComputedStyle(document.documentElement), out = { ...LOOK[theme] };
    for (const k in out) { const v = css.getPropertyValue(`--map-${k}`).trim(); if (v) out[k] = Array.isArray(out[k]) ? v.split(/\s+/).map(Number) : v; }
    return out;
  }

  function build(theme, ownHeights, heights = ownHeights || `${location.origin}/dem-tiles/{z}/{x}/{y}.png`) {
    const c = colours(theme), v = { source: "map" }, font = ["Noto Sans Regular"], bold = ["Noto Sans Bold"];
    const halo = { "text-halo-color": c.halo, "text-halo-width": 1.4 };
    const road = (id, classes, min, w) => ({ id, type: "line", ...v, "source-layer": "transportation", minzoom: min, filter: ["match", ["get", "class"], classes, true, false], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": theme === "light" && min < 9 ? "#FBFBF7" : c.road, "line-opacity": 0.85, "line-width": ["interpolate", ["exponential", 1.5], ["zoom"], min, 0.6, 16, w] } });
    const place = (id, classes, min, max, size, f) => ({ id, type: "symbol", ...v, "source-layer": "place", minzoom: min, maxzoom: max, filter: ["match", ["get", "class"], classes, true, false], layout: { "text-field": ["coalesce", ["get", "name:en"], ["get", "name"]], "text-font": f, "text-size": size, "text-max-width": 8, "symbol-sort-key": ["get", "rank"] }, paint: { "text-color": c.ink, ...halo } });
    return {
      version: 8, glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
      sources: {
        map: { type: "vector", url: "https://tiles.openfreemap.org/planet" },
        hills: { type: "raster-dem", tiles: [heights], tileSize: 256, maxzoom: 12, encoding: "terrarium", attribution: "Heights: Mapzen, AWS" },
        ground: { type: "raster-dem", tiles: [heights], tileSize: ownHeights ? 512 : 256, maxzoom: 11, encoding: "terrarium" },
        reach: { type: "raster", tiles: ["reach://{z}/{x}/{y}"], tileSize: 256, minzoom: 4, maxzoom: 12 },
        one: { type: "raster", tiles: ["one://{z}/{x}/{y}"], tileSize: 256, minzoom: 4, maxzoom: 11 },
        measured: { type: "geojson", data: { type: "FeatureCollection", features: [] }, attribution: 'Measurements: <a href="https://meshmapper.net">MeshMapper</a>' },
        picked: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
        repeaters: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
      },
      sky: { "sky-color": c.sky, "horizon-color": c.haze, "fog-color": c.haze, "sky-horizon-blend": 0.6, "horizon-fog-blend": 0.6, "fog-ground-blend": 0.75 },
      layers: [
        { id: "land", type: "background", paint: { "background-color": c.land } },
        { id: "wood", type: "fill", ...v, "source-layer": "landcover", filter: ["==", ["get", "class"], "wood"], paint: { "fill-color": c.wood, "fill-opacity": 0.8 } },
        { id: "town", type: "fill", ...v, "source-layer": "landuse", filter: ["match", ["get", "class"], ["residential", "suburb", "neighbourhood"], true, false], paint: { "fill-color": c.town } },
        { id: "water", type: "fill", ...v, "source-layer": "water", paint: { "fill-color": c.water } },
        { id: "reach", type: "raster", source: "reach", paint: { "raster-opacity": 1, "raster-fade-duration": 150, "raster-resampling": "linear" } },
        { id: "one", type: "raster", source: "one", layout: { visibility: "none" }, paint: { "raster-fade-duration": 0 } },
        { id: "relief", type: "hillshade", source: "hills", paint: { "hillshade-exaggeration": theme === "light" ? 0.55 : 0.7, "hillshade-shadow-color": c.shade, "hillshade-highlight-color": c.shine, "hillshade-accent-color": c.shade, "hillshade-illumination-direction": 315 } },
        { id: "river", type: "line", ...v, "source-layer": "waterway", minzoom: 9, paint: { "line-color": c.water, "line-width": 1.2 } },
        road("minor", ["minor", "service", "tertiary", "secondary"], 11, 9), road("primary", ["primary", "trunk"], 8, 13), road("motorway", ["motorway"], 6, 15),
        { id: "measured", type: "fill", source: "measured", layout: { visibility: "none" }, paint: { "fill-color": ["match", ["get", "kind"], "worked", c.worked, "better", c.worked, "partly", c.partly, "agrees", c.quietDot, c.failed], "fill-opacity": ["case", ["==", ["get", "kind"], "agrees"], 0.25, ["get", "sure"], 0.88, 0.45] } },
        { id: "picked", type: "line", source: "picked", paint: { "line-color": c.ink, "line-width": 3 } },
        { id: "peak", type: "symbol", ...v, "source-layer": "mountain_peak", minzoom: 9, layout: { "text-field": ["concat", ["get", "name"], "\n", ["to-string", ["get", "ele"]], " m"], "text-font": ["Noto Sans Italic"], "text-size": 11, "text-max-width": 7, "symbol-sort-key": ["get", "rank"] }, paint: { "text-color": c.soft, ...halo } },
        place("village", ["village", "suburb"], 10, 16, 12, font), place("townname", ["town"], 7, 16, 13, font), place("city", ["city"], 5, 14, 16, bold),
        { id: "repeaters", type: "circle", source: "repeaters", paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, 2.6, 9, 5, 13, 8], "circle-color": ["case", ["get", "on"], c.dot, c.quietDot], "circle-stroke-color": c.ring, "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 6, 0.8, 10, 2], "circle-opacity": ["case", ["get", "on"], 1, 0.7] } },
        { id: "names", type: "symbol", source: "repeaters", minzoom: 11, filter: ["get", "on"], layout: { "text-field": ["get", "name"], "text-font": bold, "text-size": 11, "text-offset": [0, 1.1], "text-anchor": "top", "text-optional": true }, paint: { "text-color": c.ink, ...halo } },
      ],
    };
  }
  root.HopMapStyle = { colours, build };
})(self);
