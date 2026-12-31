// Loads what the map shows and works out each repeater's place, scopes and
// status. Any of the files may be missing on a new install.
(function (root, factory) {
  if (typeof module === "object" && module.exports)
    module.exports = factory(require("../measured.js"), require("./chance.js"));
  else root.HopData = factory(root.HopReachMeasured, root.HopChance);
})(typeof self !== "undefined" ? self : this, function (M, C) {
  "use strict";
  const NO_GEOJSON = { type: "FeatureCollection", features: [] };

  async function get(url) {
    const r = await fetch(`${url}?t=${Date.now()}`);
    if (!r.ok) throw new Error(`${url}: ${r.status}`);
    return r.json();
  }

  // The scopes a repeater carries: what it says it uses, and what it was heard passing on.
  const scopesOf = (p) => [
    ...new Set([...(p.default_scope ? [p.default_scope] : []), ...(p.observed_scopes || p.inferred_scopes || [])]),
  ];

  function repeater(feature) {
    const { geometry, properties: p } = feature;
    const [lon, lat] = geometry.coordinates;
    return {
      feature,
      key: (p.public_key || "").toLowerCase(),
      name: p.name || "Unnamed",
      status: p.status,
      scopes: scopesOf(p),
      told: { lat, lon },
      worked:
        p.calibrated_lat != null && p.calibrated_lon != null ? { lat: p.calibrated_lat, lon: p.calibrated_lon } : null,
    };
  }

  // heard.json is optional: which repeaters heard each measured square.
  function measured(json, heard) {
    const { cells, grid } = M.decode(json);
    for (const c of cells) {
      c.lat = (c.row + 0.5) * grid.lat;
      c.lon = (c.col + 0.5) * grid.lon;
      c.result = M.resultOf(c);
      c.by = (heard?.squares[`${c.row}_${c.col}`] || []).map((i) => heard.repeaters[i][1]);
    }
    return { cells, grid, rates: C.rates(cells, (c) => c.result === "worked") };
  }

  async function load(cfg) {
    const maybe = (p) => p.catch(() => null);
    const [geojson, meta, m, heard] = await Promise.all([
      get(cfg.dataUrl).catch(() => NO_GEOJSON),
      maybe(get(cfg.metaUrl)),
      cfg.measured ? maybe(get("data/measured.json")) : null,
      cfg.measured ? maybe(get("data/heard.json")) : null,
    ]);
    const found = m
      ? measured(m, heard)
      : { cells: [], grid: { lat: 0.0025, lon: 0.005 }, rates: C.rates([], () => false) };
    return {
      geojson,
      meta: { coverage: {}, scope_coverage: {}, ...meta },
      ready: !!meta,
      hasMeasured: !!m,
      knowsHearers: !!heard,
      repeaters: geojson.features.map(repeater),
      ...found,
    };
  }
  return { load, repeater, measured, scopesOf };
});
