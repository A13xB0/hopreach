import assert from "node:assert";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const C = require("../../public/options/chance.js");
const R = require("../../public/next/reach.js");
const cell = (row, col, ok, predicted = 12, count = 3) => ({ row, col, ok, predicted, count });
const worked = (c) => c.ok;

test("the map's guess stands alone where nobody has tested", () => {
  assert.strictEqual(C.chance(0.5, { tries: 0, worked: 0 }), 0.5);
});

test("rates are how often each strength came true", () => {
  assert.deepStrictEqual(C.rates([cell(0, 0, true), cell(0, 1, false), cell(0, 2, false, -1), cell(0, 3, true, 2)], worked), [0, 1, 0.5, 0.5]);
});

test("a strength nobody has tested is even odds, and unknown squares don't count", () => {
  assert.deepStrictEqual(C.rates([cell(0, 0, true, -2)], worked), [0.5, 0.5, 0.5, 0.5]);
});

test("nearby results move the chance, and closer ones move it more", () => {
  const near = C.evidence([cell(10, 10, true)], worked), at = (r, c) => C.chance(0.3, near(r, c));
  assert.ok(at(10, 10) > at(10, 13) && at(10, 13) > 0.3);
  assert.strictEqual(at(10, 30), 0.3);
});

test("failures pull it down, and one try counts for less than three", () => {
  const few = C.evidence([cell(5, 5, false, 12, 1)], worked)(5, 5), many = C.evidence([cell(5, 5, false)], worked)(5, 5);
  assert.ok(C.chance(0.5, many) < C.chance(0.5, few) && C.chance(0.5, few) < 0.5);
});

test("no squares at all is not an error", () => {
  assert.deepStrictEqual(C.evidence([], worked)(1, 1), { tries: 0, worked: 0 });
});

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
