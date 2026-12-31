// Neighbour lines through the air: mast to mast, lifted over the ridges between.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(root, require("./reach.js"));
  else root.HopAir = factory(root, root.HopReach);
})(typeof self !== "undefined" ? self : this, function (root, R) {
  "use strict";
  const STEPS = 48,
    LIFT = 14,
    MAST = 12; // samples a line; metres over a ridge and over the ground at each end

  // The corners of the line: only where it has to turn over high ground.
  function corners(heights, km) {
    const { points } = R.profile(heights, km, MAST, MAST),
      last = points.length - 1,
      out = [0];
    for (let i = 1; i < last; i++) {
      const a = points[out.at(-1)],
        b = points[i],
        c = points[i + 1],
        turn = (c.path - b.path) / (c.km - b.km) - (b.path - a.path) / (b.km - a.km);
      if (Math.abs(turn) > 1e-6) out.push(i);
    }
    return [...out, last].map((i) => ({
      t: i / last,
      m: points[i].path - (points[i].seen - points[i].ground) + (i && i < last ? LIFT : 0),
    }));
  }
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

  // Lines come in named groups, so each tool replaces only its own.
  function create(map, exaggeration, beams, heightsFor, lift) {
    const beam = beams.create(map, exaggeration, lift),
      groups = new Map(),
      turns = new Map();
    beam.layer.id = "air";
    const show = () => beam.set([...groups.values()].flat());
    async function set(name, lines) {
      const turn = (turns.get(name) || 0) + 1;
      turns.set(name, turn);
      if (!lines.length) {
        groups.delete(name);
        return show();
      }
      const at = await heightsFor(lines.flatMap((l) => [l.a, l.b]));
      if (turn !== turns.get(name)) return;
      const under = [],
        over = [];
      for (const { a, b, color, width } of lines) {
        const spot = (t) => ({ lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t }),
          km = R.kmBetween(a, b);
        if (km < 0.01) continue;
        const line = corners(
          Array.from({ length: STEPS + 1 }, (_, i) => {
            const p = spot(i / STEPS);
            return Math.max(0, at(p.lat, p.lon));
          }),
          km,
        );
        for (let i = 1; i < line.length; i++) {
          const seg = { a: { ...spot(line[i - 1].t), m: line[i - 1].m }, b: { ...spot(line[i].t), m: line[i].m } };
          under.push({ ...seg, rgba: [0.03, 0.07, 0.13, 0.75], width: width * 1.6 + 2.4 });
          over.push({ ...seg, rgba: [...rgb(color), 1], width: width * 1.6 });
        }
      }
      groups.set(name, [...under, ...over]);
      show();
    }
    return { layer: beam.layer, set, redraw: show };
  }
  return { corners, create, LIFT, MAST };
});
