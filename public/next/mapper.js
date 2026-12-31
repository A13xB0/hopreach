// The MeshMapper place: what people measured, square by square, and who heard them.
(function (root) {
  "use strict";
  const NAMES = {
    results: [["worked", "Got through"], ["partly", "One way only"], ["failed", "Nothing came back"]],
    compare: [["better", "Worked where we said no"], ["worse", "Failed where we said strong"]],
  };
  const AGES = [["Any time", 0], ["30 days", 30], ["7 days", 7]];

  function create({ $, s, data, map, M, R, cfg, look, esc, mast, answers, day, plural }) {
    const view = { mode: "results", days: 0, off: new Set(), by: null, at: null };
    const colour = (k) => { const c = look(); return { worked: c.worked, better: c.worked, partly: c.partly }[k] || c.failed; };
    const kind = (c) => (view.mode === "compare" ? M.comparisonOf(c) : M.resultOf(c));
    const heardBy = (c) => data.heard?.squares[`${c.row}_${c.col}`] || [];
    const recent = () => { const from = view.days ? data.measured.generated_at - view.days * 86400 : 0; return data.measured.cells.filter((c) => c.seen >= from && (view.by === null || heardBy(c).includes(view.by))); };
    const swatch = (k) => `<i class="sw" style="background:${colour(k)}"></i>`;

    // Squares, grouped while they'd be too small to see.
    function draw() {
      const src = map.getSource("measured");
      if (!src || !data.measured) return;
      const g = data.measured.grid, px = (g.lon / 360) * 512 * 2 ** map.getZoom(), size = M.groupSize(px, 4);
      const cells = recent().filter((c) => !view.off.has(kind(c)) && kind(c) !== "agrees");
      src.setData({ type: "FeatureCollection", features: M.group(cells, size, view.mode).map((c) => { const y = c.row * g.lat, x = c.col * g.lon, h = g.lat * size, w = g.lon * size; return { type: "Feature", geometry: { type: "Polygon", coordinates: [[[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]] }, properties: { kind: c.kind, sure: c.sure } }; }) });
      const at = view.at, box = at ? [[at.col, at.row], [at.col + 1, at.row], [at.col + 1, at.row + 1], [at.col, at.row + 1], [at.col, at.row]].map(([x, y]) => [x * g.lon, y * g.lat]) : [];
      map.getSource("picked").setData({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: box } });
    }
    let zoomed = 0;
    map.on("zoomend", () => { const z = Math.floor(map.getZoom() * 2); if (s.place === "meshmapper" && z !== zoomed) { zoomed = z; draw(); } });

    async function open() {
      await data.loadMeasured();
      if (s.place !== "meshmapper") return;
      if (!data.measured.cells.length) return void ($("answer").innerHTML = "<p>No measurements have been loaded yet.</p>");
      view.at = null; answers.hush(); draw();
      const cells = recent(), names = NAMES[view.mode], n = Object.fromEntries(names.map(([k]) => [k, cells.filter((c) => kind(c) === k).length])), all = cells.length || 1, by = view.by === null ? null : data.heard.repeaters[view.by];
      const seg = (id, items, now) => `<div class="seg" id="${id}">${items.map(([t, v]) => `<button type="button" data-v="${v}" aria-pressed="${v === now}">${t}</button>`).join("")}</div>`;
      const top = by ? [] : (() => { const k = new Map(); for (const c of cells) for (const i of heardBy(c)) k.set(i, (k.get(i) || 0) + 1); return [...k].sort((a, b) => b[1] - a[1]).slice(0, 5); })();
      $("answer").innerHTML = `${by ? `<div class="found"><h2>Only ${esc(by[1])}</h2><p>${plural(cells.length, "square")} where it heard the car.</p><button class="go second" id="all">Show every repeater</button></div>` : ""}
        ${seg("mode", [["Results", "results"], ["Against our map", "compare"]], view.mode)}
        ${view.mode === "results" ? `<div class="split" aria-hidden="true">${names.map(([k]) => `<i style="flex:${n[k]};background:${colour(k)}"></i>`).join("")}</div>` : ""}
        <ul class="kinds">${names.map(([k, t]) => `<li><button data-kind="${k}" aria-pressed="${!view.off.has(k)}" title="Show or hide these">${swatch(k)}<b>${t}</b><span>${n[k].toLocaleString()}${view.mode === "results" ? `<small>${Math.round((100 * n[k]) / all)}%</small>` : ""}</span></button></li>`).join("")}</ul>
        ${seg("age", AGES, view.days)}
        <p class="quiet">${by ? "" : `${cells.length.toLocaleString()} squares, each about 300 m across. `}${view.mode === "compare" ? "Failed squares need three tries or more to count. " : "Paler squares have had only one or two tries. "}Click one to see who heard it.</p>
        ${top.length ? `<h3>Heard the most squares</h3><ul class="who">${top.map(([i, k]) => `<li><button data-by="${i}"><b>${esc(data.heard.repeaters[i][1])}</b><i>${k.toLocaleString()}</i></button></li>`).join("")}</ul><p class="quiet">Only squares we could match to a repeater are counted.</p>` : ""}
        <p class="credit">Measured by volunteers driving round with <a href="https://meshmapper.net">MeshMapper</a>, up to ${day(data.measured.generated_at * 1000)}.</p>`;
      const on = (id, f) => $(id)?.addEventListener("click", (e) => { const b = e.target.closest("[data-v]"); if (b) { f(b.dataset.v); open(); } });
      on("mode", (v) => { view.mode = v; view.off.clear(); }); on("age", (v) => (view.days = +v));
      $("all")?.addEventListener("click", () => only(null));
      $("answer").querySelectorAll("[data-kind]").forEach((b) => (b.onclick = () => { const k = b.dataset.kind; view.off.has(k) ? view.off.delete(k) : view.off.add(k); b.setAttribute("aria-pressed", !view.off.has(k)); draw(); }));
      $("answer").querySelectorAll("[data-by]").forEach((b) => (b.onclick = () => only(+b.dataset.by)));
    }

    function only(i) {
      view.by = i; open();
      if (i === null) return;
      const g = data.measured.grid, c = recent(); if (!c.length) return;
      const r = data.heard.repeaters[i], la = [r[2], ...c.map((x) => x.row * g.lat)], lo = [r[3], ...c.map((x) => x.col * g.lon)];
      map.fitBounds([[Math.min(...lo), Math.min(...la)], [Math.max(...lo), Math.max(...la)]], { padding: 60, pitch: map.getPitch(), bearing: map.getBearing(), maxZoom: 13 });
    }
    function repeater(r) {
      const i = data.heard ? data.heard.repeaters.findIndex((x) => x[0] === r.key) : -1;
      if (i >= 0) return only(i);
      answers.hush(); $("answer").innerHTML = `<h2>${esc(r.name)}</h2><p>No measured square has been matched to this repeater yet.</p><button class="go second" id="back">Back to all squares</button>`; $("back").onclick = open;
    }

    // One square: the result first, then who heard it. A guess is always called one.
    async function at(spot) {
      await data.loadMeasured();
      const g = data.measured.grid, row = Math.floor(spot.lat / g.lat), col = Math.floor(spot.lon / g.lon), near = (c) => Math.max(Math.abs(c.row - row), Math.abs(c.col - col)), reach = map.getZoom() < 11 ? 2 : 0;
      const c = data.measured.cells.filter((x) => near(x) <= reach).sort((a, b) => near(a) - near(b))[0], no = ++s.turn, back = `<button class="go second" id="back">Back to all squares</button>`;
      if (!c) { view.at = null; answers.hush(); draw(); $("answer").innerHTML = `<h2>Nobody has tested here</h2><p>Drive or walk through with MeshMapper running and this square will fill in.</p>${back}`; $("back").onclick = open; return; }
      view.at = c; answers.hush(); draw();
      const mid = { lat: (c.row + 0.5) * g.lat, lon: (c.col + 0.5) * g.lon }, r = M.resultOf(c), title = { worked: "It got through here", partly: "It only worked one way here", failed: "Nothing came back from here" }[r], known = heardBy(c).map((i) => data.heard.repeaters[i]).map(([key, name, lat, lon]) => ({ key, name, lat, lon }));
      const facts = `<h2>${title}</h2><dl class="facts"><dt>Tries</dt><dd>${c.count}</dd><dt>Last tried</dt><dd>${day(c.seen * 1000)}</dd><dt>Our map says</dt><dd>${M.estimateText(c.predicted)}</dd></dl>`;
      $("answer").innerHTML = facts + "<p>Looking at the hills…</p>";
      const list = known.length ? (await Promise.all(known.map((k) => R.link(cfg, mid, 1.5, k, mast)))).sort((a, b) => b.margin - a.margin) : (await R.whoHears(cfg, mid, 1.5, data.repeaters.filter((x) => x.on), mast)).slice(0, 3);
      if (no !== s.turn) return;
      const why = known.length ? "" : `<p class="quiet">${r === "failed" ? "These are the repeaters our map expected to hear it." : "The repeater wasn't recorded for this square, so these are our best guess."}</p>`;
      $("answer").innerHTML = `${facts}${list.length ? `<h3>${known.length ? "Heard by" : r === "failed" ? "Should have heard it" : "Most likely heard by"}</h3>${why}${answers.listing(list, !known.length)}` : ""}${back}`;
      $("back").onclick = open;
      if (list.length) { answers.offer(list, "This square"); answers.choose(0, true); }
    }
    return { open, at, repeater, draw, view };
  }
  root.HopMapper = { create };
})(self);
