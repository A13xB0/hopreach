import assert from "node:assert";
import { createRequire } from "node:module";
import test from "node:test";

const P = createRequire(import.meta.url)("../../public/options/placed.js");
// Four pixels in a row on the equator, each 1 degree wide and high.
const preview = (...reach) => ({ reach: Uint32Array.from(reach), imageWidth: 4, imageHeight: 1, bounds: { north: 0.5, south: -0.5, west: 0, east: 4 }, siteIds: ["a", "b"] });
const yes = () => true, no = () => false, one = 110.574 * 111.32, near = (x, y) => assert.ok(Math.abs(x - y) < 1, `${x} is not ${y}`);

test("adds up only what this repeater reaches", () => {
  near(P.tally(preview(1, 2, 3, 0), "a", no, yes).all, 2 * one);
  near(P.tally(preview(1, 2, 3, 0), "b", no, yes).all, 2 * one);
});

test("new ground leaves out what is covered already, and the sea", () => {
  near(P.tally(preview(1, 1, 1, 1), "a", (lat, lon) => lon < 1, yes).fresh, 3 * one);
  near(P.tally(preview(1, 1, 1, 1), "a", no, (lat, lon) => lon > 3).all, one);
});

test("new ground shared with another planned repeater is counted apart", () => {
  near(P.tally(preview(3, 1, 0, 0), "a", no, yes).shared, one);
});

test("the 32nd site still counts, and an unknown one gives nothing", () => {
  const p = { ...preview(0x80000000, 0, 0, 0), siteIds: Array.from({ length: 32 }, (_, i) => `s${i}`) };
  near(P.tally(p, "s31", no, yes).all, one); near(P.tally(p, "s31", no, yes).shared, 0);
  assert.strictEqual(P.tally(p, "gone", no, yes), null);
});

test("a spot is reached only inside the picture and by that repeater", () => {
  const p = preview(1, 2, 0, 0);
  assert.deepStrictEqual([P.reaches(p, "a", { lat: 0, lon: 0.5 }), P.reaches(p, "a", { lat: 0, lon: 1.5 }), P.reaches(p, "a", { lat: 9, lon: 0.5 })], [true, false, false]);
});

test("a better spot must not cost the repeater its place in the mesh", () => {
  const now = { links: 2, adds: 50 };
  assert.ok(!P.improves({ links: 0, adds: 900 }, now)); assert.ok(P.improves({ links: 1, adds: 90 }, now)); assert.ok(!P.improves({ links: 3, adds: 52 }, now));
  assert.ok(P.improves({ links: 1, adds: 5 }, { links: 0, adds: 50 }));
});

test("directions", () => {
  const o = { lat: 56, lon: -4 };
  assert.deepStrictEqual([[1, 0], [1, 1.8], [0, 1], [-1, 0], [0, -1], [1, -1.8]].map(([a, b]) => P.direction(o, { lat: 56 + a, lon: -4 + b })), ["north", "north-east", "east", "south", "west", "north-west"]);
});
