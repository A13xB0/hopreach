// What every option shares: the map, the data, and the questions you can ask it.
(function (root) {
  "use strict";
  const M = root.HopReachMeasured, R = root.HopReach, C = root.HopChance, $ = (id) => document.getElementById(id);
  const esc = (t) => String(t).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`), plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? "" : "s"}`;
  const day = (t) => new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  const ago = (t) => { const m = (Date.now() - Date.parse(t)) / 6e4; return !(m >= 0) ? "Not lately" : m < 90 ? plural(Math.round(m), "minute") + " ago" : m < 2880 ? plural(Math.round(m / 60), "hour") + " ago" : plural(Math.round(m / 1440), "day") + " ago"; };
  const get = (u) => fetch(u).then((r) => { if (!r.ok) throw new Error(`${u}: ${r.status}`); return r.json(); });
  const EMPTY = { type: "FeatureCollection", features: [] };
  const TIERS = ["calibrated_precision", "precision", "calibrated", "standard"];

  // The strip above each page belongs to the choice, not the design.
  function strip() {
    const n = +(/(\d+)\.html/.exec(location.pathname) || [])[1], all = root.HOP_OPTIONS, link = (i, t) => (all[i - 1] ? `<a href="/options/${i}.html">${t}</a>` : "<span></span>");
    document.title = `${n}. ${all[n - 1][0]}`;
    document.body.insertAdjacentHTML("afterbegin", `<div class="strip">${link(n - 1, "Previous")}<b><span>Option ${n} of 10: </span>${all[n - 1][0]}</b>${link(n + 1, "Next")}<a href="/options/">See all</a></div>`);
  }

  const data = (async () => {
    const [g, meta, m, heard] = await Promise.all([get("/data/repeaters.geojson"), get("/data/meta.json"), get("/data/measured.json"), get("/data/heard.json")]);
    const measured = M.decode(m), far = heard.repeaters.map(() => ({ n: 0, km: 0 })), index = new Map(heard.repeaters.map((r, i) => [r[0], i]));
    for (const c of measured.cells) {
      c.lat = (c.row + 0.5) * measured.grid.lat; c.lon = (c.col + 0.5) * measured.grid.lon; c.result = M.resultOf(c); c.versus = M.comparisonOf(c); c.by = heard.squares[`${c.row}_${c.col}`] || [];
      for (const i of c.by) { const r = heard.repeaters[i], f = far[i]; f.n++; f.km = Math.max(f.km, R.kmBetween(c, { lat: r[2], lon: r[3] })); }
    }
    const repeaters = g.features.map(({ geometry: { coordinates: [lon, lat] }, properties: p }) => {
      const key = (p.public_key || "").toLowerCase(), i = index.get(key);
      return { key, name: p.name || "Unnamed", lat: p.calibrated_lat ?? lat, lon: p.calibrated_lon ?? lon, on: p.status !== "silent", status: p.status, last: p.last_heard, height: Math.round(p.elevation_m || 0), relays: p.relay_count_24h || 0, moved: Math.round(p.calibration_offset_m || 0), scopes: [...new Set([...(p.default_scope ? [p.default_scope] : []), ...(p.observed_scopes || [])])], hid: i, squares: i === undefined ? 0 : far[i].n, far: i === undefined ? 0 : far[i].km };
    });
    const ok = (c) => c.result === "worked";
    return { geojson: g, meta, repeaters, on: repeaters.filter((r) => r.on), cells: measured.cells, grid: measured.grid, until: measured.generated_at, heard, rates: C.rates(measured.cells, ok), near: C.evidence(measured.cells, ok) };
  })();

  async function boot(o = {}) {
    const cfg = root.HOPREACH_CONFIG, H = { cfg, $, esc, plural, day, ago, M, R, C, mast: cfg.propagation.antennaHeightM, theme: o.theme || "light", exag: o.exag || 1.8, tilt: o.tilt !== false, calm: matchMedia("(prefers-reduced-motion: reduce)").matches, small: matchMedia("(max-width: 800px)").matches };
    if (o.strip !== false && !document.querySelector(".strip")) strip();
    const colours = () => ({ ...root.HopMapStyle.colours(H.theme), ...o.colours }), sets = new Map(), dressers = [];
    H.colours = colours;
    let field = null; const ramp = () => ({ ...colours(), full: cfg.propagation.marginGreenDb });
    root.HopField.serve("reach", () => field, ramp, o.light); root.HopField.serve("one", () => H.one, ramp);
    document.body.dataset.theme = H.theme;
    const d = (H.data = await data), mid = (k) => { const v = d.cells.map((c) => c[k]).sort((a, b) => a - b); return v[v.length >> 1]; };
    const map = (H.map = new maplibregl.Map({ container: o.container || "map", style: root.HopMapStyle.build(H.theme), center: o.center || (d.cells.length ? [mid("lon"), mid("lat")] : [cfg.mapCenter[1], cfg.mapCenter[0]]), zoom: o.zoom || 7.8, pitch: H.tilt ? (o.pitch ?? 45) : 0, bearing: o.bearing || 0, maxPitch: 75, minZoom: 4, boxZoom: false, interactive: o.interactive !== false, attributionControl: { compact: true }, canvasContextAttributes: { antialias: true }, fadeDuration: 0 }));
    if (o.interactive !== false && o.buttons !== false) map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), o.corner || "top-right");
    H.beam = root.HopBeam.create(map, () => (H.tilt ? H.exag : 0));
    map.on("style.load", () => { map.setTerrain(H.tilt ? { source: "ground", exaggeration: H.exag } : null); map.addLayer(H.beam.layer); for (const f of dressers) f(); for (const s of sets.values()) s.dress(); });
    map.once("idle", () => map.getContainer().querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show"));
    H.dress = (f) => { dressers.push(f); if (map.getLayer("beam")) f(); };
    H.move = (to) => map[H.calm ? "jumpTo" : "flyTo"]({ duration: 1200, ...to });
    H.fit = (pts, more = {}) => { const la = pts.map((p) => p.lat), lo = pts.map((p) => p.lon); map.fitBounds([[Math.min(...lo), Math.min(...la)], [Math.max(...lo), Math.max(...la)]], { padding: 70, maxZoom: 13, pitch: map.getPitch(), bearing: map.getBearing(), duration: H.calm ? 0 : 1200, ...more }); };
    H.setTilt = (on) => { H.tilt = on; map.setTerrain(on ? { source: "ground", exaggeration: H.exag } : null); map.easeTo({ pitch: on ? 52 : 0, bearing: on ? map.getBearing() : 0, duration: H.calm ? 0 : 700 }); };

    // --- coverage, as numbers and as paint ---
    H.useField = (scope, tier) => {
      const c = scope ? d.meta.scope_coverage[scope] : d.meta.coverage[tier || TIERS.find((t) => d.meta.coverage[t])];
      field = H.field = root.HopField.serverField(c.tiles, cfg.propagation.marginGreenDb, Date.parse(c.generated_at)); H.fieldNote = c; H.refresh("reach");
    };
    // Several scopes at once; none is the whole map.
    H.useScopes = (names, tier) => {
      if (!names.length) return H.useField("", tier);
      const have = names.filter((n) => d.meta.scope_coverage?.[n]);
      field = H.field = root.HopScopes.together(have.map((n) => { const c = d.meta.scope_coverage[n]; return root.HopField.serverField(c.tiles, cfg.propagation.marginGreenDb, Date.parse(c.generated_at)); })); H.refresh("reach");
    };
    H.refresh = (id) => map.getSource(id)?.setTiles([`${id}://{z}/{x}/{y}?${Date.now()}`]);
    H.est = async (p) => (await field.load({ s: p.lat - 0.001, n: p.lat + 0.001, w: p.lon - 0.001, e: p.lon + 0.001 }))(p.lat, p.lon);
    H.near = (p) => d.near(Math.floor(p.lat / d.grid.lat), Math.floor(p.lon / d.grid.lon));
    H.chance = (p, db) => C.chance(d.rates[C.binOf(db)], H.near(p));
    H.paintChance = (paint) => root.HopPaint("chance", () => field, (db, lat, lon) => { const near = H.near({ lat, lon }); return paint(C.chance(d.rates[C.binOf(db)], near), near.tries, db); });
    H.useField();
    H.show = (id, on, opacity) => H.dress(() => { map.setLayoutProperty(id, "visibility", on ? "visible" : "none"); if (opacity !== undefined) map.setPaintProperty(id, "raster-opacity", opacity); });
    H.addChance = (opacity = 1) => H.dress(() => { if (map.getSource("chance")) return; map.addSource("chance", { type: "raster", tiles: ["chance://{z}/{x}/{y}"], tileSize: 256, minzoom: 4, maxzoom: 12 }); map.addLayer({ id: "chance", type: "raster", source: "chance", paint: { "raster-opacity": opacity, "raster-fade-duration": 0 } }, "relief"); });

    // --- repeaters ---
    H.repeaters = (list = d.on) => { H.shown = list; H.dress(() => map.getSource("repeaters").setData({ type: "FeatureCollection", features: H.shown.map((r) => ({ type: "Feature", geometry: { type: "Point", coordinates: [r.lon, r.lat] }, properties: { key: r.key, name: r.name, on: r.on, status: r.status } })) })); };
    H.repeaterAt = (e) => { const f = map.getLayer("repeaters") && map.queryRenderedFeatures([[e.point.x - 9, e.point.y - 9], [e.point.x + 9, e.point.y + 9]], { layers: ["repeaters"] })[0]; return f && d.repeaters.find((r) => r.key === f.properties.key); };
    H.repeaters();

    // --- squares: any number of coloured sets, grouped while they're tiny ---
    H.squares = (id, { cells = [], colour, before = "peak", solid = 0.88, opacity = 1 }) => {
      const set = { cells, colour, opacity, on: true };
      const draw = () => {
        const src = map.getSource(id); if (!src) return;
        const px = (d.grid.lon / 360) * 512 * 2 ** map.getZoom(), size = M.groupSize(px, 3), groups = new Map();
        for (const c of set.cells) { const row = Math.floor(c.row / size), col = Math.floor(c.col / size), key = row * 1e6 + col; let g = groups.get(key); if (!g) groups.set(key, (g = { row, col, n: {}, tries: 0 })); const k = set.colour(c); g.n[k] = (g.n[k] || 0) + 1; g.tries += c.count; }
        const w = d.grid.lon * size, h = d.grid.lat * size;
        src.setData({ type: "FeatureCollection", features: [...groups.values()].map((g) => { const x = g.col * w, y = g.row * h; return { type: "Feature", properties: { colour: Object.keys(g.n).reduce((a, b) => (g.n[b] > g.n[a] ? b : a)), sure: g.tries >= 3 }, geometry: { type: "Polygon", coordinates: [[[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]] } }; }) });
      };
      let z = -1; map.on("zoomend", () => { const now = Math.floor(map.getZoom() * 2); if (now !== z) { z = now; draw(); } });
      Object.assign(set, {
        draw, dress() { if (!map.getSource(id)) { map.addSource(id, { type: "geojson", data: EMPTY, attribution: 'Measurements: <a href="https://meshmapper.net">MeshMapper</a>' }); map.addLayer({ id, type: "fill", source: id, paint: { "fill-color": ["get", "colour"], "fill-opacity": 1 } }, before); } set.style(); draw(); },
        style() { if (!map.getLayer(id)) return; map.setLayoutProperty(id, "visibility", set.on ? "visible" : "none"); map.setPaintProperty(id, "fill-opacity", ["case", ["get", "sure"], solid * set.opacity, solid * 0.5 * set.opacity]); },
        set(next) { Object.assign(set, next); set.style(); draw(); }, drop() { sets.delete(id); if (map.getLayer(id)) { map.removeLayer(id); map.removeSource(id); } },
      });
      sets.set(id, set); if (map.getLayer("beam")) set.dress(); return set;
    };
    H.cellAt = (p, reach = 0) => { const row = Math.floor(p.lat / d.grid.lat), col = Math.floor(p.lon / d.grid.lon), off = (c) => Math.max(Math.abs(c.row - row), Math.abs(c.col - col)); let best = null; for (const c of d.cells) if (off(c) <= reach && (!best || off(c) < off(best))) best = c; return best; };
    H.lines = (id, colour) => { H.dress(() => { if (map.getSource(id)) return; map.addSource(id, { type: "geojson", data: EMPTY }); map.addLayer({ id, type: "line", source: id, paint: { "line-color": colour, "line-width": 1.2, "line-opacity": 0.7 } }, "repeaters"); }); return (from, list) => map.getSource(id)?.setData({ type: "FeatureCollection", features: list.map((p) => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: [[from.lon, from.lat], [p.lon, p.lat]] } })) }); };

    // --- questions ---
    H.who = (p, h) => R.whoHears(cfg, p, h, d.on, H.mast);
    // One place, one answer: who the hills let through, then what people found.
    H.ask = async (p, h) => {
      const list = await H.who(p, h), best = list[0], near = R.measuredNear(d.cells, d.grid, p, M.resultOf), db = best ? best.margin : null;
      return { list, best, near, p: C.chance(d.rates[C.binOf(db)], H.near(p)), db };
    };
    H.path = (slice, margin) => { const c = colours(); slice.works = margin >= 0; H.beam.set(root.HopBeam.fromSlice(slice, { clear: c.beam, blocked: c.blocked, edge: c.edging })); };
    H.across = (a, b, more) => { const turn = (Math.atan2((b.lon - a.lon) * Math.cos((a.lat * Math.PI) / 180), b.lat - a.lat) * 180) / Math.PI - 90, side = ((turn + 540) % 360) - 180, near = Math.abs(side) > 90 ? side - 180 * Math.sign(side) : side; H.fit([a, b], { pitch: H.tilt ? 58 : 0, bearing: H.tilt ? near : 0, ...more }); };
    H.pin = (p, cls, onDrag) => { const m = new maplibregl.Marker({ element: Object.assign(document.createElement("div"), { className: `pin ${cls || ""}` }), anchor: "bottom", draggable: !!onDrag }).setLngLat([p.lon, p.lat]).addTo(map); if (onDrag) m.on("dragend", () => { const l = m.getLngLat(); onDrag({ lat: l.lat, lon: l.lng }); }); return m; };
    H.search = (form, pick) => root.HopSearch.attach(form, () => d.on, pick, cfg.placeSearchUrl);
    H.nameOf = async (p) => (await fetch(`/near?lat=${p.lat}&lon=${p.lon}`).then((r) => r.json()).catch(() => ({}))).name || `${p.lat.toFixed(3)}, ${p.lon.toFixed(3)}`;

    // The real planner and simulator, on this map.
    H.tools = async (more = {}) => {
      const t = await root.HopTools.load({ gl: map, data: d, esc, ago, setReach: (on) => H.show("reach", on), reachShown: () => map.getLayoutProperty("reach", "visibility") !== "none", tier: () => TIERS.find((k) => d.meta.coverage[k]), ...more });
      H.dress(() => t.dress()); t.repeaters(d.geojson);
      t.click = (e) => {
        const r = H.repeaterAt(e), m = r && t.marker(r.key), pick = () => m.fire("click", { latlng: m.getLatLng(), originalEvent: e.originalEvent });
        if (m && ["adjust-repeater", "connect-repeaters"].includes(root.PlanState.mode)) return pick();
        if (m && root.PlanState.mode === "los") e.lngLat = new maplibregl.LngLat(r.lon, r.lat);
        else if (m && !t.map.ink.under(e.point)) return pick();
        t.map.click(e);
      };
      let hot = null;
      map.on("mousemove", (e) => { const r = H.repeaterAt(e), m = r && t.marker(r.key), over = t.map.move(e); map.getCanvas().style.cursor = r || over ? "pointer" : root.PlanState.mode !== "off" ? "crosshair" : ""; if (m === hot) return; hot?.fire("mouseout"); hot = m || null; hot?.fire("mouseover"); });
      return t;
    };
    root.HopNow = H;
    return H;
  }

  // Paints map tiles from a function of (dB to spare, lat, lon) to [r, g, b, a].
  root.HopPaint = (name, source, paint) => maplibregl.addProtocol(name, async ({ url }) => {
    const [z, x, y] = url.split("://")[1].split("?")[0].split("/").map(Number), n = 2 ** z, size = 256, west = (x / n) * 360 - 180, span = 360 / n;
    const latAt = (ty) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / n))) * 180) / Math.PI, at = await source().load({ s: latAt(y + 1), n: latAt(y), w: west, e: west + span });
    const canvas = new OffscreenCanvas(size, size), ctx = canvas.getContext("2d"), img = ctx.createImageData(size, size);
    for (let py = 0; py < size; py++) { const lat = latAt(y + (py + 0.5) / size); for (let px = 0; px < size; px++) { const lon = west + ((px + 0.5) / size) * span, c = paint(at(lat, lon), lat, lon); if (c) img.data.set(c, (py * size + px) * 4); } }
    ctx.putImageData(img, 0, 0);
    return { data: await (await canvas.convertToBlob()).arrayBuffer() };
  });
  root.Hop = { boot, data, strip };
})(self);
