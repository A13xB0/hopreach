// Has the map's coverage and height tiles made by background workers, so making
// them never holds up the map as it moves.
(function (root) {
  "use strict";
  const WORKERS = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 2) - 1));

  // dem is where heights come from; colours is the coverage ramp.
  function create({ dem, colours }) {
    const waiting = new Map();
    let last = 0;
    const workers = Array.from({ length: WORKERS }, () => {
      const w = new Worker("tile-worker.js");
      w.postMessage({ kind: "start", dem, colours });
      w.onmessage = ({ data }) => {
        const job = waiting.get(data.id);
        waiting.delete(data.id);
        if (data.error) job?.reject(Object.assign(new Error(data.error), { status: data.status }));
        else if (job) job.resolve({ data: data.bitmap });
        else data.bitmap.close();
      };
      w.onerror = (e) => console.error("Map tiles:", e.message);
      return w;
    });
    for (const kind of ["reach", "heights"])
      root.maplibregl.addProtocol(kind, ({ url }, stop) => {
        const [z, x, y] = url.split("://")[1].split("?")[0].split("/").map(Number),
          w = workers[(x + y) % WORKERS], // a tile's coverage and heights share a worker, and what it holds
          id = ++last;
        return new Promise((resolve, reject) => {
          waiting.set(id, { resolve, reject });
          stop.signal.addEventListener("abort", () => {
            if (!waiting.delete(id)) return;
            w.postMessage({ kind: "stop", id });
            reject(new DOMException("No longer needed", "AbortError"));
          });
          w.postMessage({ kind, id, z, x, y });
        });
      });
    return {
      // The coverage to draw, as listed in meta.json; several are added together.
      use: (coverage) => workers.forEach((w) => w.postMessage({ kind: "use", coverage })),
    };
  }
  root.HopTiles = { create };
})(self);
