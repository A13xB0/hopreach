// Today's HopReach on the 3D map: the same controls, planner and simulator.
(async () => {
  HopHills.serve();
  const H = await Hop.boot({ theme: "dark", pitch: 45, zoom: 7.9, corner: "top-left", strip: false, light: HopHills.shade, heights: "heights://{z}/{x}/{y}", exag: +(localStorage.getItem("hopreach.hills") || 1.8) }), { $, esc } = H, d = H.data, Sc = HopScopes;
  const DOT = { active: "#4ade80", degraded: "#facc15", silent: "#64748b" }, COL = { worked: "#38bdf8", partly: "#fde047", failed: "#f43f5e" }, NAME = { worked: "Got through", partly: "One way only", failed: "Nothing came back" };
  const title = (s) => s[0].toUpperCase() + s.slice(1), keep = (k, v) => { try { if (v === undefined) return localStorage.getItem(`hopreach.${k}`); localStorage.setItem(`hopreach.${k}`, v); } catch { return null; } };
  const tick = (key, value, on, dot, name, n) => `<label class="${n === 0 ? "none" : ""}"><input type="checkbox" ${key}="${esc(value)}"${on ? " checked" : ""}>${dot}${esc(name)}<span class="n">${n.toLocaleString()}</span></label>`;

  // --- what shows: status, scopes and detail ---
  const see = new Set(["active", "degraded"]), picked = new Set(), TIER = { calibrated_precision: "Calibrated, sharp", precision: "Reported, sharp", calibrated: "Calibrated", standard: "Reported" };
  const tiers = Object.keys(TIER).filter((t) => d.meta.coverage[t]); let tier = tiers.includes(keep("detail")) ? keep("detail") : tiers[0], T = null;
  const spots = new Map(d.geojson.features.map((f) => [(f.properties.public_key || "").toLowerCase(), f]));
  function place() {
    const moved = tier.startsWith("calibrated");
    for (const r of d.repeaters) { const { geometry: { coordinates: [lon, lat] }, properties: p } = spots.get(r.key); r.lat = moved ? p.calibrated_lat ?? lat : lat; r.lon = moved ? p.calibrated_lon ?? lon : lon; }
  }
  function redraw() {
    const inScope = d.repeaters.filter((r) => Sc.matches(r, picked));
    H.repeaters(inScope.filter((r) => see.has(r.status)));
    $("stat").innerHTML = Object.keys(DOT).map((k) => tick("data-s", k, see.has(k), `<i style="background:${DOT[k]};border-radius:50%"></i>`, title(k), inScope.filter((r) => r.status === k).length)).join("");
    $("clear").hidden = !picked.size;
    const keys = new Set(inScope.map((r) => r.key)); T?.repeaters({ ...d.geojson, features: d.geojson.features.filter((f) => keys.has((f.properties.public_key || "").toLowerCase())) });
  }
  // Repeaters and the planner's own markers all stand up as pins.
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255), INK = Object.fromEntries(Object.entries(DOT).map(([k, v]) => [k, rgb(v)]));
  // Neighbours whose own pin is hidden, by status or scope, still get one.
  const ends = () => { const have = new Set(H.shown.map((r) => `${r.lat},${r.lon}`)); return (T ? T.map.ink.ends() : []).map((p) => ({ lat: p.getLatLng().lat, lon: p.getLatLng().lng, hex: p.options.fillColor })).filter((p) => !have.has(`${p.lat},${p.lon}`)).map((p) => ({ ...p, id: `end ${p.lat},${p.lon}`, rgb: rgb(p.hex), head: true })); };
  const pins = (H.pins = HopPins.create(H.map, { tilted: () => H.tilt, things: () => [...H.shown.map((r) => ({ id: r.key, lat: r.lat, lon: r.lon, rgb: INK[r.status] || INK.silent, head: true, r })), ...(T ? T.map.standing().map((p) => ({ id: `${p.lat},${p.lng}`, lat: p.lat, lon: p.lng })) : []), ...ends()], after: () => T?.map.settleAll() }));
  H.repeaterAt = (e) => pins.at(e.point)?.r;
  $("scopes").innerHTML = Sc.list(d.repeaters, Object.keys(d.meta.scope_coverage || {})).map((s) => tick("data-scope", s.name, false, "", s.name === Sc.NONE ? "No scope known" : s.name, s.count)).join("");
  $("scopes").onchange = (e) => { const s = e.target.dataset.scope; e.target.checked ? picked.add(s) : picked.delete(s); H.useScopes([...picked], tier); redraw(); };
  $("clear").onclick = () => { picked.clear(); $("scopes").querySelectorAll("input").forEach((i) => (i.checked = false)); H.useScopes([], tier); redraw(); };
  $("stat").onchange = (e) => { const k = e.target.dataset.s; e.target.checked ? see.add(k) : see.delete(k); redraw(); };
  $("tier").innerHTML = tiers.map((t) => `<option value="${t}">${TIER[t]}</option>`).join(""); $("tier").value = tier;
  $("tier").onchange = () => { tier = $("tier").value; keep("detail", tier); place(); H.useScopes([...picked], tier); redraw(); };
  $("fade").oninput = (e) => H.map.setPaintProperty("reach", "raster-opacity", e.target.value / 100);
  place(); H.useScopes([], tier); redraw();

  // --- the map underneath ---
  const osm = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors', BASE = {
    Dark: null,
    Streets: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png", osm, 19],
    Satellite: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", "Imagery: Esri, Maxar, Earthstar Geographics", 19],
    Terrain: ["https://a.tile.opentopomap.org/{z}/{x}/{y}.png", `${osm}, OpenTopoMap (CC-BY-SA)`, 17],
  };
  const LABELS = ["minor", "primary", "motorway", "river", "peak", "village", "townname", "city"];
  H.dress(() => HopHills.dress(H.map));
  function base(name) {
    const m = H.map, b = BASE[name], own = name === "Streets" || name === "Terrain";
    if (m.getLayer("photo")) { m.removeLayer("photo"); m.removeSource("photo"); }
    if (b) { m.addSource("photo", { type: "raster", tiles: [b[0]], tileSize: 256, maxzoom: b[2], attribution: b[1] }); m.addLayer({ id: "photo", type: "raster", source: "photo" }, "reach"); }
    for (const l of LABELS) m.setLayoutProperty(l, "visibility", own ? "none" : "visible");
    m.setLayoutProperty("tint", "visibility", b ? "none" : "visible"); m.setPaintProperty("relief", "hillshade-exaggeration", b ? 0.2 : 0.5);
  }
  $("base").innerHTML = Object.keys(BASE).map((b) => `<option>${b}</option>`).join(""); $("base").value = BASE[keep("basemap")] ? keep("basemap") : "Dark";
  $("base").onchange = () => { keep("basemap", $("base").value); base($("base").value); }; H.dress(() => base($("base").value));

  $("tall").value = H.exag; $("tall").oninput = (e) => { H.exag = +e.target.value; keep("hills", H.exag); if (H.tilt) H.map.setTerrain({ source: "ground", exaggeration: H.exag }); air.redraw(); if (link) draw(); };
  $("contours").checked = keep("contours") !== "off"; $("contours").onchange = (e) => { keep("contours", e.target.checked ? "on" : "off"); HopHills.contours(H.map, e.target.checked); }; H.dress(() => HopHills.contours(H.map, $("contours").checked));
  let looked = 0; H.map.on("mousemove", async (e) => { const go = ++looked, s = await HopHills.at(e.lngLat.lat, e.lngLat.lng); if (go === looked) $("spot").textContent = !s ? "" : s.height <= 0 ? "Sea level" : `${Math.round(s.height)} m, ${Math.round(s.slope)}° slope`; });
  H.map.on("mouseout", () => { looked++; $("spot").textContent = ""; });

  // --- MeshMapper ---
  const off = new Set(), set = H.squares("found", { cells: d.cells, colour: (c) => COL[c.result] }); set.set({ on: false });
  $("kinds").innerHTML = Object.keys(COL).map((k) => tick("data-k", k, true, `<i style="background:${COL[k]}"></i>`, NAME[k], d.cells.filter((c) => c.result === k).length)).join("");
  $("kinds").onchange = (e) => { const k = e.target.dataset.k; e.target.checked ? off.delete(k) : off.add(k); set.set({ cells: d.cells.filter((c) => !off.has(c.result)) }); };
  let view = "reach"; const alone = () => H.map.getContainer().classList.contains("focus-active"), reach = () => H.show("reach", !alone() && (view === "reach" || $("under").checked));
  const views = (v) => { view = v; document.querySelectorAll("[data-v]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.v === v)); $("opt-reach").hidden = v !== "reach"; $("opt-found").hidden = v === "reach"; set.set({ on: v === "found" }); reach(); $("info").hidden = true; };
  document.querySelectorAll("[data-v]").forEach((b) => (b.onclick = () => views(b.dataset.v))); $("under").onchange = () => views("found");
  $("three").onclick = () => { H.setTilt(!H.tilt); $("three").setAttribute("aria-pressed", H.tilt); lift(); };

  // --- planner, simulator, pin and the one-repeater view ---
  const air = HopAir.create(H.map, () => (H.tilt ? H.exag : 0), HopBeam, HopHills.over, pins.lift); H.dress(() => { H.map.addLayer(air.layer); H.map.addLayer(pins.layer); H.map.setLayoutProperty("repeaters", "visibility", "none"); });
  T = await H.tools({ asIs: true, tier: () => tier }); T.map.ink.airborne = () => H.tilt; T.map.rise = (p) => pins.rise({ lat: p.lat, lon: p.lng }); T.map.ink.air = (l) => air.set("tools", l); redraw();
  $("map-wrap").append($("map-tools"), $("companion-pin-hint"));
  await new Promise((ok) => document.body.append(Object.assign(document.createElement("script"), { src: "/focus-view.js", onload: ok })));
  new MutationObserver(reach).observe(H.map.getContainer(), { attributes: true, attributeFilter: ["class"] });
  let asked = 0; $("links").onchange = async (e) => { const mine = ++asked, on = e.target.checked; $("links-note").textContent = on ? "Loading" : ""; await HopReachPlanner.setShowAllRealNeighbors(on); if (mine === asked) $("links-note").textContent = ""; };
  $("map-declutter-toggle").onclick = (e) => e.currentTarget.classList.toggle("active", $("app").classList.toggle("bare"));
  $("map-options-toggle").onclick = (e) => e.currentTarget.classList.toggle("active", $("app").classList.toggle("options"));
  const open = (id) => !$(id).classList.contains("hidden"), busy = () => open("plan-panel") || open("sim-panel"), pinning = () => $("companion-pin-toggle").classList.contains("active");
  const sky = (on) => { $("sky").hidden = !on; $("app").classList.toggle("sky-on", on); };
  let was = false; new MutationObserver(() => { const now = busy(); if (now === was) return; was = now; $("app").classList.toggle("busy", now); if (!now) { side(null); card.closed(); } card.refresh(); $("info").hidden = true; }).observe($("map-wrap"), { subtree: true, attributes: true, attributeFilter: ["class"] });

  // The hills between two places, with masts you can drag. onHeight(i, metres)
  // is asked first, and answers true if it takes the change.
  let link = null, asked2 = 0;
  async function side(job) {
    const go = ++asked2; if (!job) { link = null; sky(false); H.beam.set([]); return; }
    const held = await HopBench.hold(H.cfg, job.from, job.to); if (go !== asked2) return; link = { ...job, held }; draw();
  }
  function draw() {
    const { held, heights, from, to } = link, s = held.at(...heights); sky(true);
    HopBench.draw($("sky"), s, { mhz: H.cfg.propagation.frequencyMhz, heights, names: [from.name || "First", to.name || "Second"], onHeight: (i, v) => { if (link.onHeight && !link.onHeight(i, v)) return; link.heights[i] = v; draw(); } }); H.path(s, s.margin);
  }
  function hop() {
    const c = T.chain(); if (PlanState.mode !== "los" || c.length < 2) return side(null);
    const [a, b] = c.slice(-2); return side({ from: a, to: b, heights: [a, b].map((p) => Math.round(p.antennaHeightM ?? H.mast)) });
  }
  const saved = Object.assign(document.createElement("details"), { id: "plan-saved", innerHTML: "<summary>Saved plans and sharing</summary>" }), first = $("plan-select").parentElement;
  first.before(saved); saved.append(first, $("plan-name-row"), $("plan-share"), $("plan-share-result"), document.querySelector(".plan-secondary-row"));
  const card = HopPlacedCard.attach(H, T, { side, air });
  const lift = () => { T.map.ink.touch(); card.tilted(); if (link) draw(); };
  $("scopes").addEventListener("change", () => card.refresh()); $("clear").addEventListener("click", () => card.refresh());
  document.addEventListener("click", (e) => { if (e.target.closest(".plan-mode-btn,#plan-los-clear,#plan-panel-close")) { card.closed(); setTimeout(hop); } });
  H.map.on("click", async (e) => {
    if (busy() || pinning()) { T.click(e); if (PlanState.mode === "los") hop(); return; }
    const r = H.repeaterAt(e); if (r) return T.marker(r.key).fire("click", {});
    const c = view === "found" && H.cellAt({ lat: e.lngLat.lat, lon: e.lngLat.lng }, 1); $("info").hidden = !c; if (!c) return;
    $("info").innerHTML = `<h3>${NAME[c.result]}</h3><p>${c.count} ${c.count === 1 ? "try" : "tries"}, last on ${H.day(c.seen * 1000)}. Our map says: ${H.M.estimateText(c.predicted).toLowerCase()}.</p><p>${c.by.length ? "Heard by " + c.by.map((i) => esc(d.heard.repeaters[i][1])).join(", ") + "." : "No repeater matched."}</p><button>Close</button>`;
    $("info").querySelector("button").onclick = () => ($("info").hidden = true);
  });

  HopMenu.attach(H.map, {
    esc, place: (e) => { const r = H.repeaterAt(e); return r ? { lat: r.lat, lon: r.lon, name: r.name } : { lat: e.lngLat.lat, lon: e.lngLat.lng }; },
    actions: (p) => [
      ["Plan a repeater here", () => { if (!open("plan-panel")) $("plan-toggle").click(); const b = document.querySelector("[data-mode=add-repeater]"); if (PlanState.mode !== "add-repeater") b.click(); T.map.fire("click", { latlng: { lat: p.lat, lng: p.lon } }); b.click(); }],
      ["Copy location", () => navigator.clipboard?.writeText(`${p.lat.toFixed(6)}, ${p.lon.toFixed(6)}`)],
    ],
  });

  // --- when it was worked out ---
  const updated = `Updated ${new Date(d.meta.generated_at).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`;
  async function progress() {
    const p = await fetch(`/data/progress.json?${Date.now()}`).then((r) => r.json()).catch(() => null), live = p && p.stage !== "done" && p.stage !== "error" && Date.now() - Date.parse(p.updated_at) < 6e5;
    $("updated").textContent = live ? `${updated}. Recalculating, ${Math.round(p.percent)}% of this step` : updated;
  }
  progress(); setInterval(progress, 30000);
  window.optReady = true; window.optTest = async () => $("plan-toggle").click();
})();
