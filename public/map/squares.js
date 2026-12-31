// MeshMapper's squares on the map, grouped into bigger ones while they're tiny.
(function (root) {
  "use strict";
  const M = root.HopReachMeasured,
    EMPTY = { type: "FeatureCollection", features: [] },
    ID = "found";

  function create(H) {
    const { map } = H;
    let cells = [],
      on = false,
      step = -1;

    function draw() {
      const source = map.getSource(ID);
      if (!source || !H.data) return;
      const { grid } = H.data,
        size = M.groupSize((grid.lon / 360) * 512 * 2 ** map.getZoom(), 3),
        w = grid.lon * size,
        h = grid.lat * size;
      const features = M.group(cells, size).map((g) => {
        const x = g.col * grid.lon,
          y = g.row * grid.lat;
        // prettier-ignore
        const ring = [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]];
        return {
          type: "Feature",
          properties: { colour: M.COLOURS[g.kind], sure: g.sure },
          geometry: { type: "Polygon", coordinates: [ring] },
        };
      });
      source.setData({ type: "FeatureCollection", features });
    }
    const show = () => map.getLayer(ID) && map.setLayoutProperty(ID, "visibility", on ? "visible" : "none");

    map.on("zoomend", () => {
      const now = Math.floor(map.getZoom() * 2);
      if (now === step) return;
      step = now;
      draw();
    });
    H.dress(() => {
      map.addSource(ID, {
        type: "geojson",
        data: EMPTY,
        attribution: 'Measurements: <a href="https://meshmapper.net">MeshMapper</a>',
      });
      const paint = { "fill-color": ["get", "colour"], "fill-opacity": ["case", ["get", "sure"], 0.88, 0.44] };
      map.addLayer({ id: ID, type: "fill", source: ID, paint }, "peak");
      show();
      draw();
    });

    return {
      set(next) {
        cells = next;
        draw();
      },
      show(yes) {
        on = yes;
        show();
      },
      // The square at a place, or the nearest within `reach` squares.
      at(p, reach = 0) {
        const { grid } = H.data,
          row = Math.floor(p.lat / grid.lat),
          col = Math.floor(p.lon / grid.lon),
          off = (c) => Math.max(Math.abs(c.row - row), Math.abs(c.col - col));
        let best = null;
        for (const c of cells) if (off(c) <= reach && (!best || off(c) < off(best))) best = c;
        return best;
      },
    };
  }
  root.HopSquares = { create };
})(self);
