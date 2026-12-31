// Paints the tools' lines, areas and dots (gl-shapes.js): one map source,
// redrawn once a frame.
(function (root) {
  "use strict";
  const { Polyline, Polygon, CircleMarker } = root.HopGL,
    EMPTY = { type: "FeatureCollection", features: [] };

  class Ink {
    constructor(gl) {
      this.gl = gl;
      this.all = new Map();
      this.next = 1;
    }
    add(p) {
      p._id ??= this.next++;
      this.all.set(p._id, p);
      this.touch();
    }
    drop(p) {
      this.all.delete(p._id);
      this.touch();
    }
    touch() {
      if (!this.due)
        this.due = requestAnimationFrame(() => {
          this.due = 0;
          this.draw();
        });
    }
    // Plain two-point lines can be drawn in the air instead, by whoever sets
    // air(lines). Ones you can click or hover stay on the ground.
    flies(p) {
      return (
        !!this.air &&
        this.airborne() &&
        p instanceof Polyline &&
        !(p instanceof Polygon) &&
        p.at.length === 2 &&
        !p.options.dashArray &&
        !p._tip &&
        !p.listens("click") &&
        !p.listens("mouseover")
      );
    }
    // Plain dots become pins too, drawn by whoever sets air(lines).
    stands(p) {
      return !!this.air && this.airborne() && p instanceof CircleMarker && p.options.interactive === false;
    }
    ends() {
      return [...this.all.values()].filter((p) => this.stands(p));
    }
    draw() {
      const up = [...this.all.values()].filter((p) => this.flies(p));
      this.air?.(
        up.map((p) => ({
          a: { lat: p.at[0].lat, lon: p.at[0].lng },
          b: { lat: p.at[1].lat, lon: p.at[1].lng },
          color: p.options.color,
          width: p.options.weight,
        })),
      );
      this.gl.getSource("tools")?.setData({
        type: "FeatureCollection",
        features: [...this.all]
          .filter(([, p]) => !this.flies(p) && !this.stands(p))
          .map(([id, p]) => {
            const o = p.options;
            return {
              type: "Feature",
              geometry: p.shape(),
              properties: {
                id,
                color: o.color,
                weight: o.weight,
                opacity: o.opacity,
                fill: o.fillColor || o.color,
                fillOpacity: o.fill === false ? 0 : o.fillOpacity,
                radius: o.radius || 0,
                dash: !!o.dashArray,
                live: o.interactive !== false,
              },
            };
          }),
      });
    }
    dress() {
      const gl = this.gl,
        has = ["get", "opacity"],
        is = (t) => ["==", ["geometry-type"], t],
        line = { "line-color": ["get", "color"], "line-width": ["get", "weight"], "line-opacity": has };
      gl.addSource("tools", { type: "geojson", data: EMPTY });
      gl.addLayer(
        {
          id: "tools-area",
          type: "fill",
          source: "tools",
          filter: is("Polygon"),
          paint: { "fill-color": ["get", "fill"], "fill-opacity": ["get", "fillOpacity"] },
        },
        "repeaters",
      );
      gl.addLayer(
        {
          id: "tools-line",
          type: "line",
          source: "tools",
          filter: ["all", ["!", is("Point")], ["!", ["get", "dash"]]],
          layout: { "line-cap": "round" },
          paint: line,
        },
        "repeaters",
      );
      gl.addLayer(
        {
          id: "tools-dash",
          type: "line",
          source: "tools",
          filter: ["all", ["!", is("Point")], ["get", "dash"]],
          paint: { ...line, "line-dasharray": [2, 2] },
        },
        "repeaters",
      );
      gl.addLayer({
        id: "tools-dot",
        type: "circle",
        source: "tools",
        filter: is("Point"),
        paint: {
          "circle-radius": ["get", "radius"],
          "circle-color": ["get", "fill"],
          "circle-opacity": ["get", "fillOpacity"],
          "circle-stroke-color": ["get", "color"],
          "circle-stroke-width": ["get", "weight"],
          "circle-stroke-opacity": has,
        },
      });
      this.touch();
    }
    under(point) {
      if (!this.gl.getLayer("tools-line")) return null;
      const box = [
        [point.x - 5, point.y - 5],
        [point.x + 5, point.y + 5],
      ];
      for (const f of this.gl.queryRenderedFeatures(box, {
        layers: ["tools-dot", "tools-line", "tools-dash", "tools-area"],
      })) {
        const p = f.properties.live && this.all.get(f.properties.id);
        if (p) return p;
      }
      return null;
    }
  }
  root.HopGL.Ink = Ink;
})(self);
