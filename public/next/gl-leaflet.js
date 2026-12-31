// The part of Leaflet the planner and simulator use, drawn on the 3D map, so
// both run here unchanged. Lines and dots lie on the ground; markers stand on it.
(function (root) {
  "use strict";
  const LL = (p, q) => (q !== undefined ? { lat: +p, lng: +q } : Array.isArray(p) ? { lat: +p[0], lng: +p[1] } : { lat: +p.lat, lng: +(p.lng ?? p.lon) });
  const EMPTY = { type: "FeatureCollection", features: [] };

  class Evented {
    on(types, f) { this._on ??= {}; for (const t of types.split(" ")) (this._on[t] ??= []).push(f); return this; }
    off(t, f) { if (this._on?.[t]) this._on[t] = f ? this._on[t].filter((x) => x !== f) : []; return this; }
    once(t, f) { const g = (e) => { this.off(t, g); f.call(this, e); }; return this.on(t, g); }
    fire(type, data) { for (const f of [...(this._on?.[type] || [])]) f.call(this, { type, target: this, ...data }); return this; }
    listens(t) { return !!this._on?.[t]?.length; }
  }

  class Layer extends Evented {
    constructor(options) { super(); this.options = { ...options }; }
    addTo(target) { target.addLayer(this); return this; }
    remove() { this._map?.removeLayer(this); return this; }
    _enter(map) { if (this._map === map) return; this._map = map; this.show?.(); this.fire("add"); }
    _leave() { if (!this._map) return; this.closePopup(); this.closeTooltip(); this.hide?.(); this._map = null; this.fire("remove"); }
    getElement() { return null; }
    bindTooltip(html, o) { this._tip = { html, o }; this.tipReady?.(); return this; }
    setTooltipContent(html) { return this.bindTooltip(html, this._tip?.o); }
    getTooltip() { return this._tip; }
    openTooltip(at) {
      if (!this._tip || !this._map) return this;
      this._tipBox ??= new maplibregl.Popup({ closeButton: false, closeOnClick: false, className: "tool-tip", offset: 12, maxWidth: "280px" });
      this._tipBox.setLngLat(at || this.getLatLng()).setHTML(String(this._tip.html)).addTo(this._map.gl); this._map.hold(this._tipBox, 12, () => (at ? null : this.getLatLng()));
      return this;
    }
    closeTooltip() { this._tipBox?.remove(); return this; }
    bindPopup(html) { this._pop = html; if (!this._popClick) { this._popClick = true; this.on("click", () => this.openPopup()); } return this; }
    setPopupContent(html) { this._pop = html; this._popBox?.setHTML(html); return this; }
    isPopupOpen() { return !!this._popBox?.isOpen(); }
    openPopup() {
      const map = this._map; if (!map) return this;
      map.closePopup();
      this._popBox = new maplibregl.Popup({ className: "tool-popup", focusAfterOpen: false, offset: 12, maxWidth: "320px" }).setLngLat(this.getLatLng()).setHTML(typeof this._pop === "function" ? this._pop(this) : this._pop).addTo(map.gl);
      map._popup = this; map.hold(this._popBox, 12, () => this.getLatLng());
      const event = { popup: { _source: this } };
      this._popBox.on("close", () => { if (map._popup === this) map._popup = null; map.fire("popupclose", event); });
      map.fire("popupopen", event);
      return this;
    }
    closePopup() { this._popBox?.remove(); return this; }
  }

  class LayerGroup extends Layer {
    constructor(layers) { super(); this._all = new Set(layers); }
    addLayer(l) { this._all.add(l); if (this._map) l._enter(this._map); return this; }
    removeLayer(l) { if (this._all.delete(l)) l._leave(); return this; }
    clearLayers() { for (const l of this._all) l._leave(); this._all.clear(); return this; }
    eachLayer(f) { for (const l of [...this._all]) f(l); return this; }
    getLayers() { return [...this._all]; }
    hasLayer(l) { return this._all.has(l); }
    show() { for (const l of this._all) l._enter(this._map); }
    hide() { for (const l of this._all) l._leave(); }
    getBounds() { return bounds([...this._all].flatMap((l) => (l.getBounds ? corners(l.getBounds()) : [l.getLatLng()]))); }
  }

  // --- lines, areas and dots: one source, redrawn once a frame ---------------
  class Path extends Layer {
    constructor(at, options) { super({ color: "#3388ff", weight: 3, opacity: 1, fillOpacity: 0.2, interactive: true, ...options }); this.at = at; }
    show() { this._map.ink.add(this); }
    hide() { this._map.ink.drop(this); }
    changed() { this._map?.ink.touch(); return this; }
    setStyle(o) { Object.assign(this.options, o); return this.changed(); }
    bringToFront() { if (this._map) { this._map.ink.drop(this); this._map.ink.add(this); } return this; }
    bringToBack() { return this; }
  }
  class Polyline extends Path {
    constructor(at, o) { super(at.map((p) => LL(p)), o); }
    getLatLngs() { return this.at; }
    setLatLngs(at) { this.at = at.map((p) => LL(p)); return this.changed(); }
    addLatLng(p) { this.at.push(LL(p)); return this.changed(); }
    getLatLng() { return this.at[Math.floor(this.at.length / 2)]; }
    getBounds() { return bounds(this.at); }
    shape() { return { type: "LineString", coordinates: this.at.map((p) => [p.lng, p.lat]) }; }
  }
  class Polygon extends Polyline {
    shape() { const c = this.at.map((p) => [p.lng, p.lat]); return { type: "Polygon", coordinates: [[...c, c[0]]] }; }
  }
  class CircleMarker extends Path {
    constructor(at, o) { super(LL(at), { radius: 10, fill: true, ...o }); }
    getLatLng() { return this.at; }
    setLatLng(p) { this.at = LL(p); return this.changed(); }
    setRadius(r) { this.options.radius = r; return this.changed(); }
    getRadius() { return this.options.radius; }
    shape() { return { type: "Point", coordinates: [this.at.lng, this.at.lat] }; }
  }

  class Ink {
    constructor(gl) { this.gl = gl; this.all = new Map(); this.next = 1; }
    add(p) { p._id ??= this.next++; this.all.set(p._id, p); this.touch(); }
    drop(p) { this.all.delete(p._id); this.touch(); }
    touch() { if (!this.due) this.due = requestAnimationFrame(() => { this.due = 0; this.draw(); }); }
    // Plain two-point lines can be drawn in the air instead, by whoever sets
    // air(lines). Ones you can click or hover stay on the ground.
    flies(p) { return !!this.air && this.airborne() && p instanceof Polyline && !(p instanceof Polygon) && p.at.length === 2 && !p.options.dashArray && !p._tip && !p.listens("click") && !p.listens("mouseover"); }
    // Plain dots become pins too, drawn by whoever sets air(lines).
    stands(p) { return !!this.air && this.airborne() && p instanceof CircleMarker && p.options.interactive === false; }
    ends() { return [...this.all.values()].filter((p) => this.stands(p)); }
    draw() {
      const up = [...this.all.values()].filter((p) => this.flies(p));
      this.air?.(up.map((p) => ({ a: { lat: p.at[0].lat, lon: p.at[0].lng }, b: { lat: p.at[1].lat, lon: p.at[1].lng }, color: p.options.color, width: p.options.weight })));
      this.gl.getSource("tools")?.setData({ type: "FeatureCollection", features: [...this.all].filter(([, p]) => !this.flies(p) && !this.stands(p)).map(([id, p]) => {
        const o = p.options;
        return { type: "Feature", geometry: p.shape(), properties: { id, color: o.color, weight: o.weight, opacity: o.opacity, fill: o.fillColor || o.color, fillOpacity: o.fill === false ? 0 : o.fillOpacity, radius: o.radius || 0, dash: !!o.dashArray, live: o.interactive !== false } };
      }) });
    }
    dress() {
      const gl = this.gl, has = ["get", "opacity"], is = (t) => ["==", ["geometry-type"], t], line = { "line-color": ["get", "color"], "line-width": ["get", "weight"], "line-opacity": has };
      gl.addSource("tools", { type: "geojson", data: EMPTY });
      gl.addLayer({ id: "tools-area", type: "fill", source: "tools", filter: is("Polygon"), paint: { "fill-color": ["get", "fill"], "fill-opacity": ["get", "fillOpacity"] } }, "repeaters");
      gl.addLayer({ id: "tools-line", type: "line", source: "tools", filter: ["all", ["!", is("Point")], ["!", ["get", "dash"]]], layout: { "line-cap": "round" }, paint: line }, "repeaters");
      gl.addLayer({ id: "tools-dash", type: "line", source: "tools", filter: ["all", ["!", is("Point")], ["get", "dash"]], paint: { ...line, "line-dasharray": [2, 2] } }, "repeaters");
      gl.addLayer({ id: "tools-dot", type: "circle", source: "tools", filter: is("Point"), paint: { "circle-radius": ["get", "radius"], "circle-color": ["get", "fill"], "circle-opacity": ["get", "fillOpacity"], "circle-stroke-color": ["get", "color"], "circle-stroke-width": ["get", "weight"], "circle-stroke-opacity": has } });
      this.touch();
    }
    under(point) {
      if (!this.gl.getLayer("tools-line")) return null;
      const box = [[point.x - 5, point.y - 5], [point.x + 5, point.y + 5]];
      for (const f of this.gl.queryRenderedFeatures(box, { layers: ["tools-dot", "tools-line", "tools-dash", "tools-area"] })) { const p = f.properties.live && this.all.get(f.properties.id); if (p) return p; }
      return null;
    }
  }

  // --- markers and pictures ---------------------------------------------------
  class Marker extends Layer {
    constructor(at, o) { super(o); this.at = LL(at); }
    show() {
      const i = this.options.icon || {}, box = document.createElement("div"), pic = document.createElement("div");
      pic.className = i.className || ""; pic.innerHTML = i.html || "";
      if (i.iconSize) [pic.style.width, pic.style.height] = i.iconSize.map((n) => n + "px");
      box.append(pic); this.el = pic;
      this.pin = new maplibregl.Marker({ element: box, draggable: !!this.options.draggable, opacityWhenCovered: "0.4" }).setLngLat(this.at).addTo(this._map.gl); this.held = this._map.hold(this.pin, null, () => this.at);
      const sync = () => { const p = this.pin.getLngLat(); this.at = { lat: p.lat, lng: p.lng }; };
      this.pin.on("dragstart", () => { this.closeTooltip(); this.fire("dragstart"); });
      this.pin.on("drag", () => { sync(); this.fire("drag", { latlng: this.at }); });
      this.pin.on("dragend", () => { sync(); this.fire("dragend"); });
      box.addEventListener("click", (e) => { e.stopPropagation(); this.fire("click", { latlng: this.at, originalEvent: e }); });
      box.addEventListener("mouseenter", () => { this.openTooltip(); this.fire("mouseover"); });
      box.addEventListener("mouseleave", () => { this.closeTooltip(); this.fire("mouseout"); });
    }
    hide() { this._map.held.delete(this.held); this.pin?.remove(); this.pin = null; }
    getElement() { return this.el || null; }
    getLatLng() { return this.at; }
    setLatLng(p) { this.at = LL(p); this.pin?.setLngLat(this.at); return this; }
  }

  class ImageOverlay extends Layer {
    constructor(url, b, o) { super({ opacity: 1, ...o }); this.url = url; this.box = bounds(corners(b)); this.id = `picture-${++ImageOverlay.n}`; }
    show() { this._map.pictures.add(this); this.draw(); }
    hide() { this._map.pictures.delete(this); const gl = this._map.gl; if (gl.getLayer(this.id)) gl.removeLayer(this.id); if (gl.getSource(this.id)) gl.removeSource(this.id); }
    draw() {
      const gl = this._map.gl, { s, n, w, e } = this.box;
      if (!gl.getLayer("relief") || gl.getSource(this.id)) return;
      gl.addSource(this.id, { type: "image", url: this.url, coordinates: [[w, n], [e, n], [e, s], [w, s]] });
      gl.addLayer({ id: this.id, type: "raster", source: this.id, paint: { "raster-opacity": this.options.opacity, "raster-fade-duration": 0 } }, "relief");
    }
    getBounds() { return this.box; }
    setOpacity(v) { this.options.opacity = v; const gl = this._map?.gl; if (gl?.getLayer(this.id)) gl.setPaintProperty(this.id, "raster-opacity", v); return this; }
  }
  ImageOverlay.n = 0;

  class Tooltip extends Layer {
    setLatLng(p) { this.at = LL(p); this.box?.setLngLat(this.at); return this; }
    setContent(html) { this.html = html; this.box?.setHTML(html); return this; }
    getLatLng() { return this.at; }
    show() { this.box = new maplibregl.Popup({ closeButton: false, closeOnClick: false, className: `tool-tip ${this.options.className || ""}`, offset: 14, maxWidth: "300px" }).setLngLat(this.at).setHTML(this.html || "").addTo(this._map.gl); this._map.hold(this.box, 14, () => this.at); }
    hide() { this.box?.remove(); this.box = null; }
  }

  // --- bounds and controls ----------------------------------------------------
  function bounds(points) {
    const la = points.map((p) => p.lat), lo = points.map((p) => p.lng), b = { s: Math.min(...la), n: Math.max(...la), w: Math.min(...lo), e: Math.max(...lo) };
    return { ...b, getSouth: () => b.s, getNorth: () => b.n, getWest: () => b.w, getEast: () => b.e, isValid: () => points.length > 0, getSouthWest: () => LL(b.s, b.w), getNorthEast: () => LL(b.n, b.e), getCenter: () => LL((b.s + b.n) / 2, (b.w + b.e) / 2) };
  }
  const corners = (b) => (Array.isArray(b) ? b.map((p) => LL(p)) : b.s !== undefined ? [LL(b.s, b.w), LL(b.n, b.e)] : [LL(b.south, b.west), LL(b.north, b.east)]);

  class Control {
    constructor(o) { this.options = { ...o }; }
    addTo(map) { this.el = this.onAdd(map); map.shelf.append(this.el); return this; }
    remove() { this.el?.remove(); return this; }
    getContainer() { return this.el; }
  }

  // --- the map itself ---------------------------------------------------------
  // A box's gap to its place, moved along by how far the head is off the ground.
  const around = (n, [x, y]) => { const s = n * 0.7; return Object.fromEntries(Object.entries({ center: [0, 0], top: [0, n], bottom: [0, -n], left: [n, 0], right: [-n, 0], "top-left": [s, s], "top-right": [-s, s], "bottom-left": [s, -s], "bottom-right": [-s, -s] }).map(([k, [a, b]]) => [k, [a + x, b + y]])); };

  class ToolMap extends Evented {
    constructor(gl, shelf) { super(); Object.assign(this, { gl, shelf, ink: new Ink(gl), pictures: new Set(), panes: {}, top: new Set(), held: new Set() }); }
    // rise(place), set from outside, says how far above its place a thing stands.
    hold(box, gap, at) { const h = { box, gap, at, was: "" }; this.held.add(h); if (gap !== null) box.on("close", () => this.held.delete(h)); this.settle(h); return h; }
    settle(h) { const p = h.at(), up = (p && this.rise?.(p)) || [0, 0], key = up.map((v) => v.toFixed(1)).join(); if (key === h.was) return; h.was = key; h.box.setOffset(h.gap === null ? up : around(h.gap, up)); }
    settleAll() { for (const h of [...this.held]) this.settle(h); }
    standing() { return [...this.held].filter((h) => h.gap === null).map((h) => h.at()); }
    dress() { this.ink.dress(); for (const p of this.pictures) p.draw(); }
    // A click that lands on a line or dot goes to it first, then to the map.
    click(e) { const at = { latlng: LL(e.lngLat), originalEvent: e.originalEvent }; this.ink.under(e.point)?.fire("click", at); this.fire("click", at); }
    move(e) {
      const p = this.ink.under(e.point), hit = p && (p._tip || p.listens("click") || p.listens("mouseover")) ? p : null;
      if (hit !== this.hot) { this.hot?.closeTooltip(); this.hot?.fire("mouseout"); this.hot = hit; hit?.fire("mouseover", { latlng: LL(e.lngLat) }); }
      if (hit) hit.openTooltip(e.lngLat);
      return !!hit;
    }
    addLayer(l) { this.top.add(l); l._enter(this); return this; }
    removeLayer(l) { this.top.delete(l); l._leave(); return this; }
    hasLayer(l) { return !!l && l._map === this; }
    addControl(c) { c.addTo(this); return this; }
    removeControl(c) { c.remove(); return this; }
    getContainer() { return this.gl.getContainer(); }
    createPane(n) { return (this.panes[n] ??= document.createElement("div")); }
    getPane(n) { return this.createPane(n); }
    closePopup() { this._popup?.closePopup(); return this; }
    invalidateSize() { this.gl.resize(); return this; }
    getSize() { const c = this.getContainer(); return { x: c.clientWidth, y: c.clientHeight }; }
    getZoom() { return this.gl.getZoom() + 1; }
    project(p) { return this.gl.project(LL(p)); }
    latLngToContainerPoint(p) { return this.gl.project(LL(p)); }
    panTo(p) { this.gl.panTo(LL(p)); return this; }
    panBy(d, o) { this.gl.panBy(d, { animate: o?.animate }); return this; }
    fitBounds(b, o = {}) {
      const c = Array.isArray(b) && b.length !== 2 ? bounds(b.map((p) => LL(p))) : bounds(corners(b)), pad = o.padding || [30, 30];
      this.gl.fitBounds([[c.w, c.s], [c.e, c.n]], { padding: { left: pad[0], right: pad[0], top: pad[1], bottom: pad[1] }, maxZoom: (o.maxZoom ?? 15) - 1, pitch: this.gl.getPitch(), bearing: this.gl.getBearing() });
      return this;
    }
  }

  const quiet = () => {};
  root.L = {
    Evented, Layer, LayerGroup, Polyline, Polygon, CircleMarker, Marker, ToolMap,
    latLng: LL, latLngBounds: (b) => bounds(corners(b)),
    layerGroup: (l) => new LayerGroup(l), featureGroup: (l) => new LayerGroup(l),
    polyline: (a, o) => new Polyline(a, o), polygon: (a, o) => new Polygon(a, o), circleMarker: (a, o) => new CircleMarker(a, o),
    marker: (a, o) => new Marker(a, o), divIcon: (o) => o, imageOverlay: (u, b, o) => new ImageOverlay(u, b, o), tooltip: (o) => new Tooltip(o),
    control: (o) => new Control(o),
    DomUtil: { create: (tag, cls, parent) => { const e = document.createElement(tag); e.className = cls || ""; parent?.append(e); return e; } },
    DomEvent: { disableClickPropagation: quiet, disableScrollPropagation: quiet, stop: (e) => e.originalEvent?.stopPropagation() },
  };
})(self);
