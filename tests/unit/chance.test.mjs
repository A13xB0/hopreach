import assert from "node:assert";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const C = require("../../public/map/chance.js");
const cell = (row, col, ok, predicted = 12, count = 3) => ({ row, col, ok, predicted, count });
const worked = (c) => c.ok;

test("rates are how often each strength came true", () => {
  assert.deepStrictEqual(C.rates([cell(0, 0, true), cell(0, 1, false), cell(0, 2, false, -1), cell(0, 3, true, 2)], worked), [0, 1, 0.5, 0.5]);
});

test("a strength nobody has tested is even odds, and unknown squares don't count", () => {
  assert.deepStrictEqual(C.rates([cell(0, 0, true, -2)], worked), [0.5, 0.5, 0.5, 0.5]);
});
