// Coverage as numbers: reads the server's rasters back into "dB to spare" at any
// spot, and paints them as map tiles in our own colours.
(function (root) {
  "use strict";
  const NONE = 255;
  const MAX_HELD = 14; // 4 MB each

  // A field answers at(lat, lon): dB to spare, or null for no coverage.
  // load(bounds) must have finished first for the spots asked about.
  function serverField(tiles, greenDb, stamp) {
    const held = new Map();
    const parts = tiles.map((t) => ({ url: `/data/${t.image}?t=${stamp}`, s: t.bounds.South, n: t.bounds.North, w: t.bounds.West, e: t.bounds.East }));

    async function read(p) {
      const bmp = await createImageBitmap(await (await fetch(p.url)).blob());
      const c = new OffscreenCanvas(bmp.width, bmp.height), x = c.getContext("2d", { willReadFrequently: true });
      x.drawImage(bmp, 0, 0);
      const px = x.getImageData(0, 0, bmp.width, bmp.height).data, v = new Uint8Array(bmp.width * bmp.height);
      // The raster runs orange (0 dB) to green; red falls from 249 to 34.
      for (let i = 0; i < v.length; i++) v[i] = px[i * 4 + 3] ? Math.max(0, Math.min(250, Math.round(((249 - px[i * 4]) / 215) * 250))) : NONE;
      return { ...p, v, width: bmp.width, height: bmp.height };
    }
    function part(p) {
      let job = held.get(p.url);
      if (job) held.delete(p.url); else { job = read(p); job.catch(() => held.delete(p.url)); }
      held.set(p.url, job); // newest last
      if (held.size > MAX_HELD) held.delete(held.keys().next().value);
      return job;
    }
    return {
      async load(b) {
        const need = parts.filter((p) => p.s < b.n && p.n > b.s && p.w < b.e && p.e > b.w);
        const got = await Promise.all(need.map(part));
        return (lat, lon) => {
          for (const p of got) {
            if (lat < p.s || lat >= p.n || lon < p.w || lon >= p.e) continue;
            const v = p.v[Math.floor(((p.n - lat) / (p.n - p.s)) * p.height) * p.width + Math.floor(((lon - p.w) / (p.e - p.w)) * p.width)];
            return v === NONE ? null : (v / 250) * greenDb;
          }
          return null;
        };
      },
    };
  }

  // The same, for one repeater worked out in the browser.
  function workerField({ bounds: b, imageWidth: w, imageHeight: h, margins }) {
    const v = new Float32Array(margins);
    const at = (lat, lon) => {
      if (lat <= b.south || lat >= b.north || lon <= b.west || lon >= b.east) return null;
      const m = v[Math.floor(((b.north - lat) / (b.north - b.south)) * h) * w + Math.floor(((lon - b.west) / (b.east - b.west)) * w)];
      return Number.isNaN(m) ? null : m;
    };
    return { load: async () => at, at, bounds: b, width: w, height: h, values: v };
  }

  // Registers name://z/x/y. source() gives the field to draw, colours() the ramp.
  // light(z, x, y, latAt), if given, says how brightly each pixel's slope is lit.
  function serve(name, source, colours, light) {
    maplibregl.addProtocol(name, async ({ url }) => {
      const [z, x, y] = url.split("://")[1].split("?")[0].split("/").map(Number), size = 256, n = 2 ** z;
      const latAt = (ty) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / n))) * 180) / Math.PI;
      const west = (x / n) * 360 - 180, span = 360 / n, field = source();
      const canvas = new OffscreenCanvas(size, size);
      if (field) {
        const at = await field.load({ s: latAt(y + 1), n: latAt(y), w: west, e: west + span });
        const lit = light && (await light(z, x, y, latAt));
        const ctx = canvas.getContext("2d"), img = ctx.createImageData(size, size), { weak, strong, full } = colours();
        for (let py = 0; py < size; py++) {
          const lat = latAt(y + (py + 0.5) / size);
          for (let px = 0; px < size; px++) {
            const m = at(lat, west + ((px + 0.5) / size) * span);
            if (m === null) continue;
            const t = Math.min(1, m / full), i = (py * size + px) * 4;
            const l = lit ? lit(px, py) : 1;
            for (let k = 0; k < 4; k++) img.data[i + k] = (weak[k] + (strong[k] - weak[k]) * t) * (k < 3 ? l : 1);
          }
        }
        ctx.putImageData(img, 0, 0);
      } else canvas.getContext("2d");
      return { data: await (await canvas.convertToBlob()).arrayBuffer() };
    });
  }

  root.HopField = { serverField, workerField, serve };
})(self);
