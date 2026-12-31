// The part of Leaflet the planner and simulator use, drawn on the 3D map, so
// both run here unchanged. This file has the lines, areas and dots; gl-marks.js
// has the markers and pictures, and gl-toolmap.js the map and `L` itself.
(function (root) {
  "use strict";
  const LL = (p, q) =>
    q !== undefined
      ? { lat: +p, lng: +q }
      : Array.isArray(p)
        ? { lat: +p[0], lng: +p[1] }
        : { lat: +p.lat, lng: +(p.lng ?? p.lon) };

  class Evented {
    on(types, f) {
      this._on ??= {};
      for (const t of types.split(" ")) (this._on[t] ??= []).push(f);
      return this;
    }
    off(t, f) {
      if (this._on?.[t]) this._on[t] = f ? this._on[t].filter((x) => x !== f) : [];
      return this;
    }
    once(t, f) {
      const g = (e) => {
        this.off(t, g);
        f.call(this, e);
      };
      return this.on(t, g);
    }
    fire(type, data) {
      for (const f of [...(this._on?.[type] || [])]) f.call(this, { type, target: this, ...data });
      return this;
    }
    listens(t) {
      return !!this._on?.[t]?.length;
    }
  }

  class Layer extends Evented {
    constructor(options) {
      super();
      this.options = { ...options };
    }
    addTo(target) {
      target.addLayer(this);
      return this;
    }
    remove() {
      this._map?.removeLayer(this);
      return this;
    }
    _enter(map) {
      if (this._map === map) return;
      this._map = map;
      this.show?.();
      this.fire("add");
    }
    _leave() {
      if (!this._map) return;
      this.closePopup();
      this.closeTooltip();
      this.hide?.();
      this._map = null;
      this.fire("remove");
    }
    getElement() {
      return null;
    }
    bindTooltip(html, o) {
      this._tip = { html, o };
      this.tipReady?.();
      return this;
    }
    setTooltipContent(html) {
      return this.bindTooltip(html, this._tip?.o);
    }
    getTooltip() {
      return this._tip;
    }
    openTooltip(at) {
      if (!this._tip || !this._map) return this;
      this._tipBox ??= new maplibregl.Popup({
        closeButton: false,
        closeOnClick: false,
        className: "tool-tip",
        offset: 12,
        maxWidth: "280px",
      });
      this._tipBox
        .setLngLat(at || this.getLatLng())
        .setHTML(String(this._tip.html))
        .addTo(this._map.gl);
      this._map.hold(this._tipBox, 12, () => (at ? null : this.getLatLng()));
      return this;
    }
    closeTooltip() {
      this._tipBox?.remove();
      return this;
    }
    bindPopup(html) {
      this._pop = html;
      if (!this._popClick) {
        this._popClick = true;
        this.on("click", () => this.openPopup());
      }
      return this;
    }
    setPopupContent(html) {
      this._pop = html;
      this._popBox?.setHTML(html);
      return this;
    }
    isPopupOpen() {
      return !!this._popBox?.isOpen();
    }
    openPopup() {
      const map = this._map;
      if (!map) return this;
      map.closePopup();
      this._popBox = new maplibregl.Popup({
        className: "tool-popup",
        focusAfterOpen: false,
        offset: 12,
        maxWidth: "320px",
      })
        .setLngLat(this.getLatLng())
        .setHTML(typeof this._pop === "function" ? this._pop(this) : this._pop)
        .addTo(map.gl);
      map._popup = this;
      map.hold(this._popBox, 12, () => this.getLatLng());
      const event = { popup: { _source: this } };
      this._popBox.on("close", () => {
        if (map._popup === this) map._popup = null;
        map.fire("popupclose", event);
      });
      map.fire("popupopen", event);
      return this;
    }
    closePopup() {
      this._popBox?.remove();
      return this;
    }
  }

  class LayerGroup extends Layer {
    constructor(layers) {
      super();
      this._all = new Set(layers);
    }
    addLayer(l) {
      this._all.add(l);
      if (this._map) l._enter(this._map);
      return this;
    }
    removeLayer(l) {
      if (this._all.delete(l)) l._leave();
      return this;
    }
    clearLayers() {
      for (const l of this._all) l._leave();
      this._all.clear();
      return this;
    }
    eachLayer(f) {
      for (const l of [...this._all]) f(l);
      return this;
    }
    getLayers() {
      return [...this._all];
    }
    hasLayer(l) {
      return this._all.has(l);
    }
    show() {
      for (const l of this._all) l._enter(this._map);
    }
    hide() {
      for (const l of this._all) l._leave();
    }
    getBounds() {
      return bounds([...this._all].flatMap((l) => (l.getBounds ? corners(l.getBounds()) : [l.getLatLng()])));
    }
  }

  // --- lines, areas and dots, painted by gl-ink.js ---------------------------
  class Path extends Layer {
    constructor(at, options) {
      super({ color: "#3388ff", weight: 3, opacity: 1, fillOpacity: 0.2, interactive: true, ...options });
      this.at = at;
    }
    show() {
      this._map.ink.add(this);
    }
    hide() {
      this._map.ink.drop(this);
    }
    changed() {
      this._map?.ink.touch();
      return this;
    }
    setStyle(o) {
      Object.assign(this.options, o);
      return this.changed();
    }
    bringToFront() {
      if (this._map) {
        this._map.ink.drop(this);
        this._map.ink.add(this);
      }
      return this;
    }
    bringToBack() {
      return this;
    }
  }
  class Polyline extends Path {
    constructor(at, o) {
      super(
        at.map((p) => LL(p)),
        o,
      );
    }
    getLatLngs() {
      return this.at;
    }
    setLatLngs(at) {
      this.at = at.map((p) => LL(p));
      return this.changed();
    }
    addLatLng(p) {
      this.at.push(LL(p));
      return this.changed();
    }
    getLatLng() {
      return this.at[Math.floor(this.at.length / 2)];
    }
    getBounds() {
      return bounds(this.at);
    }
    shape() {
      return { type: "LineString", coordinates: this.at.map((p) => [p.lng, p.lat]) };
    }
  }
  class Polygon extends Polyline {
    shape() {
      const c = this.at.map((p) => [p.lng, p.lat]);
      return { type: "Polygon", coordinates: [[...c, c[0]]] };
    }
  }
  class CircleMarker extends Path {
    constructor(at, o) {
      super(LL(at), { radius: 10, fill: true, ...o });
    }
    getLatLng() {
      return this.at;
    }
    setLatLng(p) {
      this.at = LL(p);
      return this.changed();
    }
    setRadius(r) {
      this.options.radius = r;
      return this.changed();
    }
    getRadius() {
      return this.options.radius;
    }
    shape() {
      return { type: "Point", coordinates: [this.at.lng, this.at.lat] };
    }
  }

  // --- bounds and controls ----------------------------------------------------
  function bounds(points) {
    const la = points.map((p) => p.lat),
      lo = points.map((p) => p.lng),
      b = { s: Math.min(...la), n: Math.max(...la), w: Math.min(...lo), e: Math.max(...lo) };
    return {
      ...b,
      getSouth: () => b.s,
      getNorth: () => b.n,
      getWest: () => b.w,
      getEast: () => b.e,
      isValid: () => points.length > 0,
      getSouthWest: () => LL(b.s, b.w),
      getNorthEast: () => LL(b.n, b.e),
      getCenter: () => LL((b.s + b.n) / 2, (b.w + b.e) / 2),
    };
  }
  const corners = (b) =>
    Array.isArray(b)
      ? b.map((p) => LL(p))
      : b.s !== undefined
        ? [LL(b.s, b.w), LL(b.n, b.e)]
        : [LL(b.south, b.west), LL(b.north, b.east)];

  root.HopGL = { LL, bounds, corners, Evented, Layer, LayerGroup, Polyline, Polygon, CircleMarker };
})(self);
