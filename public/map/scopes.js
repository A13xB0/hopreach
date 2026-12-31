// Region scopes: which there are, which repeaters carry them, and their
// coverage added together. Pure, so `node --test` can reach it.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.HopScopes = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const NONE = "unscoped"; // the box for repeaters with no known scope

  // Every scope a repeater carries or the server has coverage for, busiest first.
  function list(repeaters, covered) {
    const n = new Map(covered.map((s) => [s, 0]));
    for (const r of repeaters) for (const s of r.scopes) n.set(s, (n.get(s) || 0) + 1);
    const all = [...n]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    return [...all, { name: NONE, count: repeaters.filter((r) => !r.scopes.length).length }];
  }

  // Nothing ticked means everything shows.
  const matches = (r, picked) =>
    !picked.size || (r.scopes.length ? r.scopes.some((s) => picked.has(s)) : picked.has(NONE));

  // Several coverage fields as one: the strongest signal at each spot.
  function together(fields) {
    return {
      async load(b, zoom) {
        const ats = await Promise.all(fields.map((f) => f.load(b, zoom)));
        return (lat, lon) => {
          let best = null;
          for (const at of ats) {
            const v = at(lat, lon);
            if (v !== null && (best === null || v > best)) best = v;
          }
          return best;
        };
      },
    };
  }
  return { NONE, list, matches, together };
});
