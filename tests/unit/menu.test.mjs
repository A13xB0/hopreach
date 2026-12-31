import assert from "node:assert";
import { createRequire } from "node:module";
import test from "node:test";

const M = createRequire(import.meta.url)("../../public/options/menu.js");

test("both links carry the spot, and Street View faces the way the map does", () => {
  const [maps, street] = M.links({ lat: 56.2, lon: -3.75 }, 42.4).map(([, u]) => new URL(u));
  assert.strictEqual(maps.searchParams.get("query"), "56.200000,-3.750000");
  assert.deepStrictEqual(["map_action", "viewpoint", "heading"].map((k) => street.searchParams.get(k)), ["pano", "56.200000,-3.750000", "42"]);
});
