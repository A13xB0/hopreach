// Shared by every option page: libraries, the site's own code, then the core.
(function () {
  const css = ["https://unpkg.com/maplibre-gl@5.24.2/dist/maplibre-gl.css", "/options/options.css"];
  const js = ["https://unpkg.com/maplibre-gl@5.24.2/dist/maplibre-gl.js", "/config.js", "/wasm_exec.js", "/wasm-bridge.js", "/png.js", "/terrain.js", "/propagation.js", "/measured.js", "/next/gl-leaflet.js", "/next/field.js", "/next/reach.js", "/next/beam.js", "/next/skyline.js", "/next/mapstyle.js", "/next/search.js", "/next/tools.js", "https://unpkg.com/maplibre-contour@0.2.0/dist/index.min.js", "/options/hills.js", "/options/chance.js", "/options/scopes.js", "/options/list.js", "/options/core.js", "/options/bench.js", "/options/gaps.js"];
  document.write('<base href="/"><link rel="icon" href="data:,">' + css.map((h) => `<link rel="stylesheet" href="${h}">`).join("") + js.map((s) => `<script src="${s}"><\/script>`).join(""));
})();
