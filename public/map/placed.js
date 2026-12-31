// What a planned repeater would do: the ground it adds, who it links to, the
// failed tests it reaches, and higher ground close by.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(root, require("./reach.js"));
  else root.HopPlaced = factory(root, root.HopReach);
})(typeof self !== "undefined" ? self : this, function (root, R) {
  "use strict";
  const RANGE_KM = 35,
    ZOOM = 10; // as far, and as finely, as the planner's preview

  // Adds up one planned repeater's part of the preview. covered(lat, lon) says
  // whether the map has signal there now; land(lat, lon) leaves out the sea.
  function tally({ reach, imageWidth: w, imageHeight: h, bounds: b, siteIds }, id, covered, land) {
    const bit = siteIds.indexOf(id);
    if (bit < 0 || bit > 31) return null;
    const dLat = (b.north - b.south) / h,
      dLon = (b.east - b.west) / w;
    let all = 0,
      fresh = 0,
      shared = 0;
    for (let y = 0; y < h; y++) {
      const lat = b.north - (y + 0.5) * dLat,
        km2 = dLat * 110.574 * dLon * 111.32 * Math.cos((lat * Math.PI) / 180);
      for (let x = 0; x < w; x++) {
        const m = reach[y * w + x];
        if (!((m >>> bit) & 1)) continue;
        const lon = b.west + (x + 0.5) * dLon;
        if (!land(lat, lon)) continue;
        all += km2;
        if (covered(lat, lon)) continue;
        fresh += km2;
        if (m >>> 0 !== (1 << bit) >>> 0) shared += km2;
      }
    }
    return { all, fresh, shared };
  }
  const reaches = ({ reach, imageWidth: w, imageHeight: h, bounds: b, siteIds }, id, p) => {
    const bit = siteIds.indexOf(id),
      x = Math.floor(((p.lon - b.west) / (b.east - b.west)) * w),
      y = Math.floor(((b.north - p.lat) / (b.north - b.south)) * h);
    return bit >= 0 && x >= 0 && y >= 0 && x < w && y < h && ((reach[y * w + x] >>> bit) & 1) === 1;
  };

  const box = (p, km) => {
    const la = km / 110.574,
      lo = km / (111.32 * Math.cos((p.lat * Math.PI) / 180));
    return { south: p.lat - la, north: p.lat + la, west: p.lon - lo, east: p.lon + lo };
  };
  let grid = null,
    around = null;
  async function ground(cfg, p) {
    await root.Propagation.ready;
    if (!around || R.kmBetween(around, p) > 8) {
      const at = { ...p };
      grid = root.Terrain.buildLocalGrid(cfg.demTileURLBase, Math.min(ZOOM, cfg.demZoom), box(p, RANGE_KM + 10));
      around = at;
      grid.catch(() => (around = null));
    }
    return grid;
  }
  const margin = (cfg, g, p, mast, q, km) =>
    root.Propagation.pathMargin(g, cfg.propagation, p.lat, p.lon, g.at(p.lat, p.lon) + mast, q.lat, q.lon, km);

  // Every repeater it should reach, strongest first.
  async function links(cfg, p, mast, others) {
    const g = await ground(cfg, p),
      out = [];
    for (const r of others) {
      const km = R.kmBetween(p, r);
      if (km > RANGE_KM || km < 0.01) continue;
      const m = margin(cfg, g, p, mast, r, km);
      if (m >= -10) out.push({ ...r, km, margin: m, ...R.kindOf(m) });
    }
    return { height: g.at(p.lat, p.lon), list: out.sort((a, b) => b.margin - a.margin) };
  }

  // Evenly spread test points in a circle, the same every time.
  function spread(p, km, n) {
    const out = [];
    for (let i = 0; i < n; i++) {
      const r = km * Math.sqrt((i + 0.5) / n),
        t = i * 2.399963;
      out.push({
        lat: p.lat + (r * Math.cos(t)) / 110.574,
        lon: p.lon + (r * Math.sin(t)) / (111.32 * Math.cos((p.lat * Math.PI) / 180)),
      });
    }
    return out;
  }

  // The tops within km, each scored on the ground it would add and its links,
  // against where the repeater stands now.
  async function better(cfg, p, mast, km, others, covered) {
    const g = await ground(cfg, p),
      S = 44,
      b = box(p, km),
      at = [],
      tops = [];
    for (let i = 0; i <= S; i++)
      for (let j = 0; j <= S; j++)
        at.push({ lat: b.south + ((b.north - b.south) * i) / S, lon: b.west + ((b.east - b.west) * j) / S });
    const h = at.map((q) => g.at(q.lat, q.lon)),
      w = S + 1;
    for (let i = 0; i <= S; i++)
      for (let j = 0; j <= S; j++) {
        const k = i * w + j;
        if (h[k] <= 0 || R.kmBetween(at[k], p) > km) continue;
        let top = true;
        for (let a = -1; a <= 1 && top; a++)
          for (let c = -1; c <= 1; c++) {
            const y = i + a,
              x = j + c;
            if (y >= 0 && x >= 0 && y <= S && x <= S && h[y * w + x] > h[k]) {
              top = false;
              break;
            }
          }
        if (top) tops.push({ ...at[k], height: h[k] });
      }
    tops.sort((x, y) => y.height - x.height);
    const pick = [];
    for (const t of tops) if (pick.length < 14 && pick.every((q) => R.kmBetween(q, t) > km / 8)) pick.push(t);
    const tests = spread(p, RANGE_KM, 1500).filter((q) => g.at(q.lat, q.lon) > 0 && !covered(q.lat, q.lon)),
      each = (Math.PI * RANGE_KM ** 2) / 1500;
    const near = others.filter((r) => R.kmBetween(p, r) <= RANGE_KM + km);
    const score = (s) => {
      const adds =
        each *
        tests.reduce((n, q) => {
          const d = R.kmBetween(s, q);
          return n + (d > 0.01 && d <= RANGE_KM && margin(cfg, g, s, mast, q, d) >= 0 ? 1 : 0);
        }, 0);
      return {
        ...s,
        adds,
        links: near.filter((r) => {
          const d = R.kmBetween(s, r);
          return d > 0.01 && d <= RANGE_KM && margin(cfg, g, s, mast, r, d) >= 0;
        }).length,
      };
    };
    const now = score({ ...p, height: g.at(p.lat, p.lon) });
    return {
      now,
      spots: pick
        .map(score)
        .filter((s) => improves(s, now))
        .sort((a, c) => !!c.links - !!a.links || c.adds - a.adds)
        .slice(0, 3),
    };
  }
  // Better means joining the mesh when this one can't, or clearly more new
  // ground without losing the mesh.
  const improves = (s, now) =>
    (s.links > 0 && now.links === 0) || ((s.links > 0 || now.links === 0) && s.adds > now.adds * 1.1 + 2);

  const area = (km2) => (km2 < 1 ? "Under 1 km²" : `${Math.round(km2).toLocaleString()} km²`);
  function direction(a, b) {
    const y = (b.lon - a.lon) * Math.cos((a.lat * Math.PI) / 180),
      t = (Math.atan2(y, b.lat - a.lat) * 180) / Math.PI;
    return ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"][
      Math.round((t + 360) / 45) % 8
    ];
  }
  return { RANGE_KM, tally, reaches, links, better, improves, spread, area, direction, box, ground };
});
