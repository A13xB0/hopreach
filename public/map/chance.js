// How often the coverage map comes true, from where people have tested.
// internal/planapi/tests.go does the same sums. Pure, so `node --test` can reach it.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.HopChance = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  // No signal, weak, fair, strong.
  const binOf = (db) => (db === null || db < 0 ? 0 : db < 5 ? 1 : db < 10 ? 2 : 3);

  function rates(cells, worked) {
    const n = [0, 0, 0, 0],
      ok = [0, 0, 0, 0];
    for (const c of cells) {
      if (c.predicted < -1) continue; // nothing was predicted there
      const b = binOf(c.predicted);
      n[b]++;
      ok[b] += worked(c) ? 1 : 0;
    }
    return n.map((k, i) => (k ? ok[i] / k : 0.5));
  }
  return { rates, binOf };
});
