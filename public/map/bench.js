// One link: the ground between two aerials held in memory, so heights can be
// changed and the answer redrawn at once.
(function (root) {
  "use strict";
  const N = 260,
    R = root.HopReach;

  async function hold(cfg, a, b) {
    await Propagation.ready;
    const pad = 0.02,
      km = R.kmBetween(a, b),
      grid = await Terrain.buildLocalGrid(cfg.demTileURLBase, Math.min(km > 60 ? 9 : 10, cfg.demZoom), {
        south: Math.min(a.lat, b.lat) - pad,
        north: Math.max(a.lat, b.lat) + pad,
        west: Math.min(a.lon, b.lon) - pad,
        east: Math.max(a.lon, b.lon) + pad,
      });
    const heights = Array.from({ length: N + 1 }, (_, i) =>
      grid.at(a.lat + ((b.lat - a.lat) * i) / N, a.lon + ((b.lon - a.lon) * i) / N),
    );
    const margin = (ha, hb) =>
      Propagation.pathMargin(grid, R.withHeight(cfg.propagation, ha), b.lat, b.lon, heights[N] + hb, a.lat, a.lon, km);
    // The lowest mast that works, raising one end or both. null: not by 40 m.
    const least = (ha, hb, which) => {
      for (let h = 1; h <= 40; h++)
        if (margin(which === "b" ? ha : Math.max(ha, h), which === "a" ? hb : Math.max(hb, h)) >= 0) return h;
      return null;
    };
    return {
      a,
      b,
      km,
      margin,
      least,
      at: (ha, hb) => {
        const m = margin(ha, hb);
        const { kind, word } = R.kindOf(m);
        return { ...R.profile(heights, km, ha, hb), a, b, margin: m, works: m >= 0, kind, word };
      },
    };
  }

  // The hills from the side, with the zone the signal needs clear around it.
  // Drag either mast to change its height.
  function draw(box, s, { mhz, heights, names, onHeight }) {
    const w = box.clientWidth,
      h = box.clientHeight,
      l = 56,
      r = 56,
      top = 40,
      base = 34,
      pts = s.points,
      zone = (p) => Math.sqrt((299.792 / mhz) * ((p.km * (s.km - p.km)) / s.km) * 1000);
    const low = Math.min(...pts.map((p) => p.seen)),
      high = Math.max(...pts.map((p) => Math.max(p.seen, p.line + zone(p) * 0.6)), low + 60),
      x = (km) => l + (km / s.km) * (w - l - r),
      y = (m) => h - base - ((m - low) / (high - low)) * (h - top - base),
      f = (n) => n.toFixed(1);
    const step = [50, 100, 200, 250, 500].find((k) => (high - low) / k < 5) || 500,
      ticks = [];
    for (let m = Math.ceil(low / step) * step; m < high; m += step) ticks.push(m);
    const kms = [2, 5, 10, 20, 50].find((k) => s.km / k < Math.min(9, w / 75)) || 50,
      along = [];
    for (let k = 0; k < s.km; k += kms) along.push(k);
    const oval = [
      ...pts.map((p) => `${f(x(p.km))},${f(y(p.line + 0.6 * zone(p)))}`),
      ...[...pts].reverse().map((p) => `${f(x(p.km))},${f(y(p.line - 0.6 * zone(p)))}`),
    ].join(" ");
    const land = `${f(x(0))},${h - base} ${pts.map((p) => `${f(x(p.km))},${f(y(p.seen))}`).join(" ")} ${f(x(s.km))},${h - base}`,
      tone = s.works ? "good" : "bad";
    const mast = (p, i) =>
      `<g class="mast" data-end="${i}" tabindex="0" role="slider" aria-label="${names[i]} mast height" aria-valuenow="${heights[i]}" aria-valuetext="${heights[i]} metres"><rect x="${x(p.km) - 26}" y="${Math.min(y(p.line) - 26, y(p.seen) - 50)}" width="52" height="${Math.max(60, y(p.seen) - y(p.line) + 40)}" fill="transparent"/><line x1="${x(p.km)}" x2="${x(p.km)}" y1="${y(p.seen)}" y2="${y(p.line)}"/><circle cx="${x(p.km)}" cy="${y(p.line)}" r="8"/><text x="${x(p.km) + (i ? -14 : 14)}" y="${y(p.line) - 14}" text-anchor="${i ? "end" : "start"}">${heights[i]} m mast</text></g>`;
    box.innerHTML = `<svg class="bench ${tone}" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
      ${ticks.map((m) => `<line class="grid" x1="${l}" x2="${w - r}" y1="${y(m)}" y2="${y(m)}"/><text class="tick" x="${l - 8}" y="${y(m) + 4}" text-anchor="end">${m} m</text>`).join("")}
      <polygon class="zone" points="${oval}"/><polygon class="land" points="${land}"/>
      <polyline class="straight" points="${f(x(0))},${f(y(s.from))} ${f(x(s.km))},${f(y(s.to))}"/>
      ${s.works && !s.clear ? `<polyline class="bend" points="${pts.map((p) => `${f(x(p.km))},${f(y(p.path))}`).join(" ")}"/>` : ""}
      ${s.clear ? "" : `<g class="hit"><circle cx="${x(s.worst.km)}" cy="${y(s.worst.seen)}" r="5"/><text x="${Math.max(l + 100, Math.min(w - r - 100, x(s.worst.km)))}" y="${y(s.worst.seen) + (Math.min(x(s.worst.km) - l, w - r - x(s.worst.km)) < 100 || y(s.worst.seen) < 56 ? 26 : -12)}" text-anchor="middle">${Math.max(1, Math.round(s.worst.over))} m in the way</text></g>`}
      ${along.map((k) => `<text class="tick" x="${x(k)}" y="${h - 12}" text-anchor="middle">${k} km</text>`).join("")}
      ${mast(pts[0], 0)}${mast(pts[N], 1)}</svg>`;
    box.querySelectorAll(".mast").forEach((g) => {
      const i = +g.dataset.end,
        set = (v) => onHeight(i, Math.max(1, Math.min(40, Math.round(v))));
      g.onpointerdown = (e) => {
        e.preventDefault();
        const y0 = e.clientY,
          h0 = heights[i],
          move = (m) => set(h0 + (y0 - m.clientY) / 5);
        addEventListener("pointermove", move);
        addEventListener("pointerup", () => removeEventListener("pointermove", move), { once: true });
      };
      g.onkeydown = (e) => {
        const d = { ArrowUp: 1, ArrowDown: -1 }[e.key];
        if (d) {
          e.preventDefault();
          set(heights[i] + d);
          box.querySelector(`[data-end="${i}"]`)?.focus();
        }
      };
    });
  }
  root.HopBench = { hold, draw };
})(self);
