import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const { losses, parse } = createRequire(import.meta.url)("../../public/clutter.js");

function made() {
  const b = new ArrayBuffer(54),
    v = new DataView(b);
  new Uint8Array(b).set(new TextEncoder().encode("HRCLUTTER1"));
  [56, 58, -4, -2].forEach((n, i) => v.setFloat64(10 + i * 8, n, true));
  v.setUint32(42, 2, true);
  v.setUint32(46, 2, true);
  new Uint8Array(b).set([0xf0, 0x0f, 0x00, 0x33], 50); // woods, town, bare, some of each
  return parse(b);
}

test("woods and towns cost what they're set to, on top of what everywhere does", () => {
  const at = losses(made(), { treeLossDb: 12, builtLossDb: 10, listenerLossDb: 5 });
  assert.equal(at(57.5, -3.5), 17);
  assert.equal(at(57.5, -2.5), 15);
  assert.equal(at(56.5, -3.5), 5);
  assert.ok(Math.abs(at(56.5, -2.5) - 9.4) < 1e-9);
  assert.equal(at(50, 0), 5, "off the map is bare ground");
});

test("with no map or settings nothing is lost", () => assert.equal(losses(null, {})(57, -3), 0));

test("something else isn't read as a map", () => assert.throws(() => parse(new ArrayBuffer(54))));
