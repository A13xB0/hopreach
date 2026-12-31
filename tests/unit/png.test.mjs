import assert from "node:assert";
import { createRequire } from "node:module";
import test from "node:test";
import { crc32, deflateSync } from "node:zlib";

const P = createRequire(import.meta.url)("../../public/png.js");
const chunk = (type, body) => { const t = Buffer.concat([Buffer.from(type), body]), n = Buffer.alloc(4), c = Buffer.alloc(4); n.writeUInt32BE(body.length); c.writeUInt32BE(crc32(t)); return Buffer.concat([n, t, c]); };

// A PNG whose rows use every filter in turn.
function make(w, h, bpp, at, interlace = 0) {
  const px = (x, y, k) => (x < 0 || y < 0 ? 0 : at(x, y, k)), rows = [];
  for (let y = 0; y < h; y++) {
    const kind = y % 5, row = Buffer.alloc(w * bpp + 1); row[0] = kind;
    for (let x = 0; x < w; x++) for (let k = 0; k < bpp; k++) {
      const a = px(x - 1, y, k), b = px(x, y - 1, k), c = px(x - 1, y - 1, k), p = a + b - c, near = [a, b, c].reduce((m, v) => (Math.abs(p - v) < Math.abs(p - m) ? v : m));
      row[1 + x * bpp + k] = at(x, y, k) - [0, a, b, (a + b) >> 1, near][kind];
    }
    rows.push(row);
  }
  const head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head.set([8, bpp === 3 ? 2 : 6, 0, 0, interlace], 8);
  const z = deflateSync(Buffer.concat(rows)), out = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", z.subarray(0, 40)), chunk("IDAT", z.subarray(40)), chunk("IEND", Buffer.alloc(0))]);
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.length);
}
const at = (x, y, k) => (x * 37 + y * 91 + k * 53 + x * y) & 255;

for (const bpp of [3, 4]) test(`every filter comes back exactly, ${bpp} bytes a pixel`, async () => {
  const got = await P.exact(make(23, 17, bpp, at));
  assert.deepStrictEqual([got.width, got.height], [23, 17]);
  for (let y = 0; y < 17; y++) for (let x = 0; x < 23; x++) for (let k = 0; k < 4; k++) assert.strictEqual(got.data[(y * 23 + x) * 4 + k], k < bpp ? at(x, y, k) : 255);
});
test("kinds it can't read are left to the browser", async () => {
  assert.strictEqual(await P.exact(make(4, 4, 3, at, 1)), null); assert.strictEqual(await P.exact(new ArrayBuffer(50)), null);
});
