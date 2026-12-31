// The control room: one map, with every tool docked round it.
addEventListener("DOMContentLoaded", async () => {
  "use strict";
  const H = await Hop.boot({ theme: "dark", pitch: 45, zoom: 8, corner: "bottom-right" }), { $, esc, R, map } = H, d = H.data, base = { ...H.cfg.propagation };
  const L = HopLayers.create(H, $("layers"));
  L.add({ kind: "reach", name: "Predicted coverage", opacity: 80 }); L.add({ kind: "cells", name: "Nothing came back", colour: "#EF6A5B", people: "failed", opacity: 75 }); L.add({ kind: "cells", name: "Got through", colour: "#6CC7F2", people: "worked", opacity: 85 }); L.edit(-1);
  const say = { place: null, list: [], pin: null, turn: 0 }, link = { a: null, b: null, hs: [3, 3], held: null }, T = await H.tools();
  const spokes = H.lines("spokes", "#E8B339"), knobs = { hand: 1.5, mast: H.mast, power: base.txPowerDbm, fade: base.fadeMarginDb };
  let cfg = H.cfg, left = "layers", tab = "link", sort = ["squares", true], gaps = null;

  // --- switches along the top ---
  const reps = () => H.repeaters(sw.quiet.on ? d.repeaters : d.on), layer = (ids, on) => H.dress(() => ids.forEach((i) => map.getLayer(i) && map.setLayoutProperty(i, "visibility", on ? "visible" : "none")));
  const sw = {
    tilt: { name: "3D", on: true, run: (on) => H.setTilt(on) }, dots: { name: "Repeaters", on: true, run: (on) => layer(["repeaters", "names"], on) }, quiet: { name: "Quiet ones", on: false, run: reps },
    names: { name: "Place names", on: true, run: (on) => layer(["village", "townname", "city", "peak"], on) }, relief: { name: "Relief", on: true, run: (on) => layer(["relief"], on) }, roads: { name: "Roads", on: true, run: (on) => layer(["minor", "primary", "motorway"], on) },
  };
  const flip = (k) => { sw[k].on = !sw[k].on; sw[k].run(sw[k].on); $("sw").querySelector(`[data-k="${k}"]`).setAttribute("aria-pressed", sw[k].on); };
  $("sw").innerHTML = Object.entries(sw).map(([k, s]) => `<button data-k="${k}" aria-pressed="${s.on}">${s.name}</button>`).join(""); $("sw").onclick = (e) => { const k = e.target.dataset.k; if (k) flip(k); };

  // --- left dock ---
  function dock(v) { left = v; document.querySelectorAll("[data-l]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.l === v)); $("layers").hidden = v !== "layers"; $("tool-plan").hidden = v !== "plan"; $("tool-simulate").hidden = v !== "simulate"; $("shelf").hidden = v === "layers"; T.show(v === "layers" ? null : v); }
  $("ltabs").onclick = (e) => { if (e.target.dataset.l) dock(e.target.dataset.l); };

  // --- right dock: whatever was clicked, and the what-ifs ---
  const KNOBS = [["hand", "Your aerial", 1, 15, 0.5, "m"], ["mast", "Repeater masts", 1, 30, 1, "m"], ["power", "Repeater power", 2, 30, 1, "dBm"], ["fade", "Safety margin", 0, 30, 1, "dB"]];
  const knobHTML = () => `<div><h3>What if</h3>${KNOBS.map(([k, t, a, b, s, u]) => `<label class="knob">${t}<input type="range" data-knob="${k}" min="${a}" max="${b}" step="${s}" value="${knobs[k]}"><output>${knobs[k]} ${u}</output></label>`).join("")}<p style="color:var(--soft);margin-top:4px">Changes this panel and the link below, not the map colours. <button class="bt" id="reset" style="height:26px">Reset</button></p></div>`;
  let wait; $("right").addEventListener("input", (e) => { const k = e.target.dataset.knob; if (!k) return; knobs[k] = +e.target.value; e.target.nextElementSibling.textContent = `${knobs[k]} ${KNOBS.find((x) => x[0] === k)[5]}`; clearTimeout(wait); wait = setTimeout(retune, 150); });
  function retune() { cfg = { ...H.cfg, propagation: { ...base, txPowerDbm: knobs.power, fadeMarginDb: knobs.fade } }; if (say.place) inspect(say.place, false); if (link.a && link.b) hold(false); }
  $("right").addEventListener("click", (e) => {
    const t = e.target.closest("button"); if (!t) return;
    if (t.id === "reset") { Object.assign(knobs, { hand: 1.5, mast: H.mast, power: base.txPowerDbm, fade: base.fadeMarginDb }); retune(); if (!say.place) idle(); }
    if (t.dataset.who) { const r = say.list[+t.dataset.who]; setLink(say.place, r, [Math.round(knobs.hand), Math.round(knobs.mast)]); $("right").querySelectorAll("[data-who]").forEach((b) => b.setAttribute("aria-pressed", b === t)); }
    if (t.dataset.act === "plan") { dock("plan"); document.querySelector('[data-mode="add-repeater"]').click(); T.map.fire("click", { latlng: L2(say.place) }); }
    if (t.dataset.act === "move") { dock("plan"); document.querySelector('[data-mode="adjust-repeater"]').click(); T.marker(say.place.key)?.fire("click", {}); }
    if (t.dataset.act === "from") { link.a = say.place; link.b = null; say.hint = true; show("link"); }
  });
  const L2 = (p) => ({ lat: p.lat, lng: p.lon });
  const idle = () => { $("right").innerHTML = `<div><h2>Nothing selected</h2><p style="color:var(--soft)">Click the map, a repeater or a square. Shift-click a second place to link the two.</p></div>${knobHTML()}`; };
  async function inspect(p, move = true) {
    const no = ++say.turn; say.place = p; say.pin?.remove(); say.pin = p.key ? null : H.pin(p, "", (q) => inspect(q, false)); if (move) H.move({ center: [p.lon, p.lat] });
    const cell = H.cellAt(p), mine = p.key && p.hid !== undefined ? d.cells.filter((c) => c.by.includes(p.hid)) : []; spokes(p, mine.length > 300 ? mine.filter((_, i) => i % Math.ceil(mine.length / 300) === 0) : mine);
    const [list, db, name] = await Promise.all([R.whoHears(cfg, p, p.key ? knobs.mast : knobs.hand, d.on.filter((r) => r.key !== p.key), knobs.mast), H.est(p), p.name || H.nameOf(p)]); if (no !== say.turn) return;
    p.name = name; say.list = list;
    $("right").innerHTML = `<div><h2>${esc(name)}</h2><p style="color:var(--soft)">${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}</p></div>
      ${p.key ? `<dl><dt>Last heard</dt><dd>${H.ago(p.last)}</dd><dt>Height above sea</dt><dd>${p.height} m</dd><dt>Passed on today</dt><dd>${p.relays.toLocaleString()}</dd><dt>Squares reached</dt><dd>${p.squares}</dd><dt>Farthest reached</dt><dd>${p.squares ? R.far(p.far) : "–"}</dd><dt>Position moved</dt><dd>${p.moved ? p.moved + " m" : "–"}</dd></dl><p>${p.scopes.map(esc).join(", ")}</p>` : `<dl><dt>Chance of getting through</dt><dd>${H.C.inTen(H.chance(p, db))} in 10</dd><dt>Map says</dt><dd>${db === null ? "No signal" : `${db.toFixed(0)} dB to spare`}</dd>${cell ? `<dt>People here</dt><dd>${{ worked: "Got through", partly: "One way only", failed: "Nothing back" }[cell.result]}</dd><dt>Tries</dt><dd>${cell.count}</dd><dt>Last tried</dt><dd>${H.day(cell.seen * 1000)}</dd>` : "<dt>People here</dt><dd>Not tested</dd>"}</dl>${cell?.by.length ? `<p>Heard by ${cell.by.map((i) => esc(d.heard.repeaters[i][1])).join(", ")}.</p>` : ""}`}
      <div class="acts">${p.key ? '<button class="bt go" data-act="move">Try moving it</button>' : '<button class="bt go" data-act="plan">Plan a repeater here</button>'}<button class="bt" data-act="from">Link from here</button></div>
      <div><h3>${p.key ? "Repeaters it should reach" : "Who should hear you"}</h3><ul>${list.map((r, i) => `<li><button data-who="${i}"><span>${esc(r.name)}</span><b style="color:var(--${r.margin >= 5 ? "good" : r.margin >= 0 ? "mid" : "bad"})">${r.margin >= 0 ? "+" : "−"}${Math.abs(Math.round(r.margin))} dB</b><span style="color:var(--soft)">${r.word}</span><span style="color:var(--soft)">${R.far(r.km)}</span></button></li>`).join("") || "<li>Nothing within 50 km.</li>"}</ul></div>${knobHTML()}`;
  }

  // --- bottom dock ---
  function setLink(a, b, hs) { Object.assign(link, { a, b }); if (hs) link.hs = hs; hold(true); }
  async function hold(move) { const { a, b } = link, l = await HopBench.hold(cfg, a, b); if (a !== link.a || b !== link.b) return; link.held = l; show("link"); if (move) H.across(a, b, { padding: 70 }); }
  function bench() {
    if (!link.a || !link.b || !link.held) { $("pane").innerHTML = `<p style="padding:16px">${link.a ? `From ${esc(link.a.name || "here")}. Now click the other end on the map.` : "Pick a place, then a repeater from its list, to see the hills between them."}</p>`; return; }
    $("pane").innerHTML = '<div id="cut" style="height:100%;min-height:150px"></div>'; const paint = () => { const s = link.held.at(...link.hs), h = link.held.least(...link.hs, "both"); HopBench.draw($("cut"), s, { mhz: base.frequencyMhz, heights: link.hs, names: [link.a.name, link.b.name], onHeight: (i, v) => { if (link.hs[i] !== v) { link.hs[i] = v; paint(); } } }); $("cut").querySelector("svg").insertAdjacentHTML("beforeend", `<text x="${$("cut").clientWidth / 2}" y="20" text-anchor="middle" style="font-weight:600">${esc(link.a.name || "Here")} to ${esc(link.b.name)}: ${s.margin.toFixed(0)} dB to spare${s.works ? "" : h ? `, needs ${h} m masts` : ", no mast under 40 m works"}</text>`); H.path(s, s.margin); }; paint();
  }
  const COLS = [["name", "Repeater"], ["status", "State"], ["squares", "Squares reached"], ["far", "Farthest km"], ["relays", "Passed on today"], ["height", "Height m"], ["moved", "Moved m"], ["last", "Last heard"]];
  function table() { const [k, down] = sort, rows = [...d.repeaters].sort((a, b) => (typeof a[k] === "number" ? a[k] - b[k] : String(a[k] || "").localeCompare(String(b[k] || ""))) * (down ? -1 : 1)); $("pane").innerHTML = `<table><thead><tr>${COLS.map(([c, t]) => `<th data-c="${c}">${t}${c === k ? (down ? " ▾" : " ▴") : ""}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr data-key="${r.key}"><td>${esc(r.name)}</td><td>${r.status}</td><td>${r.squares}</td><td>${r.squares ? r.far.toFixed(1) : "–"}</td><td>${r.relays.toLocaleString()}</td><td>${r.height}</td><td>${r.moved || "–"}</td><td>${H.ago(r.last)}</td></tr>`).join("")}</tbody></table>`; }
  async function holes() { gaps ??= HopGaps.find(d.cells, 60); await Promise.all(gaps.map(async (g) => (g.name ??= await H.nameOf(g)))); if (tab !== "gaps") return; $("pane").innerHTML = `<table><thead><tr><th>Where</th><th>Failed</th><th>Tested</th><th>Likely cause</th><th>Best spot nearby</th></tr></thead><tbody>${gaps.map((g, i) => `<tr data-gap="${i}"><td>${esc(g.name)}</td><td>${g.failed.length}</td><td>${g.tried}</td><td>${HopGaps.cause(g) === "hills" ? "Hills" : "Not hills"}</td><td>${g.best || "Click to work it out"}</td></tr>`).join("")}</tbody></table>`; }
  async function solve(g) { H.fit(g.failed, { maxZoom: 11.5 }); g.best = "Working it out…"; holes(); const [p] = await HopGaps.fix(H, g, Math.max(3, knobs.mast)); if (!p || p.fixes < 0.05) g.best = "No single spot would do it"; else { p.name = await H.nameOf(p); g.best = `${p.name}, ${Math.round(p.m)} m up, about ${p.count} fixed`; inspect(p, false); } holes(); }
  function truth() { const B = [["No signal", (p) => p === -1], ["Weak", (p) => p >= 0 && p < 5], ["Fair", (p) => p >= 5 && p < 10], ["Strong", (p) => p >= 10]]; $("pane").innerHTML = `<table><thead><tr><th>Map says</th><th>Got through</th><th>One way only</th><th>Nothing back</th><th>Squares tested</th></tr></thead><tbody>${B.map(([t, f]) => { const c = d.cells.filter((x) => f(x.predicted)), s = (k) => `${Math.round((100 * c.filter((x) => x.result === k).length) / (c.length || 1))}%`; return `<tr><td>${t}</td><td>${s("worked")}</td><td>${s("partly")}</td><td>${s("failed")}</td><td>${c.length.toLocaleString()}</td></tr>`; }).join("")}</tbody></table>`; }
  function show(t) { tab = t; $("app").style.removeProperty("--foot"); document.querySelectorAll("[data-b]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.b === t)); ({ link: bench, repeaters: table, gaps: holes, right: truth })[t](); }
  $("btabs").onclick = (e) => { if (e.target.dataset.b) show(e.target.dataset.b); if (e.target.id === "fold") { $("app").style.setProperty("--foot", "38px"); setTimeout(() => map.resize()); } };
  $("pane").onclick = (e) => { const c = e.target.closest("[data-c]")?.dataset.c, k = e.target.closest("[data-key]")?.dataset.key, g = e.target.closest("[data-gap]")?.dataset.gap; if (c) { sort = [c, c === sort[0] ? !sort[1] : c !== "name"]; table(); } if (k) inspect(d.repeaters.find((r) => r.key === k)); if (g) solve(gaps[+g]); };

  // --- the map, and the command box ---
  map.on("click", (e) => {
    if (left !== "layers" && (PlanState.mode !== "off" || left === "simulate")) return T.click(e);
    const r = H.repeaterAt(e), p = r || { lat: e.lngLat.lat, lon: e.lngLat.lng };
    if (say.hint || (e.originalEvent.shiftKey && say.place)) { const a = say.hint ? link.a : say.place; say.hint = false; H.nameOf(p).then((n) => { p.name ??= n; setLink(a, p); }); return; }
    inspect(p, false);
  });
  const COMMANDS = [...Object.entries(sw).map(([k, s]) => [`Turn ${s.name} on or off`, () => flip(k)]), ...["layers", "plan", "simulate"].map((l) => [`Open ${l}`, () => dock(l)]), ["Show repeater table", () => show("repeaters")], ["Show gaps", () => show("gaps")], ["Show how right the map is", () => show("right")], ["Add a layer of squares", () => { dock("layers"); L.add({ kind: "cells", name: "New squares" }); }], ["Add the chance layer", () => { dock("layers"); L.add({ kind: "chance", name: "Chance of getting through" }); }], ["Clear the selection", () => { say.turn++; say.place = null; say.pin?.remove(); spokes({}, []); H.beam.set([]); link.a = link.b = link.held = null; idle(); show("link"); }], ["Look straight down", () => map.easeTo({ pitch: 0, bearing: 0 })]].map(([name, run]) => ({ name, what: "Command", run }));
  HopSearch.attach($("cmd"), () => [...COMMANDS, ...d.repeaters], (h) => (h.run ? ($("cmd").querySelector("input").value = "", h.run()) : inspect(h)), H.cfg.placeSearchUrl);
  addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); $("cmd").querySelector("input").select(); } });
  addEventListener("resize", () => tab === "link" && bench());
  dock("layers"); idle(); show("repeaters");
  window.optReady = true; window.optTest = async () => { await inspect({ lat: 56.163, lon: -3.674 }); document.querySelector('[data-who="1"]').click(); }; window.optMore = { dock, show, solve: () => solve(gaps[0]) };
});
