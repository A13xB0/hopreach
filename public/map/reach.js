// The shape of a radio path over the ground, and what to call its strength.
// The signal sums themselves are the server's own (propagation.js).
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.HopReach = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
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
    const r = Math.PI / 180,
      x =
        Math.sin(((b.lat - a.lat) * r) / 2) ** 2 +
        Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
    return 12742 * Math.asin(Math.sqrt(x));
  };

  // Ground against the straight line between two aerials. Where the earth curves
  // away it is added to the ground, so the line can be drawn straight.
  function profile(heights, km, ha, hb) {
    const n = heights.length - 1,
      from = heights[0] + ha,
      to = heights[n] + hb;
    const points = heights.map((g, i) => {
      const d = (i / n) * km,
        curve = (d * (km - d) * 1000) / BULGE_KM;
      return { km: d, ground: g, seen: g + curve, line: from + ((to - from) * i) / n };
    });
    let worst = null;
    for (const p of points.slice(1, -1))
      if (!worst || p.seen - p.line > worst.over) worst = { ...p, over: p.seen - p.line };
    over(points);
    return { points, km, from, to, worst, clear: !worst || worst.over <= 0 };
  }

  // The way a signal goes: straight where it can, otherwise pulled tight over
  // the tops of the hills like a string.
  function over(points) {
    const last = points.length - 1,
      y = (i) => (i === 0 || i === last ? points[i].line : points[i].seen + 2),
      hull = [];
    for (let i = 0; i <= last; i++) {
      while (hull.length > 1) {
        const [a, b] = hull.slice(-2);
        if ((y(b) - y(a)) * (i - a) > (y(i) - y(a)) * (b - a)) break;
        hull.pop();
      }
      hull.push(i);
    }
    for (let h = 0; h < hull.length - 1; h++)
      for (let a = hull[h], b = hull[h + 1], i = a; i <= b; i++)
        points[i].path = y(a) + ((y(b) - y(a)) * (i - a)) / (b - a);
  }

  return { withHeight, profile, kindOf, kmBetween };
});
