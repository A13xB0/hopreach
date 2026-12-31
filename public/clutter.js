// What someone on the ground loses to the trees and buildings around them, from
// the map the server uses. internal/clutter has the format and the same sums.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.HopClutter = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const MAGIC = "HRCLUTTER1",
    HEAD = MAGIC.length + 40;

  function parse(buffer) {
    if (new TextDecoder().decode(new Uint8Array(buffer, 0, MAGIC.length)) !== MAGIC)
      throw new Error("not a map of trees and buildings");
    const v = new DataView(buffer, MAGIC.length),
      [south, north, west, east] = [0, 8, 16, 24].map((at) => v.getFloat64(at, true));
    return { south, north, west, east, w: v.getUint32(32, true), h: v.getUint32(36, true), cells: new Uint8Array(buffer, HEAD) };
  }

  // (lat, lon) to dB, for these propagation settings. m is null for bare ground.
  function losses(m, { treeLossDb: trees = 0, builtLossDb: built = 0, listenerLossDb: always = 0 }) {
    return (lat, lon) => {
      if (!m || lat <= m.south || lat > m.north || lon < m.west || lon >= m.east) return always;
      const x = Math.min(m.w - 1, Math.floor(((lon - m.west) / (m.east - m.west)) * m.w)),
        y = Math.min(m.h - 1, Math.floor(((m.north - lat) / (m.north - m.south)) * m.h)),
        c = m.cells[y * m.w + x];
      return always + ((c >> 4) * trees + (c & 15) * built) / 15;
    };
  }

  let held = null;
  async function read(url) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
    return parse(await new Response(r.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
  }
  // Without the map the planner still works, only kinder to wooded ground.
  async function load(propagation) {
    if (!propagation.clutterUrl) return losses(null, propagation);
    held ??= read(propagation.clutterUrl);
    try {
      return losses(await held, propagation);
    } catch (err) {
      held = null;
      console.warn("Trees and buildings:", err.message || err);
      return losses(null, propagation);
    }
  }
  return { load, losses, parse };
});
