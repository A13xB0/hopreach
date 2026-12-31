// The chance of getting through: the coverage map's guess, corrected by what
// people found close by. Pure, so `node --test` can reach it.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.HopChance = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const REACH = 5; // squares either side that count as close by
  const GUESS = 2; // how many tries the map's guess is worth

  const binOf = (db) => (db === null || db < 0 ? 0 : db < 5 ? 1 : db < 10 ? 2 : 3);

  // How often each strength on the map came true: none, weak, fair, strong.
  function rates(cells, worked) {
    const n = [0, 0, 0, 0], ok = [0, 0, 0, 0];
    for (const c of cells) if (c.predicted >= -1) { const b = binOf(c.predicted); n[b]++; ok[b] += worked(c) ? 1 : 0; }
    return n.map((k, i) => (k ? ok[i] / k : 0.5));
  }

  // cells to a function (row, col) giving nearby evidence: { tries, worked },
  // where the closest squares count most.
  function evidence(cells, worked) {
    if (!cells.length) return () => ({ tries: 0, worked: 0 });
    let r0 = Infinity, r1 = -Infinity, c0 = Infinity, c1 = -Infinity;
    for (const c of cells) { r0 = Math.min(r0, c.row); r1 = Math.max(r1, c.row); c0 = Math.min(c0, c.col); c1 = Math.max(c1, c.col); }
    r0 -= REACH; c0 -= REACH; r1 += REACH; c1 += REACH;
    const w = c1 - c0 + 1, tries = new Float32Array(w * (r1 - r0 + 1)), good = new Float32Array(tries.length), near = [];
    for (let i = -REACH; i <= REACH; i++) for (let j = -REACH; j <= REACH; j++) { const d2 = i * i + j * j; if (d2 <= REACH * REACH) near.push([i * w + j, Math.exp((-2 * d2) / (REACH * REACH))]); }
    for (const c of cells) {
      const at = (c.row - r0) * w + c.col - c0, ok = worked(c), sure = Math.min(1, c.count / 3);
      for (const [step, k] of near) { tries[at + step] += k * sure; if (ok) good[at + step] += k * sure; }
    }
    return (row, col) => { if (row < r0 || row > r1 || col < c0 || col > c1) return { tries: 0, worked: 0 }; const at = (row - r0) * w + col - c0; return { tries: tries[at], worked: good[at] }; };
  }

  const chance = (rate, near) => (rate * GUESS + near.worked) / (GUESS + near.tries);
  const inTen = (p) => Math.max(0, Math.min(10, Math.round(p * 10)));
  return { rates, evidence, chance, binOf, inTen };
});
