// Hills you can read: land tinted by height, contour lines, and coverage lit by
// the slope it lies on.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(root);
  else root.HopHills = factory(root);
})(typeof self !== "undefined" ? self : this, function (root) {
  "use strict";
  const SIZE = 256,
    TOP = 12,
    KEEP = 120; // px a tile, sharpest zoom read, tiles held
  const TINT = [
    [-5, "#17201f"],
    [0, "#1b2724"],
    [80, "#22302a"],
    [200, "#303a2e"],
    [350, "#454634"],
    [550, "#5d553f"],
    [800, "#786a51"],
    [1000, "#94866d"],
    [1350, "#c4b9a5"],
  ];

  // How brightly a slope is lit: 1 is flat ground. Mostly from the north-west,
  // with weaker light from two more sides so no face goes black.
  const SUNS = [
    [315, 0.65],
    [250, 0.2],
    [30, 0.15],
  ].map(([deg, w]) => [Math.sin((deg * Math.PI) / 180), Math.cos((deg * Math.PI) / 180), w]);
  const LOW = Math.PI / 4;
  function light(east, north, steep = 2.2) {
    // the rise per metre going east and north
    const x = -east * steep,
      y = -north * steep,
      len = Math.hypot(x, y, 1);
    let sum = 0;
    for (const [sx, sy, w] of SUNS)
      sum += w * Math.max(0, (x * sx * Math.cos(LOW) + y * sy * Math.cos(LOW) + Math.sin(LOW)) / len);
    return 0.25 + (0.75 * sum) / Math.sin(LOW); // some light everywhere
  }
  const slope = (east, north) => (Math.atan(Math.hypot(east, north)) * 180) / Math.PI;

  const held = new Map();
  function heights(z, x, y) {
    const key = `${z}/${x}/${y}`;
    let job = held.get(key);
    if (job) held.delete(key);
    else {
      job = root.Terrain.tile(root.HOPREACH_CONFIG.demTileURLBase, z, x, y).then(
        (b) => new Float32Array(b.buffer, b.byteOffset, SIZE * SIZE),
        (e) => {
          if (e.status === 404) return null;
          throw e;
        },
      );
      job.catch(() => held.delete(key));
    }
    held.set(key, job);
    if (held.size > KEEP) held.delete(held.keys().next().value);
    return job;
  }

  // The same repaired heights as a map tile, for the 3D ground and its shading.
  async function picture(z, x, y) {
    const h = await heights(z, x, y),
      px = new Uint8ClampedArray(SIZE * SIZE * 4);
    for (let i = 0, j = 0; i < SIZE * SIZE; i++, j += 4) {
      const v = (h ? h[i] : 0) + 32768;
      px[j] = v >> 8;
      px[j + 1] = v & 255;
      px[j + 2] = (v % 1) * 256;
      px[j + 3] = 255;
    }
    return new ImageData(px, SIZE, SIZE);
  }

  const metresPerPx = (lat, z) => (40075017 * Math.cos((lat * Math.PI) / 180)) / 2 ** z / SIZE;
  function rise(h, px, py, m) {
    const x0 = Math.max(0, px - 1),
      x1 = Math.min(SIZE - 1, px + 1),
      y0 = Math.max(0, py - 1),
      y1 = Math.min(SIZE - 1, py + 1);
    return [
      (h[py * SIZE + x1] - h[py * SIZE + x0]) / ((x1 - x0) * m),
      (h[y0 * SIZE + px] - h[y1 * SIZE + px]) / ((y1 - y0) * m),
    ];
  }

  // Light for a whole map tile, for the coverage painter. Null when there's no
  // ground to read, which leaves the colours flat.
  async function shade(z, x, y, latAt) {
    if (z > TOP) return null;
    const h = await heights(z, x, y).catch(() => null);
    if (!h) return null;
    const steep = z < 9 ? 3.4 : 2.4,
      lit = new Float32Array(SIZE * SIZE);
    for (let py = 0; py < SIZE; py++) {
      const m = metresPerPx(latAt(y + (py + 0.5) / SIZE), z);
      for (let px = 0; px < SIZE; px++) lit[py * SIZE + px] = light(...rise(h, px, py, m), steep);
    }
    // Blended between pixels, since the coverage is drawn finer than this.
    return (u, v) => {
      const fx = Math.max(0, Math.min(SIZE - 1.001, u * SIZE - 0.5)),
        fy = Math.max(0, Math.min(SIZE - 1.001, v * SIZE - 0.5)),
        i = Math.floor(fy) * SIZE + Math.floor(fx),
        a = fx % 1,
        b = fy % 1;
      return (lit[i] * (1 - a) + lit[i + 1] * a) * (1 - b) + (lit[i + SIZE] * (1 - a) + lit[i + SIZE + 1] * a) * b;
    };
  }

  // Height and steepness at one spot.
  async function at(lat, lon) {
    const n = 2 ** TOP,
      fx = ((lon + 180) / 360) * n,
      r = (lat * Math.PI) / 180,
      fy = ((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * n,
      x = Math.floor(fx),
      y = Math.floor(fy);
    const h = await heights(TOP, x, y).catch(() => null);
    if (!h) return null;
    const px = Math.min(SIZE - 1, Math.floor((fx - x) * SIZE)),
      py = Math.min(SIZE - 1, Math.floor((fy - y) * SIZE));
    return { height: h[py * SIZE + px], slope: slope(...rise(h, px, py, metresPerPx(lat, TOP))) };
  }

  // Heights over a wide area, as fine as fits in a few dozen tiles: (lat, lon)
  // to metres, 0 where nothing loaded.
  async function over(points) {
    const X = (lon, n) => ((lon + 180) / 360) * n,
      Y = (lat, n) => ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n;
    const la = points.map((p) => p.lat),
      lo = points.map((p) => p.lon),
      s = Math.min(...la),
      t = Math.max(...la),
      w = Math.min(...lo),
      e = Math.max(...lo);
    let z = 11;
    const span = () => {
      const n = 2 ** z;
      return [X(w, n), X(e, n), Y(t, n), Y(s, n)].map(Math.floor);
    };
    let [x0, x1, y0, y1] = span();
    while (z > 5 && (x1 - x0 + 1) * (y1 - y0 + 1) > 36) {
      z--;
      [x0, x1, y0, y1] = span();
    }
    const got = new Map(),
      jobs = [],
      n = 2 ** z;
    for (let x = x0; x <= x1; x++)
      for (let y = y0; y <= y1; y++)
        jobs.push(
          heights(z, x, y)
            .catch(() => null)
            .then((h) => got.set(`${x}/${y}`, h)),
        );
    await Promise.all(jobs);
    return (lat, lon) => {
      const fx = X(lon, n),
        fy = Y(lat, n),
        x = Math.floor(fx),
        y = Math.floor(fy),
        h = got.get(`${x}/${y}`);
      return h
        ? h[Math.min(SIZE - 1, Math.floor((fy - y) * SIZE)) * SIZE + Math.min(SIZE - 1, Math.floor((fx - x) * SIZE))]
        : 0;
    };
  }

  let dem = null;
  function dress(map) {
    map.addSource("hills-fine", {
      type: "raster-dem",
      tiles: ["heights://{z}/{x}/{y}"],
      tileSize: 512,
      maxzoom: 12,
      encoding: "terrarium",
    });
    map.addLayer(
      {
        id: "tint",
        type: "color-relief",
        source: "hills-fine",
        paint: { "color-relief-color": ["interpolate", ["linear"], ["elevation"], ...TINT.flat()] },
      },
      "water",
    );
    map.setPaintProperty("wood", "fill-opacity", 0.25);
    map.setPaintProperty("town", "fill-opacity", 0.35);
    map.addLayer(
      {
        id: "relief",
        type: "hillshade",
        source: "hills-fine",
        paint: {
          "hillshade-method": "multidirectional",
          "hillshade-exaggeration": 0.5,
          "hillshade-illumination-direction": [315, 250, 30],
          "hillshade-illumination-altitude": [40, 35, 35],
          "hillshade-shadow-color": ["#02040ab0", "#02040a50", "#02040a40"],
          "hillshade-highlight-color": ["#ffffff60", "#ffffff20", "#ffffff18"],
        },
      },
      "river",
    );
    if (!root.mlcontour) return;
    if (!dem) {
      dem = new root.mlcontour.DemSource({
        url: `${new URL(root.HOPREACH_CONFIG.demTileURLBase, root.location.href)}/{z}/{x}/{y}.png`,
        encoding: "terrarium",
        maxzoom: 12,
        worker: true,
      });
      dem.setupMaplibre(root.maplibregl);
    }
    map.addSource("contours", {
      type: "vector",
      maxzoom: 14,
      tiles: [
        dem.contourProtocolUrl({
          thresholds: { 9: [200, 1000], 10: [100, 500], 11: [50, 250], 12: [20, 100], 14: [10, 50] },
          contourLayer: "contours",
          elevationKey: "ele",
          levelKey: "level",
        }),
      ],
    });
    const v = { source: "contours", "source-layer": "contours", minzoom: 9 };
    map.addLayer(
      {
        id: "contour",
        type: "line",
        ...v,
        filter: [">", ["get", "ele"], 0],
        paint: {
          "line-color": "#fff",
          "line-opacity": ["match", ["get", "level"], 1, 0.36, 0.13],
          "line-width": ["match", ["get", "level"], 1, 1.1, 0.7],
        },
      },
      "river",
    );
    map.addLayer(
      {
        id: "contour-height",
        type: "symbol",
        ...v,
        minzoom: 11,
        filter: ["all", [">", ["get", "level"], 0], [">", ["get", "ele"], 0]],
        layout: {
          "symbol-placement": "line",
          "text-field": ["concat", ["to-string", ["get", "ele"]], " m"],
          "text-font": ["Noto Sans Regular"],
          "text-size": 11,
        },
        paint: { "text-color": "#e8ecef", "text-halo-color": "rgba(10,20,30,.75)", "text-halo-width": 1.2 },
      },
      "peak",
    );
  }
  const contours = (map, on) => {
    for (const l of ["contour", "contour-height"])
      if (map.getLayer(l)) map.setLayoutProperty(l, "visibility", on ? "visible" : "none");
  };
  return { light, slope, shade, at, over, picture, dress, contours, TINT };
});
