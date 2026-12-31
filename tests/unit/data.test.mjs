import assert from "node:assert";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const D = require("../../public/map/data.js");
const feature = (p) => ({ geometry: { coordinates: [-3, 56] }, properties: { public_key: "AB", ...p } });

test("a repeater keeps the place it gives and the one worked out", () => {
  const r = D.repeater(feature({ calibrated_lat: 56.1, calibrated_lon: -3.1 }));
  assert.deepStrictEqual([r.key, r.told, r.worked], ["ab", { lat: 56, lon: -3 }, { lat: 56.1, lon: -3.1 }]);
  assert.strictEqual(D.repeater(feature({})).worked, null);
});

test("its scopes are the one it reports and those heard, once each", () => {
  assert.deepStrictEqual(D.scopesOf({ default_scope: "#a", observed_scopes: ["#a", "#b"] }), ["#a", "#b"]);
  assert.deepStrictEqual(D.scopesOf({ inferred_scopes: ["#c"] }), ["#c"]);
});

const FILE = { grid: { lat: 0.01, lon: 0.02 }, cells: [[5600, -150, 1, 4, 3, 1e9, 12], [5601, -150, 0, 4, null, 1e9, -1]] };

test("measured squares get a place, a result and who heard them", () => {
  const m = D.measured(FILE, { repeaters: [["ab", "Hill"]], squares: { "5600_-150": [0] } });
  assert.ok(Math.abs(m.cells[0].lat - 56.005) < 1e-9 && Math.abs(m.cells[0].lon + 2.99) < 1e-9);
  assert.deepStrictEqual(m.cells.map((c) => c.result), ["worked", "failed"]);
  assert.deepStrictEqual(m.cells.map((c) => c.by), [["Hill"], []]);
});

test("not knowing who heard them is fine", () => {
  assert.deepStrictEqual(D.measured(FILE, null).cells[0].by, []);
});
