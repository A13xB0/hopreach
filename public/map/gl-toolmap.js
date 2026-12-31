// The map the planner and simulator are given, and the `L` they call
// (see gl-shapes.js).
(function (root) {
  "use strict";
  const { LL, bounds, corners, Evented, Layer, LayerGroup, Polyline, Polygon, CircleMarker, Ink } = root.HopGL,
    { Marker, ImageOverlay, Tooltip } = root.HopGL;

  class Control {
    constructor(o) {
      this.options = { ...o };
    }
    addTo(map) {
      this.el = this.onAdd(map);
      map.shelf.append(this.el);
      return this;
    }
    remove() {
      this.el?.remove();
      return this;
    }
    getContainer() {
      return this.el;
    }
  }

  // --- the map itself ---------------------------------------------------------
  // A box's gap to its place, moved along by how far the head is off the ground.
  const around = (n, [x, y]) => {
    const s = n * 0.7;
    return Object.fromEntries(
      Object.entries({
        center: [0, 0],
        top: [0, n],
        bottom: [0, -n],
        left: [n, 0],
        right: [-n, 0],
        "top-left": [s, s],
        "top-right": [-s, s],
        "bottom-left": [s, -s],
        "bottom-right": [-s, -s],
      }).map(([k, [a, b]]) => [k, [a + x, b + y]]),
    );
  };

  class ToolMap extends Evented {
    constructor(gl, shelf) {
      super();
      Object.assign(this, {
        gl,
        shelf,
        ink: new Ink(gl),
        pictures: new Set(),
        panes: {},
        top: new Set(),
        held: new Set(),
      });
    }
    // rise(place), set from outside, says how far above its place a thing stands.
    hold(box, gap, at) {
      const h = { box, gap, at, was: "" };
      this.held.add(h);
      if (gap !== null) box.on("close", () => this.held.delete(h));
      this.settle(h);
      return h;
    }
    settle(h) {
      const p = h.at(),
        up = (p && this.rise?.(p)) || [0, 0],
        key = up.map((v) => v.toFixed(1)).join();
      if (key === h.was) return;
      h.was = key;
      h.box.setOffset(h.gap === null ? up : around(h.gap, up));
    }
    settleAll() {
      for (const h of [...this.held]) this.settle(h);
    }
    standing() {
      return [...this.held].filter((h) => h.gap === null).map((h) => h.at());
    }
    dress() {
      this.ink.dress();
      for (const p of this.pictures) p.draw();
    }
    // A click that lands on a line or dot goes to it first, then to the map.
    click(e) {
      const at = { latlng: LL(e.lngLat), originalEvent: e.originalEvent };
      this.ink.under(e.point)?.fire("click", at);
      this.fire("click", at);
    }
    move(e) {
      const p = this.ink.under(e.point),
        hit = p && (p._tip || p.listens("click") || p.listens("mouseover")) ? p : null;
      if (hit !== this.hot) {
        this.hot?.closeTooltip();
        this.hot?.fire("mouseout");
        this.hot = hit;
        hit?.fire("mouseover", { latlng: LL(e.lngLat) });
      }
      if (hit) hit.openTooltip(e.lngLat);
      return !!hit;
    }
    addLayer(l) {
      this.top.add(l);
      l._enter(this);
      return this;
    }
    removeLayer(l) {
      this.top.delete(l);
      l._leave();
      return this;
    }
    hasLayer(l) {
      return !!l && l._map === this;
    }
    addControl(c) {
      c.addTo(this);
      return this;
    }
    removeControl(c) {
      c.remove();
      return this;
    }
    getContainer() {
      return this.gl.getContainer();
    }
    createPane(n) {
      return (this.panes[n] ??= document.createElement("div"));
    }
    getPane(n) {
      return this.createPane(n);
    }
    closePopup() {
      this._popup?.closePopup();
      return this;
    }
    invalidateSize() {
      this.gl.resize();
      return this;
    }
    getSize() {
      const c = this.getContainer();
      return { x: c.clientWidth, y: c.clientHeight };
    }
    getZoom() {
      return this.gl.getZoom() + 1;
    }
    project(p) {
      return this.gl.project(LL(p));
    }
    latLngToContainerPoint(p) {
      return this.gl.project(LL(p));
    }
    panTo(p) {
      this.gl.panTo(LL(p));
      return this;
    }
    panBy(d, o) {
      this.gl.panBy(d, { animate: o?.animate });
      return this;
    }
    fitBounds(b, o = {}) {
      const c = Array.isArray(b) && b.length !== 2 ? bounds(b.map((p) => LL(p))) : bounds(corners(b)),
        pad = o.padding || [30, 30],
        [left, top] = o.paddingTopLeft || pad,
        [right, bottom] = o.paddingBottomRight || pad;
      this.gl.fitBounds(
        [
          [c.w, c.s],
          [c.e, c.n],
        ],
        {
          padding: { left, right, top, bottom },
          maxZoom: (o.maxZoom ?? 15) - 1,
          pitch: this.gl.getPitch(),
          bearing: this.gl.getBearing(),
        },
      );
      return this;
    }
  }

  const quiet = () => {};
  root.L = {
    Evented,
    Layer,
    LayerGroup,
    Polyline,
    Polygon,
    CircleMarker,
    Marker,
    ToolMap,
    latLng: LL,
    latLngBounds: (b) => bounds(corners(b)),
    layerGroup: (l) => new LayerGroup(l),
    featureGroup: (l) => new LayerGroup(l),
    polyline: (a, o) => new Polyline(a, o),
    polygon: (a, o) => new Polygon(a, o),
    circleMarker: (a, o) => new CircleMarker(a, o),
    marker: (a, o) => new Marker(a, o),
    divIcon: (o) => o,
    imageOverlay: (u, b, o) => new ImageOverlay(u, b, o),
    tooltip: (o) => new Tooltip(o),
    control: (o) => new Control(o),
    DomUtil: {
      create: (tag, cls, parent) => {
        const e = document.createElement(tag);
        e.className = cls || "";
        parent?.append(e);
        return e;
      },
    },
    DomEvent: {
      disableClickPropagation: quiet,
      disableScrollPropagation: quiet,
      stop: (e) => e.originalEvent?.stopPropagation(),
    },
  };
})(self);
