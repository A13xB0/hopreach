// The Coverage place: where it should work, whose repeaters, and how far to trust it.
(function (root) {
  "use strict";
  const TIERS = [["calibrated_precision", "Sharp, positions corrected"], ["precision", "Sharp, positions as reported"], ["calibrated", "Coarse, positions corrected"], ["standard", "Coarse, positions as reported"]];
  const BANDS = [["Strong", (p) => p >= 10], ["Fair", (p) => p >= 5 && p < 10], ["Weak", (p) => p >= 0 && p < 5], ["None", (p) => p === -1]];
  const HEIGHTS = [["In my hand", 1.5], ["Upstairs", 5], ["On the roof", 9]];
  const PROVEN = 3; // pings before a square counts as evidence

  // How often each strength came true where people measured it.
  function trust(cells, resultOf) {
    return BANDS.map(([word, fits]) => {
      const tried = cells.filter((c) => c.count >= PROVEN && fits(c.predicted)), worked = tried.filter((c) => resultOf(c) === "worked").length;
      return { word, tried: tried.length, share: tried.length ? Math.round((100 * worked) / tried.length) : null };
    });
  }

  function create({ $, s, data, map, M, cfg, look, esc, showLayer, showRepeaters, go, day, R, answers, pin, mast, calm }) {
    const view = { scope: "", tier: "", fade: 100, height: 1.5, spot: null }, rgb = (a) => `rgb(${a.slice(0, 3)})`;
    const count = (c) => +(/\((\d+) repeater/.exec(c.assumptions?.note || "") || [])[1] || 0;
    const chosen = () => (view.scope ? data.meta.scope_coverage[view.scope] : data.meta.coverage[view.tier]);
    function apply() {
      const c = chosen();
      data.field = HopField.serverField(c.tiles, cfg.propagation.marginGreenDb, Date.parse(c.generated_at));
      map.getSource("reach")?.setTiles([`reach://{z}/{x}/{y}?${view.scope}${view.tier}${c.generated_at}`]);
    }
    function ready() { view.tier = TIERS.find(([t]) => data.meta.coverage[t])[0]; apply(); }

    async function open() {
      if (!data.meta) return;
      answers.hush();
      const c = look(), scopes = Object.entries(data.meta.scope_coverage || {}).map(([n, v]) => [n, count(v)]).sort((a, b) => b[1] - a[1]), on = data.repeaters.filter((r) => r.on).length;
      $("answer").innerHTML = `<div class="ramp" style="background:linear-gradient(90deg,${rgb(c.weak)},${rgb(c.strong)})"></div><div class="ends"><span>Weak</span><span>Strong</span></div>
        <p>Click anywhere to see who would hear you there.</p>
        <label class="field">Whose repeaters<select id="scope"><option value="">Everyone's (${on})</option>${scopes.map(([n, k]) => `<option value="${esc(n)}"${n === view.scope ? " selected" : ""}>${esc(n)} (${k})</option>`).join("")}</select></label>
        <label class="field">Colour strength<input type="range" id="fade" min="20" max="100" value="${view.fade}"></label>
        <label class="tick"><input type="checkbox" id="quiet"${s.quiet ? " checked" : ""}> Show quiet repeaters</label>
        <div id="trust"></div>
        <details><summary>How it's worked out</summary><label class="field">Map detail<select id="tier"${view.scope ? " disabled" : ""}>${TIERS.filter(([t]) => data.meta.coverage[t]).map(([t, n]) => `<option value="${t}"${t === view.tier ? " selected" : ""}>${n}</option>`).join("")}</select></label><p class="quiet">From the shape of the land, for a radio held ${chosen().assumptions.rx_height_m} m up. It doesn't know about trees or buildings. Last worked out on ${day(chosen().generated_at)}.</p></details>`;
      $("scope").onchange = (e) => { view.scope = e.target.value; apply(); open(); };
      $("tier").onchange = (e) => { view.tier = e.target.value; apply(); };
      $("fade").oninput = (e) => { view.fade = +e.target.value; showLayer(); };
      $("quiet").onchange = (e) => { s.quiet = e.target.checked; showRepeaters(); };
      await data.loadMeasured();
      const box = $("trust"), rows = trust(data.measured.cells, M.resultOf);
      if (!cfg.measured || !box || s.place !== "coverage" || !rows.some((r) => r.tried)) return;
      box.innerHTML = `<h3>How often it's right</h3><p class="quiet">Out of the squares people have tested, how many got through.</p><table class="trust"><thead><tr><th>Map says</th><th>Got through</th><th>Squares</th></tr></thead><tbody>${rows.map((r) => `<tr title="${r.share ?? 0}% of ${r.tried.toLocaleString()} squares got through"><th>${r.word}</th><td><span class="meter"><i style="width:${r.share ?? 0}%"></i></span>${r.share === null ? "–" : r.share + "%"}</td><td>${r.tried.toLocaleString()}</td></tr>`).join("")}</tbody></table><button class="text" id="wrong">See where it's wrong</button>`;
      $("wrong").onclick = () => go("meshmapper", { compare: true });
    }

    // A spot on the map: who should hear you there, and what's in the way.
    async function at(spot, move) {
      const no = ++s.turn, p = pin(spot); view.spot = spot; s.one = null; answers.hush(); showLayer();
      $("answer").innerHTML = "<h2>Looking at the hills…</h2>";
      if (move) map.flyTo({ center: [spot.lon, spot.lat], zoom: Math.max(map.getZoom(), 10.5), duration: calm ? 0 : 1300 });
      let list; try { [list] = await Promise.all([R.whoHears(cfg, spot, view.height, data.repeaters.filter((r) => r.on), mast), data.loadMeasured()]); } catch (e) { console.error(e); }
      if (no !== s.turn) return;
      if (!list) return void ($("answer").innerHTML = "<h2>The hills couldn't be loaded</h2><p>Check your connection, then click the map again.</p>");
      const a = R.answer(list, spot.name), near = R.measuredNear(data.measured.cells, data.measured.grid, spot, M.resultOf), tried = near.worked + near.failed, rows = list.filter((r, i) => i < 2 || r.margin >= 0).slice(0, 6);
      $("answer").innerHTML = `<h2 class="${a.tone}">${esc(a.title)}</h2><p>${esc(a.text)}</p>
        <div class="seg" id="height" title="How high your radio is">${HEIGHTS.map(([t, h]) => `<button data-h="${h}" aria-pressed="${h === view.height}">${t}</button>`).join("")}</div>
        ${rows.length ? `<h3>${a.tone === "no" ? "Closest to working" : "Who should hear you"}</h3>${answers.listing(rows)}` : ""}
        ${tried ? `<p class="quiet">People tried ${tried} squares within 1 km, and ${near.worked} got through. <button class="text" id="tried">See them</button></p>` : ""}
        <button class="go" id="add">Plan a repeater here</button><button class="go second" id="back">Clear</button>`;
      $("height").onclick = (e) => { const b = e.target.closest("[data-h]"); if (b) { view.height = +b.dataset.h; at(spot); } };
      $("tried")?.addEventListener("click", () => go("meshmapper", { spot }));
      $("add").onclick = () => go("plan", { spot }); $("back").onclick = () => { p.remove(); view.spot = null; s.turn++; showLayer(); open(); };
      if (rows.length) { answers.offer(rows, spot.name || "You"); answers.choose(0, move); }
    }
    return { open, ready, at, view };
  }
  root.HopCoverage = { create, trust };
})(self);
