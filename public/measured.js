// Measured coverage (data/measured.json, from internal/meshmapper): what each
// square's results mean, how they compare with the estimate, and how to group
// them when zoomed out. Pure, so `node --test` can reach it.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.HopReachMeasured = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // MeshMapper's type bits.
  const BIDIR = 1, TX = 2, RX = 4, DISC = 8, DEAD = 16;
  // "Strong" is where the estimate is about as green as it gets.
  const STRONG_DB = 10;
  const PREDICTED_NONE = -1, PREDICTED_UNKNOWN = -2;

  // Blue, yellow and red stay apart for colour-blind readers, and none of them
  // is the estimate's orange-to-green.
  const COLOURS = {
    worked: "#38bdf8", partly: "#fde047", failed: "#f43f5e",
    better: "#38bdf8", worse: "#f43f5e", agrees: "#94a3b8",
  };
  const MODES = {
    results: [["worked", "Got through and heard back"], ["partly", "Only one way, or no route"], ["failed", "Tried, nothing came back"]],
    compare: [["better", "Worked where none is estimated"], ["worse", "Failed where strong is estimated"], ["agrees", "No clear disagreement"]],
  };

  function decode(json) {
    return {
      ...json,
      cells: json.cells.map(([row, col, mask, count, snr, seen, predicted]) => ({ row, col, mask, count, snr, seen, predicted })),
    };
  }

  function resultOf(cell) {
    if (cell.mask & (BIDIR | DISC)) return "worked";
    if (cell.mask & (TX | RX | DEAD)) return "partly";
    return "failed";
  }

  // One failed ping can be a busy moment, so only repeated failures count
  // against the estimate. One success is proof it can work.
  function comparisonOf(cell) {
    const result = resultOf(cell);
    if (cell.predicted === PREDICTED_NONE && result === "worked") return "better";
    if (cell.predicted >= STRONG_DB && result === "failed" && cell.count >= 3) return "worse";
    return "agrees";
  }

  const classOf = (cell, mode) => (mode === "compare" ? comparisonOf(cell) : resultOf(cell));

  // Squares under a few pixels wide are grouped, and each group takes its
  // commonest result, so zooming out doesn't make one result hide the rest.
  function group(cells, size, mode) {
    if (size <= 1) return cells.map((c) => ({ row: c.row, col: c.col, kind: classOf(c, mode), sure: c.count >= 3 }));
    const groups = new Map();
    for (const c of cells) {
      const row = Math.floor(c.row / size) * size, col = Math.floor(c.col / size) * size, key = `${row}_${col}`;
      let g = groups.get(key);
      if (!g) groups.set(key, (g = { row, col, n: {}, count: 0 }));
      const kind = classOf(c, mode);
      g.n[kind] = (g.n[kind] || 0) + 1;
      g.count += c.count;
    }
    return [...groups.values()].map((g) => ({
      row: g.row, col: g.col, sure: g.count >= 3,
      kind: Object.keys(g.n).reduce((a, b) => (g.n[b] > g.n[a] ? b : a)),
    }));
  }

  // Squares per group, a power of two, so each is at least minPx wide.
  function groupSize(cellPx, minPx) {
    let size = 1;
    while (cellPx * size < minPx) size *= 2;
    return size;
  }

  function estimateText(predicted) {
    if (predicted === PREDICTED_UNKNOWN) return "Not estimated here";
    if (predicted === PREDICTED_NONE) return "No coverage";
    return predicted >= STRONG_DB ? "Strong signal" : predicted >= 5 ? "Fair signal" : "Marginal signal";
  }

  return { COLOURS, MODES, decode, resultOf, comparisonOf, group, groupSize, estimateText };
});
