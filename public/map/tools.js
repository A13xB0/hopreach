// Gives the planner and simulator the map they expect: a stand-in for Leaflet
// (gl-toolmap.js) and one marker for each repeater. Must run before planner.js.
(function (root) {
  "use strict";

  function create(H) {
    const { map: gl, $ } = H,
      map = new L.ToolMap(gl, $("shelf")),
      markers = new Map(),
      group = L.layerGroup();

    root.HopReachMapControls = {
      collapsibleHtml: (title, body) => `<details><summary>${title}</summary>${body}</details>`,
      wireCollapsible: () => {}, // <details> opens and closes itself
    };
    root.MCCoverageMap = {
      map,
      popupHtml: (p) => root.HopPopup.html(p, H),
      layersControl: { addOverlay() {}, removeLayer() {} },
      getPositionMode: () => H.tier,
      usesCalibratedPositions: (t) => t.startsWith("calibrated"),
      currentCoverageMeta: () => H.data?.meta.coverage[H.tier] || null,
      applySimulateDeclutter: (on) => map.fire("simulatedeclutter", { on }),
      setCoverageVisible: H.showReach,
      isCoverageVisible: H.reachShown,
      repeaterLatLng: (key) => markers.get((key || "").toLowerCase())?.getLatLng() || null,
    };
    H.dress(() => map.dress());

    // pins.js draws the repeaters; these only listen for clicks and hovers.
    function repeaters(list, geojson) {
      markers.clear();
      group.clearLayers();
      for (const r of list) {
        const m = new L.Layer(),
          at = L.latLng(r.lat, r.lon);
        m.feature = r.feature;
        m.getLatLng = () => at;
        m.bindPopup(root.HopPopup.html(r.feature.properties, H));
        markers.set(r.key, m);
        group.addLayer(m);
      }
      group.addTo(map);
      root.onRepeatersLoaded({ ...geojson, features: list.map((r) => r.feature) }, group);
      map.fire("repeatersrendered");
    }
    const markerAt = (e) => markers.get(H.repeaterAt(e)?.key);

    // A click goes to a repeater, a line or the bare map, depending on what
    // the planner is waiting for.
    function click(e) {
      const m = markerAt(e),
        mode = root.PlanState.mode,
        pick = () => m.fire("click", { latlng: m.getLatLng(), originalEvent: e.originalEvent });
      if (m && (mode === "adjust-repeater" || mode === "connect-repeaters")) return pick();
      if (m && mode === "los") e.lngLat = new maplibregl.LngLat(m.getLatLng().lng, m.getLatLng().lat);
      else if (m && !map.ink.under(e.point)) return pick();
      map.click(e);
    }

    let hot = null;
    gl.on("mousemove", (e) => {
      const m = markerAt(e) || null,
        over = map.move(e),
        placing = root.PlanState.mode !== "off";
      gl.getCanvas().style.cursor = m || over ? "pointer" : placing ? "crosshair" : "";
      if (m === hot) return;
      hot?.fire("mouseout");
      hot = m;
      hot?.fire("mouseover");
    });

    return { map, repeaters, click, marker: (key) => markers.get(key), chain: () => root.PlanState.losChain };
  }
  root.HopTools = { create };
})(self);
