// Draws the optional building layer as a "Buildings (OSM)" overlay, when the
// pipeline published one (buildings.enabled; see internal/buildings). The
// dashed outlines are the ground the pull covered, which is the only ground
// the "Precision + buildings" map knows buildings on; the footprints appear
// from zoom 15, loaded tile by tile for the view.
(function () {
  "use strict";
  const BL = window.HopReachBuildingsLayer;
  const { map, layersControl } = window.MCCoverageMap;
  const BASE = "data/buildings";

  // Above the coverage overlay (overlayPane, 400), below the road (440) and
  // label (450) panes and the markers.
  map.createPane("buildings");
  map.getPane("buildings").style.zIndex = 430;
  const renderer = L.canvas({ pane: "buildings" });
  const group = L.layerGroup();
  const outlines = L.layerGroup().addTo(group);
  const footprints = L.layerGroup().addTo(group);
  const loaded = new Map(); // tile key -> its layer, or null while loading
  let index = null;

  function drawTile(key, json) {
    if (!loaded.has(key)) return; // scrolled away while loading
    const layer = L.layerGroup(BL.parseTile(json).map((b) =>
      L.polygon(b.ring, { renderer, pane: "buildings", color: "#0f172a", weight: 0.5, ...BL.style(b.heightM) })
        .bindTooltip(BL.describe(b), { sticky: true })));
    loaded.set(key, layer);
    footprints.addLayer(layer);
  }

  function refresh() {
    if (!index || !map.hasLayer(group)) return;
    const b = map.getBounds();
    const want = map.getZoom() < BL.MIN_DRAW_ZOOM ? [] :
      BL.tilesInView({ south: b.getSouth(), north: b.getNorth(), west: b.getWest(), east: b.getEast() }, index);
    for (const [key, layer] of loaded) {
      if (want.includes(key)) continue;
      if (layer) footprints.removeLayer(layer);
      loaded.delete(key);
    }
    for (const key of want) {
      if (loaded.has(key)) continue;
      loaded.set(key, null);
      fetch(`${BASE}/${index.zoom}/${key}.json`)
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then((json) => drawTile(key, json))
        .catch((err) => { loaded.delete(key); console.warn(`buildings tile ${key}:`, err); });
    }
  }

  fetch(`${BASE}/index.json`)
    .then((r) => (r.ok ? r.json() : null))
    .then((ix) => {
      if (!ix) return; // the buildings tier is off on this instance
      index = ix;
      for (const p of ix.patches) {
        L.rectangle([[p.South, p.West], [p.North, p.East]], {
          renderer, pane: "buildings", color: "#cbd5e1", weight: 1, dashArray: "4 4", fill: false, interactive: false,
        }).addTo(outlines);
      }
      layersControl.addOverlay(group, "Buildings (OSM)");
    })
    .catch((err) => console.warn("buildings index:", err));
  map.on("moveend zoomend overlayadd", refresh);
})();
