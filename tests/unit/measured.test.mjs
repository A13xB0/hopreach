import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const M = createRequire(import.meta.url)("../../public/measured.js");
const cell = (o) => ({ row: 0, col: 0, mask: 32, count: 1, snr: null, seen: 0, predicted: -2, ...o });

test("a square takes its best result", () => {
  assert.equal(M.resultOf(cell({ mask: 33 })), "worked");
  assert.equal(M.resultOf(cell({ mask: 40 })), "worked"); // discovery replies are two-way
  assert.equal(M.resultOf(cell({ mask: 36 })), "partly");
  assert.equal(M.resultOf(cell({ mask: 16 })), "partly");
  assert.equal(M.resultOf(cell({ mask: 32 })), "failed");
});

test("only repeated failures count against the estimate", () => {
  assert.equal(M.comparisonOf(cell({ predicted: 15, count: 1 })), "agrees");
  assert.equal(M.comparisonOf(cell({ predicted: 15, count: 3 })), "worse");
  assert.equal(M.comparisonOf(cell({ predicted: 4, count: 9 })), "agrees");
  assert.equal(M.comparisonOf(cell({ predicted: -1, mask: 1 })), "better");
  assert.equal(M.comparisonOf(cell({ predicted: -2, mask: 1 })), "agrees"); // no estimate to disagree with
});

test("groups take the commonest result, west and south of zero too", () => {
  const cells = [cell({ row: 4, col: -1 }), cell({ row: 5, col: -2 }), cell({ row: 4, col: -2, mask: 1 }), cell({ row: 4, col: 0, mask: 1 })];
  assert.deepEqual(M.group(cells, 2, "results"), [
    { row: 4, col: -2, sure: true, kind: "failed" },
    { row: 4, col: 0, sure: false, kind: "worked" },
  ]);
  assert.equal(M.group(cells, 1, "results").length, 4);
});

test("group size doubles until squares are wide enough", () => {
  assert.equal(M.groupSize(5, 4), 1);
  assert.equal(M.groupSize(0.7, 4), 8);
});

test("decode names the fields in the order Go writes them", () => {
  const { cells } = M.decode({ cells: [[21291, -471, 33, 2, 8.5, 1794231869, 12]] });
  assert.deepEqual(cells[0], { row: 21291, col: -471, mask: 33, count: 2, snr: 8.5, seen: 1794231869, predicted: 12 });
});
