// The card under the planner's list: everything about the repeater you're placing.
(function (root) {
  "use strict";
  const P = root.HopPlaced, SHOWN = 5;
  const HTML = `<div class="pc-top"><h3 id="pc-name"></h3><p id="pc-where"></p></div><p id="pc-say" role="status"></p>
<label class="pc-mast">Mast <input type="range" id="pc-mast" min="1" max="30" step="1"><output id="pc-mast-m"></output></label>
<dl><dt>New ground</dt><dd id="pc-new"></dd><dt>All it reaches</dt><dd id="pc-all"></dd><dt>Failed tests in reach</dt><dd id="pc-fail"></dd><dt>Likely to fix</dt><dd id="pc-fix"></dd></dl><p id="pc-note"></p>
<label><input type="checkbox" id="pc-only"> Only show new ground</label>
<h4>Links</h4><ul id="pc-links"></ul>
<h4>Better spots</h4><div class="pc-find"><select id="pc-km" aria-label="How far to look"><option value="1">Within 1 km</option><option value="3" selected>Within 3 km</option><option value="5">Within 5 km</option><option value="10">Within 10 km</option></select><button id="pc-find">Search</button></div><ul id="pc-spots"></ul>`;

  function attach(H, T, { side, air }) {
    const { $, esc } = H, map = H.map, cfg = H.cfg, plan = () => root.HopReachPlanner.getActivePlan().repeaters;
    const card = Object.assign(document.createElement("section"), { id: "placed", hidden: true, innerHTML: HTML }); $("plan-repeater-section").append(card);
    let id = null, seen = new Set(), found = [], all = false, turn = 0, preview = null, picture = null, spots = [], live = null, open = null, spotKey = "";
    const mine = () => plan().find((r) => r.id === id), mast = (r) => r.antennaHeightM ?? cfg.propagation.antennaHeightM;
    const others = () => [...Object.values(root.HopReachPlanner.getRealRepeaters()).map((r) => ({ id: r.id, name: r.label, lat: r.lat, lon: r.lon })), ...plan().filter((r) => r.id !== id).map((r) => ({ id: r.id, name: r.label, lat: r.lat, lon: r.lon, planned: true, mast: mast(r) }))];

    // --- links, on the map and in the list ---
    H.dress(() => { map.addSource("placed", { type: "geojson", data: { type: "FeatureCollection", features: [] } }); map.addLayer({ id: "placed", type: "line", source: "placed", layout: { "line-cap": "round" }, paint: { "line-color": ["match", ["get", "kind"], "strong", "#4ade80", "fair", "#a3e635", "#facc15"], "line-width": ["match", ["get", "kind"], "strong", 3, "fair", 2.4, 1.6], "line-opacity": 0.9 } }, "repeaters"); });
    const COLOUR = { strong: "#4ade80", fair: "#a3e635", weak: "#facc15" }; let drawn = [{}, []];
    const lines = (p, list) => { drawn = [p, list]; air.set("placed", H.tilt ? list.map((r) => ({ a: p, b: r, color: COLOUR[r.kind], width: r.kind === "weak" ? 1.6 : 2.4 })) : []); flat(p, H.tilt ? [] : list); };
    const flat = (p, list) => map.getSource("placed")?.setData({ type: "FeatureCollection", features: list.map((r) => ({ type: "Feature", properties: { kind: r.kind }, geometry: { type: "LineString", coordinates: [[p.lon, p.lat], [r.lon, r.lat]] } })) });
    const showing = () => !card.hidden && !$("plan-panel").classList.contains("hidden");

    async function links(at) {
      const r = mine(); if (!r) return; const go = ++turn, p = at || { lat: r.lat, lon: r.lon };
      const got = await P.links(cfg, p, live ?? mast(r), others()).catch(() => null); if (go !== turn) return;
      if (!got) { $("pc-say").textContent = "The hills didn't load. Move it slightly to try again."; return; }
      found = got.list; const good = found.filter((l) => l.margin >= 0), real = good.filter((l) => !l.planned);
      $("pc-say").className = real.length ? "ok" : good.length ? "" : "bad";
      $("pc-say").textContent = real.length ? `Joins the mesh through ${H.plural(real.length, "repeater")}.` : good.length ? "Only reaches your other planned repeaters." : found.length ? `Can't join the mesh from here. ${found[0].name} is ${Math.ceil(-found[0].margin)} dB short.` : "Can't join the mesh from here. No repeater is close to reach.";
      $("pc-where").dataset.h = Math.round(got.height); where(); list(good); lines(p, showing() ? good : []);
    }
    function list(good) {
      const rows = good.length ? good : found.slice(0, 3), show = all ? rows : rows.slice(0, SHOWN);
      $("pc-links").innerHTML = show.map((l) => `<li><button data-l="${esc(l.id)}"${open === l.id ? ' aria-pressed="true"' : ""}><b>${esc(l.name)}</b><span>${l.word}, ${l.km.toFixed(l.km < 10 ? 1 : 0)} km</span><em>${l.margin > 0 ? "+" : ""}${Math.round(l.margin)} dB</em></button></li>`).join("") + (rows.length > show.length ? `<li><button data-all class="pc-more">Show all ${rows.length}</button></li>` : "");
    }
    $("pc-links").onclick = (e) => {
      const b = e.target.closest("button"); if (!b) return;
      if ("all" in b.dataset) { all = true; return list(found.filter((l) => l.margin >= 0)); }
      const r = mine(), l = found.find((x) => x.id === b.dataset.l); if (!r || !l) return;
      if (open === l.id) { open = null; side(null); } else { open = l.id; view(l); } list(found.filter((x) => x.margin >= 0));
    };
    // The hills between it and one repeater. The far end keeps the height the
    // planner assumes for whoever is listening.
    const view = (l) => { const r = mine(); side({ from: { name: l.name, lat: l.lat, lon: l.lon }, to: { name: r.label, lat: r.lat, lon: r.lon }, heights: [cfg.propagation.rxHeightM, live ?? mast(r)], onHeight: (i, v) => { if (i !== 1) return false; slide(v); settle(); return true; } }); };

    // --- the mast ---
    const slide = (v) => { live = v; $("pc-mast").value = v; $("pc-mast-m").textContent = `${v} m`; links(); };
    let wait = 0; const settle = () => { clearTimeout(wait); wait = setTimeout(() => { const v = live; live = null; if (v !== null && mine() && v !== mast(mine())) root.HopReachPlanner.updateRepeater(id, { antennaHeightM: v }); }, 350); };
    $("pc-mast").oninput = (e) => { slide(+e.target.value); settle(); if (open) { const l = found.find((x) => x.id === open); if (l) view(l); } };

    // --- the ground it adds ---
    const blank = () => { for (const k of ["pc-new", "pc-all", "pc-fail", "pc-fix"]) $(k).textContent = "Working it out"; $("pc-note").textContent = ""; };
    async function ground() {
      const r = mine(), msg = preview; if (!r || !msg || msg.empty || !msg.siteIds.includes(id)) return blank();
      const [has, g] = await Promise.all([H.field.load({ s: msg.bounds.south, n: msg.bounds.north, w: msg.bounds.west, e: msg.bounds.east }), P.ground(cfg, r)]); if (msg !== preview || r !== mine()) return;
      const sum = P.tally(msg, id, (la, lo) => has(la, lo) !== null, (la, lo) => g.at(la, lo) > 0); if (!sum) return blank();
      const failed = H.data.cells.filter((c) => c.result === "failed" && P.reaches(msg, id, c)), v = new Float32Array(msg.margins), b = msg.bounds, w = msg.imageWidth, h = msg.imageHeight;
      const db = (c) => v[Math.floor(((b.north - c.lat) / (b.north - b.south)) * h) * w + Math.floor(((c.lon - b.west) / (b.east - b.west)) * w)], likely = Math.round(failed.reduce((s, c) => s + H.data.rates[H.C.binOf(db(c))], 0));
      $("pc-new").textContent = P.area(sum.fresh); $("pc-all").textContent = P.area(sum.all); $("pc-fail").textContent = failed.length || "None"; $("pc-fix").textContent = likely ? `About ${likely}` : "None";
      $("pc-note").textContent = [sum.shared > 1 ? `Your other planned repeaters also reach ${P.area(sum.shared)} of the new ground.` : "", "New means land with no predicted signal now. Looks up to 35 km away."].join(" ").trim();
      paint(has);
    }
    function paint(has) {
      picture?.remove(); picture = null; const own = root.HopReachPlanner.getPreviewOverlay(), only = $("pc-only").checked && showing();
      own?.setOpacity(only ? 0 : 1); if (!only || !preview || preview.empty || !$("plan-toggle-preview").checked) return;
      const { bounds: b, imageWidth: w, imageHeight: h } = preview, v = Float32Array.from(new Float32Array(preview.margins), (m, i) => (Number.isNaN(m) || has(b.north - ((Math.floor(i / w) + 0.5) / h) * (b.north - b.south), b.west + (((i % w) + 0.5) / w) * (b.east - b.west)) !== null ? NaN : m));
      const c = Object.assign(document.createElement("canvas"), { width: w, height: h }), x = c.getContext("2d"), img = x.createImageData(w, h);
      root.HopReachRamp.paintMargins(img.data, v, preview.marginGreenDb, 215, [56, 189, 248], [168, 85, 247]); x.putImageData(img, 0, 0);
      picture = L.imageOverlay(c.toDataURL(), [[b.south, b.west], [b.north, b.east]], {}).addTo(T.map);
    }
    $("pc-only").onchange = ground; $("plan-toggle-preview").addEventListener("change", ground);

    // --- higher ground close by ---
    $("pc-find").onclick = async () => {
      const r = mine(), b = $("pc-find"); if (!r) return; b.disabled = true; $("pc-spots").innerHTML = "<li>Searching the high ground</li>"; await new Promise((ok) => setTimeout(ok, 30));
      try {
        const km = +$("pc-km").value, k = `${r.lat},${r.lon}`, x = P.box(r, P.RANGE_KM), has = await H.field.load({ s: x.south, n: x.north, w: x.west, e: x.east }), out = await P.better(cfg, r, mast(r), km, others().filter((o) => !o.planned), (la, lo) => has(la, lo) !== null);
        if (!mine() || `${mine().lat},${mine().lon}` !== k) return; spotKey = k; spots = out.spots; const names = await Promise.all(spots.map((s) => H.nameOf(s)));
        $("pc-spots").innerHTML = spots.length ? spots.map((s, i) => `<li><button data-i="${i}"><b>Near ${esc(names[i])}, ${Math.round(s.height)} m up</b><span>${R1(H.R.kmBetween(r, s))} km ${P.direction(r, s)}. ${more(s, out.now)}, ${s.links ? H.plural(s.links, "link") : "no links"}.</span></button></li>`).join("") : `<li>Nothing clearly better within ${km} km.</li>`;
      } catch { $("pc-spots").innerHTML = "<li>The hills didn't load. Try again.</li>"; } finally { b.disabled = false; }
    };
    const R1 = (km) => (km < 10 ? km.toFixed(1) : Math.round(km)), more = (s, now) => (now.adds < 2 ? `About ${P.area(s.adds).toLowerCase()} new` : s.adds >= now.adds * 1.1 ? `About ${(s.adds / now.adds).toFixed(1)} times the new ground` : "Less new ground");
    $("pc-spots").onclick = (e) => { const b = e.target.closest("button"); if (b) { const s = spots[b.dataset.i]; root.HopReachPlanner.updateRepeater(id, { lat: s.lat, lon: s.lon }); map.panTo([s.lon, s.lat]); } };

    // --- which repeater ---
    let key = ""; const where = () => { $("pc-where").textContent = `${$("pc-where").dataset.name ? `Near ${$("pc-where").dataset.name}. ` : ""}Ground ${$("pc-where").dataset.h ?? "?"} m.`; };
    function show() {
      const list = plan(), fresh = list.filter((r) => !seen.has(r.id)); seen = new Set(list.map((r) => r.id));
      if (fresh.length) id = fresh.at(-1).id; else if (!mine()) id = list.at(-1)?.id ?? null;
      const r = mine(); card.hidden = !r; document.querySelectorAll("#plan-repeater-list [data-id]").forEach((x) => x.classList.toggle("picked", x.dataset.id === id));
      if (!r) { turn++; preview = null; picture?.remove(); picture = null; lines({}, []); if (open) { open = null; side(null); } key = ""; return; }
      $("pc-name").textContent = r.label; if (live === null) { $("pc-mast").value = mast(r); $("pc-mast-m").textContent = `${mast(r)} m`; }
      const now = `${id},${r.lat},${r.lon}`, moved = now !== key; key = now;
      if (moved) { all = false; $("pc-where").dataset.name = ""; H.nameOf(r).then((n) => { if (key === now) { $("pc-where").dataset.name = /^-?\d/.test(n) ? "" : n; where(); } }); if (spotKey !== `${r.lat},${r.lon}`) $("pc-spots").innerHTML = ""; }
      links().then(() => { const l = open && found.find((x) => x.id === open); if (moved && open) { if (l) view(l); else { open = null; side(null); } } }); ground();
    }
    let due = 0; const later = () => { clearTimeout(due); due = setTimeout(show, 0); };
    $("plan-repeater-list").addEventListener("click", (e) => { const x = e.target.closest("[data-id]"); if (x && !e.target.closest("button")) { id = x.dataset.id; show(); } });
    let last = 0; T.map.on("planchanged", later); T.map.on("planpicked", (e) => { id = e.id; show(); }); T.map.on("planpreview", (e) => { preview = e.result.empty ? null : { ...e.result, reach: new Uint32Array(e.result.reach) }; ground(); });
    T.map.on("plandragged", (e) => { if (e.id !== id) { id = e.id; show(); } if (Date.now() - last < 60) return; last = Date.now(); links({ lat: e.latlng.lat, lon: e.latlng.lng }); });
    show();
    return { refresh: show, tilted: () => lines(...drawn), closed: () => { open = null; }, get id() { return id; } };
  }
  root.HopPlacedCard = { attach };
})(self);
