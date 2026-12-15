// Unit tests for public/buildings-layer.js — run with `npm run test:unit`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const B = require("../../public/buildings-layer.js");

test("tilesInView returns only indexed tiles that overlap the view", () => {
  // Edinburgh's Old Town at z15 is tile 16093/10212.
  const index = { zoom: 15, tiles: ["16093/10212", "16094/10212", "1/1"] };
  const view = { south: 55.947, north: 55.951, west: -3.195, east: -3.188 };
  assert.deepEqual(B.tilesInView(view, index), ["16093/10212"]);
});

test("parseTile reads height, material and the ring", () => {
  const [b] = B.parseTile({ b: [[12.5, 2, 55.9, -3.2, 55.9, -3.19, 55.91, -3.19]] });
  assert.equal(b.heightM, 12.5);
  assert.equal(b.material, 2);
  assert.deepEqual(b.ring, [[55.9, -3.2], [55.9, -3.19], [55.91, -3.19]]);
});

test("tall buildings are marked as priced anywhere on a path", () => {
  assert.match(B.describe({ heightM: 25, material: 2 }), /25 m, concrete \(tall/);
  assert.equal(B.describe({ heightM: 6, material: 1 }), "6 m, brick");
  assert.notEqual(B.style(25).fillColor, B.style(6).fillColor);
});
