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
      // As last left; the simulator's own start open.
      collapsibleHtml(title, body, key) {
        const was = H.keep.get(`fold.${key}`) || (key.startsWith("sim-") ? "open" : "shut");
        return `<details data-fold="${key}"${was === "open" ? " open" : ""}><summary>${title}</summary>${body}</details>`;
      },
      wireCollapsible(div) {
        const fold = div.querySelector("[data-fold]");
        fold?.addEventListener("toggle", () => H.keep.set(`fold.${fold.dataset.fold}`, fold.open ? "open" : "shut"));
      },
    };
    root.MCCoverageMap = {
      map,
      popupHtml: (p) => root.HopPopup.html(p, H),
      layersControl: { addOverlay() {}, removeLayer() {} },
      getPositionMode: () => H.tier,
      usesCalibratedPositions: (t) => t.startsWith("calibrated"),
      currentCoverageMeta: () => H.data?.meta.coverage[H.tier] || null,
      applySimulateDeclutter(on) {
        map.fire("simulatedeclutter", { on });
        H.hideReach("simulate", on);
      },
      setCoverageVisible: (on) => H.hideReach("choice", !on),
      isCoverageVisible: H.reachWanted,
      // The set-up worked out for a repeater, when that's what the map shows.
      setupOf(key) {
        const p = H.tier?.startsWith("calibrated") && markers.get((key || "").toLowerCase())?.feature.properties;
        return p ? { fittedHeightM: p.calibrated_height_m, fittedGainDb: p.calibrated_gain_db } : {};
      },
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

    // While something is being placed, a click is a spot on the ground even if
    // a repeater's pin is over it.
    const placing = () =>
      ["add-repeater", "area-coverage"].includes(root.PlanState.mode) ||
      root.SimState.placementMode !== "off" ||
      $("companion-pin-toggle").classList.contains("active");

    // Otherwise it goes to a repeater, a line or the bare map, depending on
    // what the planner is waiting for.
    function click(e) {
      if (placing()) return map.click(e);
      const m = markerAt(e),
        mode = root.PlanState.mode,
        pick = () => m.fire("click", { latlng: m.getLatLng(), originalEvent: e.originalEvent });
      if (m && (mode === "adjust-repeater" || mode === "connect-repeaters")) return pick();
      if (m && mode === "los") e.lngLat = new maplibregl.LngLat(m.getLatLng().lng, m.getLatLng().lat);
      else if (m && !map.ink.under(e.point)) return pick();
      map.click(e);
    }

    // Esc closes an open popup before anything else hears of it.
    addEventListener(
      "keydown",
      (e) => {
        const typing = e.target.closest?.("input, textarea, select, [contenteditable]");
        if (e.key !== "Escape" || typing || !gl.getContainer().querySelector(".tool-popup")) return;
        map.closePopup();
        e.stopPropagation();
      },
      true,
    );

    let hot = null;
    gl.on("mousemove", (e) => {
      const m = markerAt(e) || null,
        over = map.move(e),
        waiting = root.PlanState.mode !== "off";
      gl.getCanvas().style.cursor = placing() ? "crosshair" : m || over ? "pointer" : waiting ? "crosshair" : "";
      if (m === hot) return;
      hot?.fire("mouseout");
      hot = m;
      hot?.fire("mouseover");
    });

    return { map, repeaters, click, marker: (key) => markers.get(key), chain: () => root.PlanState.losChain };
  }
  root.HopTools = { create };
})(self);
