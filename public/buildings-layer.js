// The Buildings map layer's logic: which tiles of data/buildings/ a view
// needs, what a tile file holds, and how a building is drawn and described.
// The pipeline writes those files (internal/buildings/tiles.go) when the
// optional buildings tier is on; buildings-overlay.js draws them.
//
// Pure functions, no DOM, no fetch — exposes window.HopReachBuildingsLayer
// and is require()-able by tests/unit/buildings-layer.test.mjs.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.HopReachBuildingsLayer = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // Below this map zoom a town is thousands of buildings a few pixels each:
  // only the outlines of the ground the pull covered are drawn.
  const MIN_DRAW_ZOOM = 15;
  // Matches propagation.TallBuildingM: a building this tall is charged
  // anywhere on a path, not only near its ends.
  const TALL_M = 20;
  const MATERIALS = ["unknown material", "brick", "concrete", "stone", "timber", "metal", "glass", "lightweight", "mixed"];

  function tileXY(lat, lon, z) {
    const n = Math.pow(2, z);
    const x = Math.floor(((lon + 180) / 360) * n);
    const y = Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n);
    return [x, y];
  }

  // Keys ("x/y") of the index's tiles that overlap view {south, north,
  // west, east}. Only tiles the index lists are returned, so a view over
  // ground with no buildings asks the server for nothing.
  function tilesInView(view, index) {
    const z = index.zoom;
    const [x0, y0] = tileXY(view.north, view.west, z);
    const [x1, y1] = tileXY(view.south, view.east, z);
    const have = new Set(index.tiles);
    const out = [];
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (have.has(`${x}/${y}`)) out.push(`${x}/${y}`);
      }
    }
    return out;
  }

  // A tile file is {"b": [[heightM, material, lat, lon, lat, lon, ...], ...]}.
  function parseTile(json) {
    return (json.b || []).map((row) => {
      const ring = [];
      for (let i = 2; i + 1 < row.length; i += 2) ring.push([row[i], row[i + 1]]);
      return { heightM: row[0], material: row[1], ring };
    });
  }

  // Three height bands, lighter as taller, so tall buildings (the ones that
  // matter anywhere on a path) stand out against houses.
  function style(heightM) {
    if (heightM >= TALL_M) return { fillColor: "#f8fafc", fillOpacity: 0.85 };
    if (heightM >= 9) return { fillColor: "#cbd5e1", fillOpacity: 0.7 };
    return { fillColor: "#94a3b8", fillOpacity: 0.6 };
  }

  function describe(b) {
    const material = MATERIALS[b.material] || MATERIALS[0];
    const tall = b.heightM >= TALL_M ? " (tall: priced anywhere on a path)" : "";
    return `${Math.round(b.heightM)} m, ${material}${tall}`;
  }

  return { MIN_DRAW_ZOOM, tilesInView, parseTile, style, describe };
});
