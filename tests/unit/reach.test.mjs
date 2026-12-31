import assert from "node:assert";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const R = require("../../public/map/reach.js");

test("a signal's path never goes under the ground", () => {
  const s = R.profile([10, 20, 300, 40, 150, 20, 10], 20, 5, 5);
  for (const p of s.points.slice(1, -1)) assert.ok(p.path >= p.seen, `${p.path} under ${p.seen}`);
  assert.strictEqual(s.points[0].path, s.from);
});

test("a clear path is the straight line", () => {
  const s = R.profile([100, 0, 0, 0, 100], 4, 20, 20);
  assert.ok(s.clear);
  for (const p of s.points) assert.ok(Math.abs(p.path - p.line) < 1e-6);
});
