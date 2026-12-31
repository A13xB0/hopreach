// The sums and the sentences: who should hear you, what's in the way, and how
// to say it. Terrain and radio maths come from the same code as the server.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.HopReach = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const RANGE_KM = 50, ZOOM = 10, SAMPLES = 180;
  const BULGE_KM = 2 * (4 / 3) * 6371; // radio bends a little over the horizon

  const KINDS = [
    { from: 10, kind: "strong", word: "Strong" },
    { from: 5, kind: "fair", word: "Fair" },
    { from: 0, kind: "weak", word: "Weak" },
    { from: -10, kind: "short", word: "Just short" },
    { from: -Infinity, kind: "blocked", word: "Blocked" },
  ];
  const kindOf = (db) => KINDS.find((k) => db >= k.from);

  const params = new WeakMap(); // the maths module keeps one handle per object
  function withHeight(base, h) {
    if (!params.has(base)) params.set(base, new Map());
    const mine = params.get(base);
    if (!mine.has(h)) mine.set(h, { ...base, rxHeightM: h });
    return mine.get(h);
  }
  const kmBetween = (a, b) => {
    const r = Math.PI / 180, x = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
    return 12742 * Math.asin(Math.sqrt(x));
  };

  async function ground(cfg, points) {
    await Propagation.ready;
    const pad = 0.02, la = points.map((p) => p.lat), lo = points.map((p) => p.lon);
    return Terrain.buildLocalGrid(cfg.demTileURLBase, Math.min(ZOOM, cfg.demZoom), { south: Math.min(...la) - pad, north: Math.max(...la) + pad, west: Math.min(...lo) - pad, east: Math.max(...lo) + pad });
  }

  // Every repeater near enough to matter, best first, each with the ground between.
  async function whoHears(cfg, at, heightM, repeaters, mastM) {
    const near = repeaters.map((r) => ({ ...r, km: kmBetween(at, r) })).filter((r) => r.km <= RANGE_KM && r.km > 0.02);
    if (!near.length) return [];
    const grid = await ground(cfg, [at, ...near]), p = withHeight(cfg.propagation, heightM);
    return near
      .map((r) => ({ ...r, mastM, margin: Propagation.pathMargin(grid, p, r.lat, r.lon, grid.at(r.lat, r.lon) + mastM, at.lat, at.lon, r.km) }))
      .sort((a, b) => b.margin - a.margin).slice(0, 8)
      .map((r) => ({ ...r, ...kindOf(r.margin), slice: slice(grid, at, heightM, r, mastM) }));
  }

  async function link(cfg, a, ha, b, hb) {
    const grid = await ground(cfg, [a, b]), km = kmBetween(a, b);
    const margin = Propagation.pathMargin(grid, withHeight(cfg.propagation, ha), b.lat, b.lon, grid.at(b.lat, b.lon) + hb, a.lat, a.lon, km);
    return { ...b, km, margin, ...kindOf(margin), slice: slice(grid, a, ha, b, hb) };
  }

  function slice(grid, a, ha, b, hb) {
    const heights = Array.from({ length: SAMPLES + 1 }, (_, i) => grid.at(a.lat + ((b.lat - a.lat) * i) / SAMPLES, a.lon + ((b.lon - a.lon) * i) / SAMPLES));
    return { ...profile(heights, kmBetween(a, b), ha, hb), a, b };
  }

  // Ground against the straight line between two aerials. Where the earth curves
  // away it is added to the ground, so the line can be drawn straight.
  function profile(heights, km, ha, hb) {
    const n = heights.length - 1, from = heights[0] + ha, to = heights[n] + hb;
    const points = heights.map((g, i) => {
      const d = (i / n) * km, curve = (d * (km - d) * 1000) / BULGE_KM;
      return { km: d, ground: g, seen: g + curve, line: from + ((to - from) * i) / n };
    });
    let worst = null;
    for (const p of points.slice(1, -1)) if (!worst || p.seen - p.line > worst.over) worst = { ...p, over: p.seen - p.line };
    over(points);
    return { points, km, from, to, worst, clear: !worst || worst.over <= 0 };
  }

  // The way a signal goes: straight where it can, otherwise pulled tight over
  // the tops of the hills like a string.
  function over(points) {
    const last = points.length - 1, y = (i) => (i === 0 || i === last ? points[i].line : points[i].seen + 2), hull = [];
    for (let i = 0; i <= last; i++) {
      while (hull.length > 1) {
        const [a, b] = hull.slice(-2);
        if ((y(b) - y(a)) * (i - a) > (y(i) - y(a)) * (b - a)) break;
        hull.pop();
      }
      hull.push(i);
    }
    for (let h = 0; h < hull.length - 1; h++) for (let a = hull[h], b = hull[h + 1], i = a; i <= b; i++) points[i].path = y(a) + ((y(b) - y(a)) * (i - a)) / (b - a);
  }

  const far = (km) => (km < 1 ? `${Math.max(50, Math.round(km * 20) * 50)} m` : km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`);

  function why(s, margin) {
    if (s.clear) return "Nothing is in the way.";
    const w = s.worst, end = w.km < 0.4 ? "right beside you" : s.km - w.km < 0.4 ? "right beside the far end" : `${far(w.km)} away`;
    const over = Math.max(1, Math.round(w.over));
    if (margin >= 0 && over < 5) return "It only just clips the ground.";
    return margin >= 0 ? `The ground ${end} sticks up ${over} m into the path, but enough signal bends over it.` : `The ground ${end} is ${over} m too high to see over.`;
  }

  function answer(list, name) {
    const good = list.filter((r) => r.margin >= 0), best = list[0], here = name ? ` from ${name}` : " from here";
    if (!best) return { tone: "no", title: `No repeaters near enough${here}`, text: "The nearest is more than 50 km away. Someone would need to put one up closer." };
    if (!good.length) return { tone: "no", title: `Probably not${here}`, text: `${best.name} comes closest. ${why(best.slice, best.margin)} Try higher up, or a spot on the other side of the hill.` };
    const others = good.length === 1 ? "It's the only one likely to hear you." : `${good.length - 1} more should hear you too.`;
    if (best.margin >= 10) return { tone: "yes", title: `Yes, you should get through${here}`, text: `${best.name} is your best bet, ${far(best.km)} away. ${others}` };
    return { tone: "maybe", title: `Maybe${here}`, text: `${best.name} is just about in reach, ${far(best.km)} away. ${others} Getting higher up will help.` };
  }

  // What people measured close by: worked, failed, and when it last worked.
  function measuredNear(cells, grid, at, resultOf, withinKm = 1) {
    const out = { worked: 0, failed: 0, last: 0 };
    for (const c of cells) {
      const p = { lat: (c.row + 0.5) * grid.lat, lon: (c.col + 0.5) * grid.lon };
      if (Math.abs(p.lat - at.lat) > 0.02 || kmBetween(p, at) > withinKm) continue;
      const r = resultOf(c);
      if (r === "failed") out.failed++;
      else { out.worked++; out.last = Math.max(out.last, c.seen); }
    }
    return out;
  }

  return { whoHears, withHeight, link, profile, why, answer, measuredNear, kindOf, kmBetween, far };
});
