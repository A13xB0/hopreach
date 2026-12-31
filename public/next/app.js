// The page: four places on one map. Coverage to look, MeshMapper to check,
// Plan and Simulate to work.
(async function () {
  "use strict";
  const cfg = window.HOPREACH_CONFIG, R = window.HopReach, M = window.HopReachMeasured, $ = (id) => document.getElementById(id);
  const esc = (t) => String(t).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`), plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? "" : "s"}`;
  const day = (t) => new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "long" });
  const ago = (t) => { const m = (Date.now() - Date.parse(t)) / 6e4; return !(m >= 0) ? "Not lately" : m < 90 ? plural(Math.round(m), "minute") + " ago" : m < 2880 ? plural(Math.round(m / 60), "hour") + " ago" : plural(Math.round(m / 1440), "day") + " ago"; };
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches, small = matchMedia("(max-width: 800px)"), TALL = 1.8;
  const PLACES = { coverage: "Where should it work?", meshmapper: "What did people find?", plan: "Plan your network", simulate: "Try it before you build it" };
  const s = { place: "", turn: 0, quiet: false, tilt: true, one: null, planReach: true, theme: localStorage.getItem("hopreach.theme") || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") };
  const data = { repeaters: [], field: null, meta: null, measured: null, heard: null };
  const look = () => HopMapStyle.colours(s.theme);
  let tools = null;

  // --- the site's own name, logo and features ---
  document.documentElement.dataset.theme = s.theme;
  document.title = cfg.siteName || "HopReach";
  if (cfg.homeUrl) $("brand").href = cfg.homeUrl;
  $("brand").innerHTML = cfg.logoUrl ? `<img class="on-dark" src="${esc(cfg.logoUrl)}" alt="${esc(cfg.siteName)}"><img class="on-light" src="${esc(cfg.logoLightUrl || cfg.logoUrl)}" alt="${esc(cfg.siteName)}">` : `<b>${esc(cfg.siteName || "HopReach")}</b>`;
  if (!cfg.measured) document.querySelector('[data-place="meshmapper"]').remove();
  $("find").placeholder = cfg.placeSearchUrl ? cfg.placeSearchHint || "Place or repeater" : "Repeater or coordinates";

  const map = new maplibregl.Map({ container: "map", style: HopMapStyle.build(s.theme), center: [cfg.mapCenter[1], cfg.mapCenter[0]], zoom: cfg.mapZoom - 1, pitch: 0, maxPitch: 75, minZoom: 4, attributionControl: { compact: true }, canvasContextAttributes: { antialias: true } });
  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");
  const ramp = () => ({ ...look(), full: cfg.propagation.marginGreenDb });
  HopField.serve("reach", () => data.field, ramp); HopField.serve("one", () => s.one, ramp);
  const answers = HopAnswers.create({ $, s, map, R, look, esc, small, calm, tall: TALL });

  let mark = null;
  function pin(spot) {
    mark?.remove();
    mark = new maplibregl.Marker({ element: Object.assign(document.createElement("div"), { className: "pin" }), anchor: "bottom", draggable: true }).setLngLat([spot.lon, spot.lat]).addTo(map);
    mark.on("dragend", () => { const p = mark.getLngLat(); $("find").value = ""; coverage.at({ lat: p.lat, lon: p.lng }); });
    return mark;
  }
  let loading;
  data.loadMeasured = () => (loading ??= Promise.all(["measured", "heard"].map((n) => (cfg.measured ? fetch(`/data/${n}.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null) : null))).then(([m, h]) => { data.measured = m ? M.decode(m) : { grid: { lat: 1, lon: 1 }, cells: [] }; data.heard = h; }));
  const shared = { $, s, data, map, M, R, cfg, look, esc, plural, day, calm, mast: cfg.propagation.antennaHeightM, answers, pin, showLayer, showRepeaters, go };
  const coverage = HopCoverage.create(shared), mapper = HopMapper.create(shared);

  // --- what the map shows in each place ---
  function dress() {
    map.setTerrain(s.tilt ? { source: "ground", exaggeration: TALL } : null);
    tools?.dress(); map.addLayer(answers.layer); showRepeaters(); showLayer(); answers.draw();
  }
  map.on("style.load", dress);
  function showRepeaters() {
    map.getSource("repeaters")?.setData({ type: "FeatureCollection", features: data.repeaters.filter((r) => r.on || s.quiet).map((r) => ({ type: "Feature", geometry: { type: "Point", coordinates: [r.lon, r.lat] }, properties: { key: r.key, name: r.name, on: r.on } })) });
  }
  function showLayer() {
    if (!map.getLayer("reach")) return;
    const vis = (id, on) => map.setLayoutProperty(id, "visibility", on ? "visible" : "none"), plan = s.place === "plan";
    vis("reach", !s.one && (s.place === "coverage" || (plan && s.planReach))); vis("one", !!s.one);
    vis("measured", s.place === "meshmapper"); vis("picked", s.place === "meshmapper");
    map.setPaintProperty("reach", "raster-opacity", (coverage.view.fade / 100) * (plan ? 0.55 : coverage.view.spot ? 0.5 : 1));
    if (s.place === "meshmapper") mapper.draw();
  }

  // --- places ---
  async function go(place, { spot, compare } = {}) {
    if (compare) { mapper.view.mode = "compare"; mapper.view.off.clear(); }
    const working = place === "plan" || place === "simulate";
    s.place = place; s.turn++; s.one = null; mark?.remove(); coverage.view.spot = null; answers.hush(); $("find").value = "";
    document.querySelectorAll("[data-place]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.place === place));
    document.body.dataset.place = place; $("question").textContent = PLACES[place];
    $("answer").hidden = working; $("shelf").hidden = !working; $("tool-plan").hidden = place !== "plan"; $("tool-simulate").hidden = place !== "simulate";
    history.replaceState(null, "", `${location.pathname}${location.search}#${place}`);
    $("side").scrollTop = 0; showLayer();
    if (working && !tools) await booting;
    if (s.place !== place) return;
    tools?.show(working ? place : null);
    if (place === "coverage") coverage.open();
    if (place === "meshmapper") { mapper.open(); if (spot) map.flyTo({ center: [spot.lon, spot.lat], zoom: 13, duration: calm ? 0 : 1200 }); }
    if (place === "plan" && spot) { document.querySelector('[data-mode="add-repeater"]').click(); tools.map.fire("click", { latlng: L.latLng(spot.lat, spot.lon) }); }
  }
  document.querySelectorAll("[data-place]").forEach((b) => b.addEventListener("click", () => go(b.dataset.place)));

  // --- clicks, hovers and search ---
  const at = (e) => { const f = map.getLayer("repeaters") && map.queryRenderedFeatures([[e.point.x - 9, e.point.y - 9], [e.point.x + 9, e.point.y + 9]], { layers: ["repeaters"] })[0]; return f && data.repeaters.find((r) => r.key === f.properties.key); };
  map.on("click", (e) => {
    const r = at(e), spot = { lat: e.lngLat.lat, lon: e.lngLat.lng };
    if (s.place === "coverage") return r ? repeater(r) : coverage.at(spot);
    if (s.place === "meshmapper") return r ? mapper.repeater(r) : mapper.at(spot);
    if (!tools) return;
    const m = r && tools.marker(r.key);
    if (m && s.place === "plan" && ["adjust-repeater", "connect-repeaters"].includes(PlanState.mode)) return m.fire("click", { latlng: m.getLatLng(), originalEvent: e.originalEvent });
    if (m && s.place === "plan" && PlanState.mode === "los") e.lngLat = new maplibregl.LngLat(r.lon, r.lat);
    else if (m && !tools.map.ink.under(e.point)) return m.fire("click", { latlng: m.getLatLng(), originalEvent: e.originalEvent });
    tools.map.click(e); if (s.place === "plan") link();
  });
  let hot = null;
  map.on("mousemove", (e) => {
    const r = at(e), m = r && tools?.marker(r.key), over = tools?.map.move(e);
    map.getCanvas().style.cursor = r || over ? "pointer" : s.place === "plan" && PlanState.mode !== "off" ? "crosshair" : "";
    if (m === hot) return;
    hot?.fire("mouseout"); hot = m || null; hot?.fire("mouseover");
  });
  // The last hop of a planned link, seen from the side.
  async function link() {
    const c = tools.chain(); if (PlanState.mode !== "los" || c.length < 2) return answers.hush();
    const [a, b] = c.slice(-2), no = ++s.turn, h = (p) => p.antennaHeightM ?? cfg.propagation.antennaHeightM, l = await R.link(cfg, a, h(a), b, h(b));
    if (no === s.turn) answers.show(l.slice, l.margin, [a.label || "First end", b.label || "Other end"], true);
  }
  HopSearch.attach($("search"), () => data.repeaters.filter((r) => r.on), (h) => {
    if (h.key && s.place === "meshmapper") return mapper.repeater(h);
    if (h.key && s.place === "coverage") return repeater(h);
    if (s.place === "coverage") return coverage.at(h, true);
    map.flyTo({ center: [h.lon, h.lat], zoom: 12, duration: calm ? 0 : 1300 });
    if (s.place === "meshmapper") mapper.at(h);
  }, cfg.placeSearchUrl);
  $("here").addEventListener("click", () => navigator.geolocation?.getCurrentPosition((p) => go("coverage").then(() => coverage.at({ lat: p.coords.latitude, lon: p.coords.longitude }, true)), () => { $("find").placeholder = "Location is off. Type a place"; }, { timeout: 10000 }));

  // --- one repeater, and only its own reach ---
  let worker;
  function reachOf(r, step) {
    worker?.terminate(); worker = new Worker("/planner-worker.js");
    return new Promise((ok, no) => {
      worker.onerror = (e) => no(new Error(e.message));
      worker.onmessage = ({ data: m }) => { if (m.type === "progress") step(Math.round((100 * m.done) / m.total)); if (m.type === "error") no(new Error(m.message)); if (m.type === "result") ok(HopField.workerField(m)); };
      worker.postMessage({ generation: 1, sites: [{ id: "x", lat: r.lat, lon: r.lon, antennaHeightM: cfg.propagation.antennaHeightM, label: "x" }], realRepeaters: [], config: { demTileURLBase: cfg.demTileURLBase, demZoom: cfg.demZoom, propagation: cfg.propagation }, imageWidth: 420, maxRangeKm: 45 });
    });
  }
  async function repeater(r) {
    const no = ++s.turn; mark?.remove(); answers.hush(); await data.loadMeasured();
    const i = data.heard ? data.heard.repeaters.findIndex((x) => x[0] === r.key) : -1, squares = i < 0 ? 0 : Object.values(data.heard.squares).filter((v) => v.includes(i)).length;
    $("answer").innerHTML = `<h2>${esc(r.name)}</h2><dl class="facts"><dt>Last heard</dt><dd>${ago(r.last)}</dd><dt>Height above sea</dt><dd>${r.elevation ?? "–"} m</dd><dt>Messages passed on today</dt><dd>${(r.relays ?? 0).toLocaleString()}</dd>${squares ? `<dt>Measured squares it heard</dt><dd>${squares}</dd>` : ""}</dl>${r.scopes.length ? `<p class="scopes">${r.scopes.map((x) => `<span>${esc(x)}</span>`).join("")}</p>` : ""}<p id="progress">Working out its reach…</p><button class="go" id="move">Try moving it</button><button class="go second" id="back">Clear</button>`;
    $("back").onclick = () => go("coverage"); $("move").onclick = async () => { await go("plan"); document.querySelector('[data-mode="adjust-repeater"]').click(); tools.marker(r.key)?.fire("click", {}); };
    try {
      const f = await reachOf(r, (p) => { if (no === s.turn) $("progress").textContent = `Working out its reach… ${p}%`; });
      if (no !== s.turn) return;
      s.one = f; map.getSource("one").setTiles([`one://{z}/{x}/{y}?${Date.now()}`]); showLayer();
      $("progress").textContent = "The map now shows only this repeater's reach.";
      map.fitBounds([[f.bounds.west, f.bounds.south], [f.bounds.east, f.bounds.north]], { padding: 0, pitch: s.tilt ? 45 : 0, duration: calm ? 0 : 1300 });
    } catch (e) { console.error(e); if (no === s.turn) $("progress").textContent = "Its reach couldn't be worked out. Try again shortly."; }
  }

  // --- view controls ---
  $("tilt").addEventListener("click", () => { s.tilt = !s.tilt; $("tilt").setAttribute("aria-pressed", s.tilt); map.setTerrain(s.tilt ? { source: "ground", exaggeration: TALL } : null); map.easeTo({ pitch: s.tilt ? 52 : 0, bearing: 0, duration: calm ? 0 : 800 }); answers.draw(); });
  $("theme").addEventListener("click", () => { s.theme = s.theme === "dark" ? "light" : "dark"; localStorage.setItem("hopreach.theme", s.theme); document.documentElement.dataset.theme = s.theme; map.setStyle(HopMapStyle.build(s.theme), { diff: false }); if (s.place === "meshmapper") mapper.open(); if (s.place === "coverage" && !coverage.view.spot && !s.one) coverage.open(); });
  $("grab").addEventListener("pointerdown", (e) => {
    const box = document.querySelector("main").getBoundingClientRect(), move = (m) => document.documentElement.style.setProperty("--sheet", `${Math.max(8, Math.min(88, (100 * (box.bottom - m.clientY)) / box.height))}%`);
    $("grab").setPointerCapture(e.pointerId); $("grab").addEventListener("pointermove", move); $("grab").addEventListener("pointerup", () => { $("grab").removeEventListener("pointermove", move); map.resize(); }, { once: true });
  });

  // --- data ---
  const get = (u) => fetch(u).then((r) => { if (!r.ok) throw new Error(`${u}: ${r.status}`); return r.json(); });
  const booting = Promise.all([get("/data/repeaters.geojson"), get("/data/meta.json")]).then(async ([g, meta]) => {
    data.meta = meta;
    data.repeaters = g.features.map(({ geometry: { coordinates: [lon, lat] }, properties: p }) => ({ key: (p.public_key || "").toLowerCase(), name: p.name || "Unnamed", lat: p.calibrated_lat ?? lat, lon: p.calibrated_lon ?? lon, on: p.status !== "silent", last: p.last_heard, elevation: p.elevation_m && Math.round(p.elevation_m), relays: p.relay_count_24h, scopes: [...new Set([...(p.default_scope ? [p.default_scope] : []), ...(p.observed_scopes || [])])] }));
    coverage.ready(); showRepeaters();
    if (s.place === "coverage") coverage.open();
    const la = data.repeaters.filter((r) => r.on).map((r) => r.lat).sort((a, b) => a - b), lo = data.repeaters.filter((r) => r.on).map((r) => r.lon).sort((a, b) => a - b), q = (v, f) => v[Math.floor((v.length - 1) * f)];
    if (la.length && !cfg.mapView) map.fitBounds([[q(lo, 0.05), q(la, 0.05)], [q(lo, 0.95), q(la, 0.95)]], { padding: 20, pitch: 45, duration: 0 });
    tools = await HopTools.load({ gl: map, data, esc, ago, setReach: (on) => { s.planReach = on; showLayer(); }, reachShown: () => s.planReach, tier: () => coverage.view.tier || "standard" });
    if (map.getLayer("repeaters")) tools.dress();
    tools.repeaters(g);
  });
  booting.catch((e) => { console.error(e); $("answer").innerHTML = "<h2>The map's data couldn't be loaded</h2><p>Refresh the page to try again.</p>"; });
  if (cfg.mapView) map.jumpTo(cfg.mapView);
  const asked = location.hash.slice(1); window.HopNext = { map, s, data, go, repeater, mapper, coverage, tools: () => tools };
  go(new URLSearchParams(location.search).has("plan") ? "plan" : PLACES[asked] && document.querySelector(`[data-place="${asked}"]`) ? asked : "coverage");
})();
