// Where people failed most, and where a repeater would fix it.
(function (root) {
  "use strict";
  const R = root.HopReach, WIDE_KM = 3, SEARCH_KM = 7;

  // Greedy: the thickest patch of failures first, then the next one outside it.
  function find(cells, most = 40) {
    const block = new Map();
    for (const c of cells) { const k = `${Math.floor(c.row / 8)}_${Math.floor(c.col / 8)}`; (block.get(k) || block.set(k, []).get(k)).push(c); }
    const seeds = [...block.values()].map((b) => b.filter((c) => c.result === "failed")).filter((b) => b.length >= 6).sort((a, b) => b.length - a.length), out = [], used = new Set();
    for (const seed of seeds) {
      const left = seed.filter((c) => !used.has(c)); if (left.length < 6) continue;
      const mid = { lat: left.reduce((s, c) => s + c.lat, 0) / left.length, lon: left.reduce((s, c) => s + c.lon, 0) / left.length };
      const here = cells.filter((c) => !used.has(c) && Math.abs(c.lat - mid.lat) < 0.04 && R.kmBetween(c, mid) <= WIDE_KM), failed = here.filter((c) => c.result === "failed");
      if (failed.length / here.length < 0.6 || failed.length < 10) continue;
      here.forEach((c) => used.add(c));
      out.push({ ...mid, failed, tried: here.length, share: failed.length / here.length });
    }
    return out.sort((a, b) => b.failed.length * b.share - a.failed.length * a.share).slice(0, most);
  }

  // "hills": the map agrees there's little signal. "other": the map says it
  // should work, so buildings, trees or busy airwaves are likelier.
  const cause = (g) => (g.failed.filter((c) => c.predicted < 5).length * 2 >= g.failed.length ? "hills" : "other");

  // High ground nearby, scored by the failed squares it should fix. Each square
  // counts as much as the map has been right before at that strength.
  async function fix(H, gap, mast) {
    await Propagation.ready;
    const dLat = SEARCH_KM / 111, dLon = dLat / Math.cos((gap.lat * Math.PI) / 180), S = 34, grid = await Terrain.buildLocalGrid(H.cfg.demTileURLBase, Math.min(10, H.cfg.demZoom), { south: gap.lat - dLat - 0.03, north: gap.lat + dLat + 0.03, west: gap.lon - dLon - 0.05, east: gap.lon + dLon + 0.05 });
    const spots = []; for (let i = 0; i <= S; i++) for (let j = 0; j <= S; j++) { const p = { lat: gap.lat - dLat + (2 * dLat * i) / S, lon: gap.lon - dLon + (2 * dLon * j) / S, i, j }; p.m = grid.at(p.lat, p.lon); if (p.m > 0 && R.kmBetween(p, gap) <= SEARCH_KM) spots.push(p); }
    const at = new Map(spots.map((p) => [p.i * 100 + p.j, p.m])), tops = spots.filter((p) => [-1, 0, 1].every((a) => [-1, 0, 1].every((b) => (at.get((p.i + a) * 100 + p.j + b) ?? -1) <= p.m))).sort((a, b) => b.m - a.m).slice(0, 24);
    const every = Math.ceil(gap.failed.length / 60), sample = gap.failed.filter((_, i) => i % every === 0), hand = R.withHeight(H.cfg.propagation, 1.5), margin = (p, c) => Propagation.pathMargin(grid, hand, p.lat, p.lon, p.m + mast, c.lat, c.lon, R.kmBetween(p, c));
    const worth = (db) => (db < 0 ? 0 : H.data.rates[root.HopChance.binOf(db)]);
    for (const p of tops) p.fixes = sample.reduce((s, c) => s + worth(margin(p, c)), 0) / sample.length;
    const best = tops.sort((a, b) => b.fixes - a.fixes || b.m - a.m).slice(0, 3);
    for (const p of best) { p.links = (await R.whoHears(H.cfg, p, mast, H.data.on, H.mast)).filter((r) => r.margin >= 0); p.count = Math.round(p.fixes * gap.failed.length); p.reached = new Set(gap.failed.filter((c) => margin(p, c) >= 0)); }
    return best.sort((a, b) => !!b.links.length - !!a.links.length || b.fixes - a.fixes);
  }
  root.HopGaps = { find, fix, cause };
})(self);
