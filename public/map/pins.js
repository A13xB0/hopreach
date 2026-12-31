// Repeaters as pins: a round head on a stick, so from above it is a dot and
// from the side it stands clear of the ground.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(root);
  else root.HopPins = factory(root);
})(typeof self !== "undefined" ? self : this, function (root) {
  "use strict";
  const VERT = `#version 300 es
    in vec4 at; in vec3 disc; in vec4 rgba; out vec3 d; out vec4 c;
    void main() { gl_Position = at; d = disc; c = rgba; }`;
  // disc is the place within the head, in pixels, and its radius; 0 for a stick.
  const FRAG = `#version 300 es
    precision highp float; in vec3 d; in vec4 c; uniform float fade; out vec4 o;
    void main() {
      vec4 k = c;
      if (d.z > 0.0) { float r = length(d.xy); k.rgb = mix(c.rgb, vec3(0.03, 0.07, 0.13), smoothstep(d.z - 2.4, d.z - 1.4, r)); k.a *= 1.0 - smoothstep(d.z - 1.0, d.z, r); }
      if (k.a < 0.01) discard;
      o = vec4(k.rgb * k.a, k.a) * fade;
    }`;
  const FLOATS = 11,
    HEAD = 7,
    STICK = 5, // HEAD, STICK: how near the pointer has to be, in pixels
    A_FRAME = 12; // pins whose ground is looked up again in one frame
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const radius = (zoom) =>
    zoom < 9 ? 3.4 + ((clamp(zoom, 6, 9) - 6) / 3) * 2.6 : 6 + ((clamp(zoom, 9, 13) - 9) / 4) * 3;
  const height = (zoom) => 8 + radius(zoom) * 3.4; // pixels, seen from the side

  // The pins under the pointer, best first: heads before sticks, then nearest.
  function under(pins, x, y) {
    const out = [];
    for (const p of pins) {
      const head = Math.hypot(p.x - x, p.y - y);
      if (head <= p.r + HEAD) {
        out.push([head, p]);
        continue;
      }
      const dx = p.x - p.fx,
        dy = p.y - p.fy,
        t = clamp(((x - p.fx) * dx + (y - p.fy) * dy) / (dx * dx + dy * dy || 1), 0, 1),
        stick = Math.hypot(p.fx + dx * t - x, p.fy + dy * t - y);
      if (stick <= STICK) out.push([100 + stick, p]);
    }
    return out.sort((a, b) => a[0] - b[0]).map((o) => o[1]);
  }

  // things() lists what stands on the map: { lat, lon, rgb, head }. Without a
  // head only the stick is drawn, for markers that bring their own.
  function create(map, { things, tilted, after }) {
    let gl,
      prog,
      buf,
      m = null,
      pins = [],
      ground = new Map(),
      next = 0,
      hills = 0,
      hot = null;
    const lift = () => (tilted() ? height(map.getZoom()) / (512 * 2 ** map.getZoom()) : 0);
    const level = (p) => (tilted() && map.queryTerrainElevation([p.lon, p.lat])) || 0;
    const clip = (x, y, z) => [0, 1, 2, 3].map((i) => m[i] * x + m[i + 4] * y + m[i + 8] * z + m[i + 12]);
    const px = (c, w, h) => [((c[0] / c[3] + 1) / 2) * w, ((1 - c[1] / c[3]) / 2) * h];
    function stand(p, metres, w, h) {
      const c = root.maplibregl.MercatorCoordinate.fromLngLat([p.lon, p.lat], metres),
        foot = clip(c.x, c.y, c.z),
        head = clip(c.x, c.y, c.z + lift());
      if (foot[3] <= 0 || head[3] <= 0) return null;
      const [fx, fy] = px(foot, w, h),
        [x, y] = px(head, w, h);
      return { p, foot, head, fx, fy, x, y, metres };
    }
    function levels(list) {
      let moved = false;
      const now = new Map();
      for (const p of list) {
        const id = p.id,
          v = level(p);
        if (Math.abs(v - (ground.get(id) ?? -1e9)) > 0.5) moved = true;
        now.set(id, v);
      }
      ground = now;
      return moved;
    }
    // The ground gets finer as tiles arrive. Looking it all up at once makes the
    // map stutter, so this goes round the pins a few at a time.
    function keepUp(list) {
      const tall = map.getTerrain()?.exaggeration || 0;
      if (tall !== hills || list.some((p) => !ground.has(p.id))) {
        hills = tall;
        levels(list);
      } else if (tall && pins.length)
        for (let i = 0; i < Math.min(A_FRAME, pins.length); i++) {
          const { p } = pins[next++ % pins.length];
          ground.set(p.id, level(p));
        }
    }
    function lay() {
      const list = things(),
        { clientWidth: w, clientHeight: h } = map.getCanvas(),
        base = radius(map.getZoom());
      keepUp(list);
      const mid = map.getCenter(),
        near = stand({ lat: mid.lat, lon: mid.lng }, level({ lat: mid.lat, lon: mid.lng }), w, h)?.head[3] || 1;
      pins = list
        .map((p) => stand(p, ground.get(p.id), w, h))
        .filter((s) => s && s.x > -40 && s.x < w + 40 && s.y > -40 && s.fy < h + 80);
      for (const s of pins) {
        s.size = clamp(near / s.head[3], 0.6, 1.25);
        s.r = base * s.size * (s.p.id === hot ? 1.4 : 1);
      }
      pins.sort((a, b) => b.head[3] - a.head[3]);
      const d = [],
        put = (c, dx, dy, disc, rgba) =>
          d.push(c[0] + (dx * 2 * c[3]) / w, c[1] - (dy * 2 * c[3]) / h, c[2] - 2e-4 * c[3], c[3], ...disc, ...rgba);
      for (const s of pins) {
        const lx = s.x - s.fx,
          ly = s.y - s.fy,
          l = Math.hypot(lx, ly) || 1,
          nx = -ly / l,
          ny = lx / l;
        if (l > 2)
          for (const [wide, rgba] of [
            [2.6, [0.03, 0.07, 0.13, 0.85]],
            [1.2, [0.92, 0.95, 0.98, 1]],
          ])
            for (const [c, k] of [
              [s.foot, -1],
              [s.head, -1],
              [s.foot, 1],
              [s.foot, 1],
              [s.head, -1],
              [s.head, 1],
            ])
              put(c, nx * k * wide * s.size, ny * k * wide * s.size, [0, 0, 0], rgba);
        const R = s.r + 2;
        if (s.p.head)
          for (const [x, y] of [
            [-1, -1],
            [1, -1],
            [-1, 1],
            [-1, 1],
            [1, -1],
            [1, 1],
          ])
            put(s.head, x * R, y * R, [x * R, y * R, R], [...s.p.rgb, 1]);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(d), gl.DYNAMIC_DRAW);
      return d.length / FLOATS;
    }
    // Is the head in view, or behind a hill?
    function seen(s) {
      const t = map.terrain;
      if (!t || !tilted()) return true;
      const c = new root.maplibregl.LngLat(s.p.lon, s.p.lat),
        up = lift() / root.maplibregl.MercatorCoordinate.fromLngLat(c).meterInMercatorCoordinateUnits();
      return (
        map.transform.lngLatToCameraDepth(c, s.metres + up) - t.depthAtPoint(new root.maplibregl.Point(s.x, s.y)) <
        0.004
      );
    }
    map.on("idle", () => {
      if (m && levels(things())) map.triggerRepaint();
    });
    return {
      layer: {
        id: "pins",
        type: "custom",
        renderingMode: "3d",
        onAdd(_, g) {
          gl = g;
          prog = gl.createProgram();
          for (const [t, s] of [
            [gl.VERTEX_SHADER, VERT],
            [gl.FRAGMENT_SHADER, FRAG],
          ]) {
            const h = gl.createShader(t);
            gl.shaderSource(h, s);
            gl.compileShader(h);
            gl.attachShader(prog, h);
          }
          gl.linkProgram(prog);
          buf = gl.createBuffer();
        },
        render(_, args) {
          m = args.defaultProjectionData.mainMatrix;
          const count = lay();
          after?.();
          if (!count) return;
          gl.useProgram(prog);
          gl.bindVertexArray(null);
          gl.bindBuffer(gl.ARRAY_BUFFER, buf);
          let off = 0;
          for (const [n, size] of [
            ["at", 4],
            ["disc", 3],
            ["rgba", 4],
          ]) {
            const l = gl.getAttribLocation(prog, n);
            gl.enableVertexAttribArray(l);
            gl.vertexAttribPointer(l, size, gl.FLOAT, false, FLOATS * 4, off);
            off += size * 4;
          }
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
          gl.disable(gl.CULL_FACE);
          gl.depthMask(false);
          // Behind a hill a pin shows faintly.
          const fade = gl.getUniformLocation(prog, "fade"),
            flat = !tilted();
          gl.disable(gl.DEPTH_TEST);
          gl.uniform1f(fade, flat ? 1 : 0.2);
          gl.drawArrays(gl.TRIANGLES, 0, count);
          if (!flat) {
            gl.enable(gl.DEPTH_TEST);
            gl.depthFunc(gl.LEQUAL);
            gl.uniform1f(fade, 1);
            gl.drawArrays(gl.TRIANGLES, 0, count);
          }
        },
      },
      lift,
      seen,
      all: () => pins,
      at(point) {
        const s = under(
            pins.filter((s) => s.p.head),
            point.x,
            point.y,
          ).find(seen),
          id = s ? s.p.id : null;
        if (id !== hot) {
          hot = id;
          map.triggerRepaint();
        }
        return s?.p;
      },
      // How far the head is from the foot on screen, for boxes that point at it.
      rise(p) {
        if (!m || !tilted()) return [0, 0];
        const { clientWidth: w, clientHeight: h } = map.getCanvas(),
          s = stand(p, level(p), w, h);
        return s ? [s.x - s.fx, s.y - s.fy] : [0, 0];
      },
    };
  }
  return { under, radius, height, create };
});
