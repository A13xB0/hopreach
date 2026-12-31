// Brings today's planner and simulator onto the 3D map. Their markup and code
// are the same files the current page uses.
(function (root) {
  "use strict";
  const PARTS = ["map-tools", "sim-transport", "companion-pin-hint", "plan-panel", "sim-panel", "sim-modal-backdrop", "sim-rankings-fullwindow"];
  const SCRIPTS = "meshsim-scenario meshsim-bridge mesh-api mesh-frame sim-state sim-constants sim-topology sim-rankings sim-links sim-modals sim-window sim-nodes sim-setups sim-panel sim-nodes-modal sim-run sim-inspector sim-transport sim-map-controls sim-policy sim-optimize sim-episode sim-realtime sim-replay plan-state plan-los plan-neighbors plan-kml plan-connect plan-area coverage-ramp planner evidence simulator".split(" ");
  const GOALS = {
    "add-repeater": ["Add a repeater", "See what it would cover"],
    "adjust-repeater": ["Move or raise one", "Try a better spot or a taller mast"],
    los: ["Check a link", "See the ground between two places"],
    "connect-repeaters": ["Join two repeaters", "Find the fewest new ones needed"],
    "area-coverage": ["Cover an area", "Draw it, and get spots suggested"],
  };

  const run = (src) => new Promise((ok, no) => document.body.append(Object.assign(document.createElement("script"), { src, async: false, onload: ok, onerror: () => no(new Error(src)) })));

  async function load({ gl, data, esc, ago, setReach, reachShown, tier, asIs }) {
    const page = new DOMParser().parseFromString(await (await fetch("/index.html")).text(), "text/html"), home = { "plan-panel": "tool-plan", "sim-panel": "tool-simulate", "sim-transport": "stage-foot" };
    for (const id of PARTS) document.getElementById(home[id] || "tool-spare").append(document.adoptNode(page.getElementById(id)));
    if (!asIs) document.querySelectorAll(".plan-mode-btn").forEach((b) => { const [name, what] = GOALS[b.dataset.mode]; b.innerHTML = `<b>${name}</b><small>${what}</small>`; });
    document.getElementById("plan-share").textContent = "Share link";

    const map = new L.ToolMap(gl, document.getElementById("shelf"));
    root.HopReachMapControls = {
      collapsibleHtml: (title, body) => `<details><summary>${title}</summary>${body}</details>`,
      wireCollapsible: () => {},
    };
    const scopes = (p) => [...new Set([...(p.observed_scopes || p.inferred_scopes || []), ...(p.default_scope ? [p.default_scope] : [])])];
    const popupHtml = (p) => `<h3>${esc(p.name || "Repeater")}</h3><p>Heard ${ago(p.last_heard).toLowerCase()}. ${p.elevation_m == null ? "" : `${Math.round(p.elevation_m)} m above the sea. `}Passed on ${p.relay_count_24h ?? 0} messages today.</p>${scopes(p).length ? `<p class="scope-pills">${scopes(p).map((s) => `<span>${esc(s)}</span>`).join("")}</p>` : ""}${asIs && p.public_key ? `<button type="button" class="popup-focus" data-pubkey="${esc(p.public_key)}" data-name="${esc(p.name || "")}">Show only this repeater's coverage</button>` : ""}`;
    root.MCCoverageMap = {
      map, popupHtml, layersControl: { addOverlay() {}, removeLayer() {} },
      getPositionMode: tier, usesCalibratedPositions: (t) => t.startsWith("calibrated"),
      currentCoverageMeta: () => data.meta?.coverage[tier()] || null,
      setClusteringDisabled() {}, applySimulateDeclutter: (on) => map.fire("simulatedeclutter", { on }),
      setCoverageVisible: setReach, isCoverageVisible: reachShown,
      repeaterLatLng: (key) => markers.get(key)?.getLatLng() || null,
    };
    for (const s of SCRIPTS) await run(`/${s}.js`);

    // The repeaters are drawn by the map; these stand in for them so the tools
    // can listen for clicks and hovers.
    const markers = new Map(), group = L.layerGroup();
    function repeaters(geojson) {
      markers.clear(); group.clearLayers();
      for (const f of geojson.features) {
        const p = f.properties, m = new L.Layer(), at = p.calibrated_lat != null && tier().startsWith("calibrated") ? L.latLng(p.calibrated_lat, p.calibrated_lon) : L.latLng(f.geometry.coordinates[1], f.geometry.coordinates[0]);
        m.feature = f; m.getLatLng = () => at; m.bindPopup(popupHtml(p));
        markers.set((p.public_key || "").toLowerCase(), m); group.addLayer(m);
      }
      group.addTo(map); root.onRepeatersLoaded(geojson, group); map.fire("repeatersrendered");
    }

    const open = { plan: false, simulate: false }, button = { plan: "plan-toggle", simulate: "sim-toggle" }, panel = { plan: "plan-panel", simulate: "sim-panel" };
    function show(place) {
      for (const k of ["plan", "simulate"]) {
        const now = !document.getElementById(panel[k]).classList.contains("hidden");
        if (now !== (k === place)) document.getElementById(k === place ? button[k] : `${panel[k]}-close`).click();
        open[k] = k === place;
      }
      if (!place) map.closePopup();
    }
    return { map, repeaters, show, marker: (key) => markers.get(key), dress: () => map.dress(), chain: () => root.PlanState.losChain, picking: () => root.PlanState.mode !== "off" && root.PlanState.mode !== undefined };
  }
  root.HopTools = { load };
})(self);
