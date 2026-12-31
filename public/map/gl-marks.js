// Markers, pictures and floating labels for the tools' map (see gl-shapes.js).
(function (root) {
  "use strict";
  const { LL, bounds, corners, Layer } = root.HopGL;

  class Marker extends Layer {
    constructor(at, o) {
      super(o);
      this.at = LL(at);
    }
    show() {
      const i = this.options.icon || {},
        box = document.createElement("div"),
        pic = document.createElement("div");
      pic.className = i.className || "";
      pic.innerHTML = i.html || "";
      if (i.iconSize) [pic.style.width, pic.style.height] = i.iconSize.map((n) => n + "px");
      box.append(pic);
      this.el = pic;
      this.pin = new maplibregl.Marker({ element: box, draggable: !!this.options.draggable, opacityWhenCovered: "0.4" })
        .setLngLat(this.at)
        .addTo(this._map.gl);
      this.held = this._map.hold(this.pin, null, () => this.at);
      const sync = () => {
        const p = this.pin.getLngLat();
        this.at = { lat: p.lat, lng: p.lng };
      };
      this.pin.on("dragstart", () => {
        this.closeTooltip();
        this.fire("dragstart");
      });
      this.pin.on("drag", () => {
        sync();
        this.fire("drag", { latlng: this.at });
      });
      this.pin.on("dragend", () => {
        sync();
        this.fire("dragend");
      });
      box.addEventListener("click", (e) => {
        e.stopPropagation();
        this.fire("click", { latlng: this.at, originalEvent: e });
      });
      box.addEventListener("mouseenter", () => {
        this.openTooltip();
        this.fire("mouseover");
      });
      box.addEventListener("mouseleave", () => {
        this.closeTooltip();
        this.fire("mouseout");
      });
    }
    hide() {
      this._map.held.delete(this.held);
      this.pin?.remove();
      this.pin = null;
    }
    getElement() {
      return this.el || null;
    }
    getLatLng() {
      return this.at;
    }
    setLatLng(p) {
      this.at = LL(p);
      this.pin?.setLngLat(this.at);
      return this;
    }
  }

  class ImageOverlay extends Layer {
    constructor(url, b, o) {
      super({ opacity: 1, ...o });
      this.url = url;
      this.box = bounds(corners(b));
      this.id = `picture-${++ImageOverlay.n}`;
    }
    show() {
      this._map.pictures.add(this);
      this.draw();
    }
    hide() {
      this._map.pictures.delete(this);
      const gl = this._map.gl;
      if (gl.getLayer(this.id)) gl.removeLayer(this.id);
      if (gl.getSource(this.id)) gl.removeSource(this.id);
    }
    draw() {
      const gl = this._map.gl,
        { s, n, w, e } = this.box;
      if (!gl.getLayer("relief") || gl.getSource(this.id)) return;
      gl.addSource(this.id, {
        type: "image",
        url: this.url,
        coordinates: [
          [w, n],
          [e, n],
          [e, s],
          [w, s],
        ],
      });
      gl.addLayer(
        {
          id: this.id,
          type: "raster",
          source: this.id,
          paint: { "raster-opacity": this.options.opacity, "raster-fade-duration": 0 },
        },
        "relief",
      );
    }
    getBounds() {
      return this.box;
    }
    setOpacity(v) {
      this.options.opacity = v;
      const gl = this._map?.gl;
      if (gl?.getLayer(this.id)) gl.setPaintProperty(this.id, "raster-opacity", v);
      return this;
    }
  }
  ImageOverlay.n = 0;

  class Tooltip extends Layer {
    setLatLng(p) {
      this.at = LL(p);
      this.box?.setLngLat(this.at);
      return this;
    }
    setContent(html) {
      this.html = html;
      this.box?.setHTML(html);
      return this;
    }
    getLatLng() {
      return this.at;
    }
    show() {
      this.box = new maplibregl.Popup({
        closeButton: false,
        closeOnClick: false,
        className: `tool-tip ${this.options.className || ""}`,
        offset: 14,
        maxWidth: "300px",
      })
        .setLngLat(this.at)
        .setHTML(this.html || "")
        .addTo(this._map.gl);
      this._map.hold(this.box, 14, () => this.at);
    }
    hide() {
      this.box?.remove();
      this.box = null;
    }
  }

  Object.assign(root.HopGL, { Marker, ImageOverlay, Tooltip });
})(self);
