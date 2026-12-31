// Client-side elevation access. Tile fetch/cache stays plain JS — the
// browser's own fetch API and canvas-based PNG decode (png.js) carry no real
// "coverage logic" drift risk, so reinventing them in Go/WebAssembly would
// only add binary size for no correctness benefit. The terrarium
// value-decode formula and the grid's bilinear lookup, however, now run
// through the shared Go/WebAssembly module (see wasm/main.go and
// wasm-bridge.js) — the same code internal/demgrid uses server-side —
// instead of a hand-ported, independently drifting JS copy.
//
// Works in both the main thread (loaded via <script>) and a Web Worker
// (loaded via importScripts): `self` is the global scope in both contexts,
// so everything hangs off that.
//
// Tiles are Mapzen/AWS "terrarium" PNGs (see internal/demgrid's comment for
// the format) fetched through nginx's same-origin /dem-tiles proxy
// (docker/default.conf) rather than the upstream host directly, so canvas
// pixel readback never risks a tainted-canvas / CORS failure.
(function () {
  const TILE_SIZE = 256;
  const MAX_CACHED_TILES = 400; // ~400 * 256*256*4 bytes ≈ 100MB worst case

  // "z/x/y" -> Uint8Array of TILE_SIZE*TILE_SIZE little-endian float32
  // elevation bytes (metres) — see decodeTerrariumBlob.
  const tileCache = new Map();

  function tileKey(z, x, y) {
    return `${z}/${x}/${y}`;
  }

  function lonToTileX(lon, z) {
    return ((lon + 180) / 360) * Math.pow(2, z);
  }

  function latToTileY(lat, z) {
    const latRad = (lat * Math.PI) / 180;
    return ((1 - Math.asinh(Math.tan(latRad)) / Math.PI) / 2) * Math.pow(2, z);
  }

  // Decodes a terrarium tile into little-endian float32 elevation bytes
  // (metres), TILE_SIZE*TILE_SIZE long. HopPNG reads the exact colours; the
  // height formula is the shared Go one, as in internal/demgrid.
  async function decodeTerrariumBlob(blob) {
    const { data: rgba } = await self.HopPNG.read(blob);
    await self.__hopreachWasmReadyPromise;
    return self.__hopreachWasm.decodeTerrarium(rgba);
  }

  async function fetchTile(tileURLBase, z, x, y) {
    const key = tileKey(z, x, y);
    if (tileCache.has(key)) return tileCache.get(key);

    const url = `${tileURLBase}/${z}/${x}/${y}.png`;
    const resp = await fetch(url);
    if (!resp.ok) throw Object.assign(new Error(`tile fetch failed: ${url}: HTTP ${resp.status}`), { status: resp.status });
    const blob = await resp.blob();
    const elevBytes = await repaired(await decodeTerrariumBlob(blob), tileURLBase, z, x, y);

    if (tileCache.size >= MAX_CACHED_TILES) {
      const oldest = tileCache.keys().next().value;
      tileCache.delete(oldest);
    }
    tileCache.set(key, elevBytes);
    return elevBytes;
  }

  // The shared repair starts at zoom 11. One level out, a tile with a needle in
  // it is built again from the four repaired tiles beneath.
  const COARSE = 10, NEEDLE_M = 170, NEEDLE_PX = 3;
  function spiky(elevBytes) {
    const h = new Float32Array(elevBytes.buffer, elevBytes.byteOffset, TILE_SIZE * TILE_SIZE), n = NEEDLE_PX, down = n * TILE_SIZE;
    for (let y = n; y < TILE_SIZE - n; y++) for (let x = n; x < TILE_SIZE - n; x++) { const i = y * TILE_SIZE + x; if (h[i] - Math.max(h[i - n], h[i + n], h[i - down], h[i + down]) > NEEDLE_M) return true; }
    return false;
  }
  async function fromFiner(elevBytes, tileURLBase, x, y) {
    const out = new Float32Array(elevBytes.slice().buffer), half = TILE_SIZE / 2;
    await Promise.all([0, 1, 2, 3].map(async (k) => {
      const kx = k & 1, ky = k >> 1, b = await fetchTile(tileURLBase, COARSE + 1, x * 2 + kx, y * 2 + ky).catch(() => null); if (!b) return;
      const f = new Float32Array(b.buffer, b.byteOffset, TILE_SIZE * TILE_SIZE);
      for (let py = 0; py < half; py++) for (let px = 0; px < half; px++) { const i = py * 2 * TILE_SIZE + px * 2; out[(ky * half + py) * TILE_SIZE + kx * half + px] = (f[i] + f[i + 1] + f[i + TILE_SIZE] + f[i + TILE_SIZE + 1]) / 4; }
    }));
    return new Uint8Array(out.buffer);
  }

  // Checks a tile's steep steps against the detailed tiles covering them, so
  // false hills are gone here too. Same rule as internal/demgrid's repair.go.
  async function repaired(elevBytes, tileURLBase, z, x, y) {
    const wasm = self.__hopreachWasm;
    const checks = wasm.suspectParts(elevBytes, z).map(async (p) => {
      try {
        return { p, fine: await fetchTile(tileURLBase, p.zoom, x * p.of + p.x, y * p.of + p.y) };
      } catch (err) {
        console.warn(err.message || err);
        return null;
      }
    });
    let out = elevBytes;
    if (z === COARSE && spiky(elevBytes)) return fromFiner(elevBytes, tileURLBase, x, y);
    for (const c of await Promise.all(checks)) {
      if (c) out = wasm.repairTile(out, z, c.p.x, c.p.y, c.fine);
    }
    return out;
  }

  // Releases a grid's Go-side handle once the JS wrapper object returned by
  // buildLocalGrid is garbage-collected. Every call site already just lets
  // its grid reference fall out of scope when done with it (there was never
  // an explicit release/close in the pre-WASM JS-only LocalGrid either), so
  // automatic cleanup here needs no changes anywhere else.
  const gridRegistry = new FinalizationRegistry((handle) => {
    self.__hopreachWasm.releaseGrid(handle);
  });

  // buildLocalGrid fetches (and caches) every tile touching bounds
  // {south,north,west,east} at the given zoom, stitches their decoded
  // elevation bytes into one mosaic, and hands that to the WASM module to
  // build a Grid — returning a thin wrapper with a synchronous
  // .at(lat,lon), so the actual math loop (propagation search) stays
  // synchronous (no async re-entry mid-computation), same as before.
  async function buildLocalGrid(tileURLBase, zoom, bounds) {
    const minTileX = Math.floor(lonToTileX(bounds.west, zoom));
    const maxTileX = Math.floor(lonToTileX(bounds.east, zoom));
    const minTileY = Math.floor(latToTileY(bounds.north, zoom));
    const maxTileY = Math.floor(latToTileY(bounds.south, zoom));

    const tilesWide = maxTileX - minTileX + 1;
    const tilesHigh = maxTileY - minTileY + 1;
    const width = tilesWide * TILE_SIZE;
    const height = tilesHigh * TILE_SIZE;
    // Zero-initialized, same as a fresh Float32Array: IEEE754 zero is the
    // all-zero-bits pattern, so an untouched (missing-tile) region reads as
    // 0m elevation, matching demgrid.Load's graceful degradation for tiles
    // that fail to fetch (e.g. open ocean).
    const mosaic = new Uint8Array(width * height * 4);
    // A 404 is a tile that doesn't exist (open ocean); anything else is one
    // that should have loaded and didn't, which callers can report.
    let failedTiles = 0;

    const jobs = [];
    for (let ty = minTileY; ty <= maxTileY; ty++) {
      for (let tx = minTileX; tx <= maxTileX; tx++) {
        const ox = (tx - minTileX) * TILE_SIZE;
        const oy = (ty - minTileY) * TILE_SIZE;
        jobs.push(
          fetchTile(tileURLBase, zoom, tx, ty)
            .then((tileBytes) => {
              for (let row = 0; row < TILE_SIZE; row++) {
                const srcOff = row * TILE_SIZE * 4;
                const dstOff = ((oy + row) * width + ox) * 4;
                mosaic.set(tileBytes.subarray(srcOff, srcOff + TILE_SIZE * 4), dstOff);
              }
            })
            .catch((err) => {
              // Missing tile (e.g. open ocean) — leave as zero elevation,
              // same graceful-degradation approach as demgrid.Load.
              console.warn(err.message || err);
              if (!(err && err.status === 404)) failedTiles++;
            })
        );
      }
    }
    await Promise.all(jobs);

    await self.__hopreachWasmReadyPromise;
    const handle = self.__hopreachWasm.createGrid(zoom, minTileX, minTileY, tilesWide, tilesHigh, mosaic);
    const grid = {
      __handle: handle,
      failedTiles,
      at(lat, lon) {
        return self.__hopreachWasm.gridAt(handle, lat, lon);
      },
    };
    gridRegistry.register(grid, handle);
    return grid;
  }

  self.Terrain = { buildLocalGrid, tile: fetchTile, lonToTileX, latToTileY, TILE_SIZE };
})();
