// Reads a PNG's exact pixels. Some browsers add noise to anything read back
// through a canvas, which turns heights packed into colours into false hills.
// Works on the page, in a worker and in Node.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.HopPNG = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  // Undoes the PNG row filters. data holds a filter byte, then the row's bytes.
  function unfilter(data, width, height, bpp) {
    const row = width * bpp,
      out = new Uint8Array(row * height);
    for (let y = 0; y < height; y++) {
      const kind = data[y * (row + 1)],
        from = y * (row + 1) + 1,
        to = y * row,
        up = to - row;
      for (let i = 0; i < row; i++) {
        const a = i >= bpp ? out[to + i - bpp] : 0,
          b = y ? out[up + i] : 0;
        let add = 0;
        if (kind === 1) add = a;
        else if (kind === 2) add = b;
        else if (kind === 3) add = (a + b) >> 1;
        else if (kind === 4) {
          const c = y && i >= bpp ? out[up + i - bpp] : 0,
            p = a + b - c,
            pa = Math.abs(p - a),
            pb = Math.abs(p - b),
            pc = Math.abs(p - c);
          add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        }
        out[to + i] = data[from + i] + add;
      }
    }
    return out;
  }

  // { width, height, data } with four bytes a pixel, or null for a kind of PNG
  // this doesn't read: only 8-bit RGB and RGBA, not interlaced.
  async function exact(buffer) {
    const b = new Uint8Array(buffer),
      v = new DataView(buffer);
    if (b.length < 33 || v.getUint32(0) !== 0x89504e47) return null;
    const width = v.getUint32(16),
      height = v.getUint32(20),
      bpp = { 2: 3, 6: 4 }[b[25]];
    if (b[24] !== 8 || !bpp || b[28]) return null;
    const parts = [];
    for (let at = 8; at + 8 <= b.length; at += v.getUint32(at) + 12)
      if (v.getUint32(at + 4) === 0x49444154) parts.push(b.subarray(at + 8, at + 8 + v.getUint32(at)));
    const flat = new Uint8Array(
      await new Response(new Blob(parts).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer(),
    );
    const px = unfilter(flat, width, height, bpp);
    if (bpp === 4) return { width, height, data: px };
    const data = new Uint8Array(width * height * 4);
    for (let i = 0, j = 0; j < data.length; i += 3, j += 4) {
      data[j] = px[i];
      data[j + 1] = px[i + 1];
      data[j + 2] = px[i + 2];
      data[j + 3] = 255;
    }
    return { width, height, data };
  }

  // Any image: exactly where that's possible, through a canvas where it isn't.
  async function read(blob) {
    const got = await exact(await blob.arrayBuffer()).catch(() => null);
    if (got) return got;
    const bmp = await createImageBitmap(blob),
      ctx = new OffscreenCanvas(bmp.width, bmp.height).getContext("2d", { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0);
    const { data } = ctx.getImageData(0, 0, bmp.width, bmp.height);
    return {
      width: bmp.width,
      height: bmp.height,
      data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
    };
  }
  return { exact, read };
});
