import assert from "node:assert";
import { createRequire } from "node:module";
import test from "node:test";

const H = createRequire(import.meta.url)("../../public/options/hills.js");

test("flat ground keeps its colour", () => assert.ok(Math.abs(H.light(0, 0) - 1) < 1e-9));

test("slopes facing north-west are brighter than those facing south-east", () => {
  assert.ok(H.light(0.3, -0.3) > 1); // rises to the south-east, so faces north-west
  assert.ok(H.light(-0.3, 0.3) < 0.8);
});

test("steeper means darker on the far side, but never black", () => {
  assert.ok(H.light(-0.6, 0.6) < H.light(-0.2, 0.2));
  assert.ok(H.light(-0.6, 0.6) > 0);
});

test("a rise of one in one is 45 degrees", () => assert.strictEqual(Math.round(H.slope(1, 0)), 45));
