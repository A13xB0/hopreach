// Draws straight lines through the air on the 3D map: the radio beam, red where
// the ground is in its way, and a stick for each mast.
(function (root) {
  "use strict";
  const VERT = `#version 300 es
    uniform mat4 m; uniform vec2 px; uniform float lift; in vec3 a; in vec3 b; in vec2 side; in vec4 rgba; in float w; out vec4 c;
    void main() {
      vec3 up = vec3(0.0, 0.0, lift); vec4 p = m * vec4(a + up, 1.0), q = m * vec4(b + up, 1.0), at = side.x < 0.5 ? p : q;
      vec2 d = (q.xy / q.w - p.xy / p.w) * px; d = length(d) > 0.0 ? normalize(d) : vec2(1.0, 0.0);
      at.xy += vec2(-d.y, d.x) * side.y * w / px * at.w; gl_Position = at; c = rgba;
    }`;
  const FRAG = `#version 300 es
    precision mediump float; in vec4 c; uniform float fade; out vec4 o; void main() { o = vec4(c.rgb * c.a, c.a) * fade; }`;

  // lift() raises every line by the same amount, in map units.
  function create(map, exaggeration, lift = () => 0) {
    let gl,
      prog,
      buf,
      count = 0,
      segs = [],
      dirty = false;
    const point = (p) => {
      const c = maplibregl.MercatorCoordinate.fromLngLat([p.lon, p.lat], p.m * exaggeration());
      return [c.x, c.y, c.z];
    };
    const fill = () => {
      const d = [];
      for (const s of segs) {
        const a = point(s.a),
          b = point(s.b);
        for (const [e, o] of [
          [0, -1],
          [1, -1],
          [0, 1],
          [0, 1],
          [1, -1],
          [1, 1],
        ])
          d.push(...a, ...b, e, o, ...s.rgba, s.width);
      }
      count = d.length / 13;
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(d), gl.DYNAMIC_DRAW);
      dirty = false;
    };
    return {
      layer: {
        id: "beam",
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
          dirty = true;
        },
        render(g, args) {
          if (dirty) fill();
          if (!count) return;
          gl.useProgram(prog);
          gl.bindVertexArray(null);
          gl.bindBuffer(gl.ARRAY_BUFFER, buf);
          let off = 0;
          for (const [n, size] of [
            ["a", 3],
            ["b", 3],
            ["side", 2],
            ["rgba", 4],
            ["w", 1],
          ]) {
            const l = gl.getAttribLocation(prog, n);
            gl.enableVertexAttribArray(l);
            gl.vertexAttribPointer(l, size, gl.FLOAT, false, 52, off);
            off += size * 4;
          }
          gl.uniformMatrix4fv(gl.getUniformLocation(prog, "m"), false, args.defaultProjectionData.mainMatrix);
          gl.uniform1f(gl.getUniformLocation(prog, "lift"), lift());
          gl.uniform2f(gl.getUniformLocation(prog, "px"), map.getCanvas().width, map.getCanvas().height);
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
          gl.disable(gl.CULL_FACE);
          // Behind a hill it shows faintly, so it never looks drawn through one.
          const fade = gl.getUniformLocation(prog, "fade");
          gl.depthMask(false);
          gl.disable(gl.DEPTH_TEST);
          gl.uniform1f(fade, 0.22);
          gl.drawArrays(gl.TRIANGLES, 0, count);
          gl.enable(gl.DEPTH_TEST);
          gl.depthFunc(gl.LEQUAL);
          gl.uniform1f(fade, 1);
          gl.drawArrays(gl.TRIANGLES, 0, count);
        },
      },
      set(next) {
        segs = next;
        dirty = true;
        map.triggerRepaint();
      },
    };
  }

  // The path for one slice. A signal that gets through bends over the ridges;
  // one that doesn't stops at the hill that blocks it most.
  function fromSlice({ points, a, b, works }, colours) {
    const last = points.length - 1,
      edge = [],
      line = [];
    let end = last;
    if (!works)
      for (let i = 1, most = -Infinity; i < last; i++)
        if (points[i].seen - points[i].line > most) {
          most = points[i].seen - points[i].line;
          end = i;
        }
    const red = works ? Infinity : end * 0.8;
    const at = (i) => ({
      lat: a.lat + ((b.lat - a.lat) * i) / last,
      lon: a.lon + ((b.lon - a.lon) * i) / last,
      m: points[i].path - (points[i].seen - points[i].ground),
    });
    for (let i = 0; i < end; i += 2) {
      const seg = { a: at(i), b: at(Math.min(i + 2, end)) };
      edge.push({ ...seg, rgba: colours.edge, width: 9 });
      line.push({ ...seg, rgba: i >= red ? colours.blocked : colours.clear, width: 5 });
    }
    return [...edge, ...line];
  }
  root.HopBeam = { create, fromSlice };
})(self);
