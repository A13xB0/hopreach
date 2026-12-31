import assert from "node:assert";
import { createRequire } from "node:module";
import test from "node:test";

const A = createRequire(import.meta.url)("../../public/options/air.js");

test("over flat ground the line is straight", () => assert.deepStrictEqual(A.corners(new Array(49).fill(100), 5).map((c) => Math.round(c.m)), [112, 112]));

test("a ridge lifts the line over its top, and only there", () => {
  const h = new Array(49).fill(50); h[24] = 600;
  const c = A.corners(h, 10);
  assert.strictEqual(c.length, 3); assert.strictEqual(c[1].t, 0.5); assert.ok(c[1].m > 600);
});

test("the ends stand on their masts", () => {
  const h = Array.from({ length: 49 }, (_, i) => i * 10), c = A.corners(h, 8);
  assert.deepStrictEqual([c[0].m, c.at(-1).m], [A.MAST, 480 + A.MAST]);
});
