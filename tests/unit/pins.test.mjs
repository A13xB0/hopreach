import assert from "node:assert";
import { createRequire } from "node:module";
import test from "node:test";

const P = createRequire(import.meta.url)("../../public/options/pins.js");
const pin = (id, fx, fy, tall = 30) => ({ id, fx, fy, x: fx, y: fy - tall, r: 6 }), ids = (l) => l.map((p) => p.id);

test("pointing at the head finds the pin", () => assert.deepStrictEqual(ids(P.under([pin("a", 100, 100), pin("b", 160, 100)], 101, 70)), ["a"]));
test("pointing at the stick finds it too", () => assert.deepStrictEqual(ids(P.under([pin("a", 100, 100)], 103, 92)), ["a"]));
test("a head wins over another pin's stick", () => assert.deepStrictEqual(ids(P.under([pin("near", 100, 100), pin("far", 102, 118)], 100, 70)), ["near"]) || assert.strictEqual(P.under([pin("stick", 100, 130, 60), pin("head", 104, 130)], 100, 98)[0].id, "head"));
test("empty ground finds nothing", () => assert.deepStrictEqual(P.under([pin("a", 100, 100)], 140, 100), []));
test("pins grow as you zoom in", () => { assert.ok(P.radius(6) < P.radius(9) && P.radius(9) < P.radius(13)); assert.ok(P.height(13) > P.height(7)); });
