// The "Measured on the ground" control and its map layer. What the squares mean
// is measured.js's business; this file draws them.
(function () {
  const cfg = window.HOPREACH_CONFIG;
  if (!cfg.measured) return;

  const M = window.HopReachMeasured;
  const { map, setCoverageVisible, isCoverageVisible } = window.MCCoverageMap;
  const MIN_PX = 4;

  let data = null;
  let loading = null;
  let mode = "off";
  let coverageWas = null; // whether the estimate was showing before we hid it
  let byKey = new Map();
  const groups = new Map(); // "mode/size" -> grouped squares

  map.createPane("measured").style.zIndex = 390; // above the estimate, below markers

  const Squares = L.GridLayer.extend({
    createTile(coords) {
      const px = this.getTileSize();
      const tile = L.DomUtil.create("canvas", "leaflet-tile");
      const scale = window.devicePixelRatio > 1 ? 2 : 1;
      tile.width = px.x * scale;
      tile.height = px.y * scale;
      const ctx = tile.getContext("2d");
      ctx.scale(scale, scale);
      const origin = coords.scaleBy(px);
      const b = this._tileCoordsToBounds(coords);
      const { lat, lon } = data.grid;
      const size = M.groupSize((256 * 2 ** coords.z * lon) / 360, MIN_PX);
      for (const g of grouped(size)) {
        const south = g.row * lat, west = g.col * lon, north = south + size * lat, east = west + size * lon;
        if (north < b.getSouth() || south > b.getNorth() || east < b.getWest() || west > b.getEast()) continue;
        const a = map.project([north, west], coords.z).subtract(origin), z = map.project([south, east], coords.z).subtract(origin);
        ctx.globalAlpha = g.kind === "agrees" ? 0.25 : g.sure ? 0.8 : 0.45;
        ctx.fillStyle = M.COLOURS[g.kind];
        ctx.fillRect(a.x, a.y, z.x - a.x, z.y - a.y);
      }
      return tile;
    },
  });
  const layer = new Squares({ pane: "measured", attribution: 'Measurements: <a href="https://meshmapper.net" target="_blank" rel="noopener">MeshMapper</a>' });

  function grouped(size) {
    const key = `${mode}/${size}`;
    if (!groups.has(key)) groups.set(key, M.group(data.cells, size, mode));
    return groups.get(key);
  }

  function load() {
    if (!loading) {
      loading = fetch(`data/measured.json?t=${Math.floor(Date.now() / 900000)}`)
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then((json) => {
          data = M.decode(json);
          byKey = new Map(data.cells.map((c) => [`${c.row}_${c.col}`, c]));
        })
        .catch((err) => { loading = null; throw err; });
    }
    return loading;
  }

  // The estimate is hidden while the squares are on: two colour scales on top
  // of each other can't be read.
  async function setMode(next) {
    const wasOff = mode === "off";
    mode = next;
    document.body.classList.toggle("measured-on", next !== "off"); // hides the estimate's key
    if (next === "off") {
      map.removeLayer(layer);
      map.closePopup();
      if (!wasOff && coverageWas) setCoverageVisible(true);
      showKey();
      return;
    }
    if (wasOff) {
      coverageWas = isCoverageVisible();
      setCoverageVisible(false);
    }
    showKey("Loading…");
    try {
      await load();
    } catch {
      if (mode === next) showKey("The measurements couldn't be loaded. Try again shortly.");
      return;
    }
    if (mode !== next) return; // changed again while loading
    if (map.hasLayer(layer)) layer.redraw();
    else layer.addTo(map);
    showKey();
  }

  const day = (s) => new Date(s * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

  function showKey(message) {
    const el = document.getElementById("measured-key");
    if (!el) return;
    if (message || mode === "off") {
      el.textContent = message || "";
      return;
    }
    const rows = M.MODES[mode].map(([kind, label]) => `<div class="measured-row"><i style="background:${M.COLOURS[kind]}"></i>${label}</div>`).join("");
    el.innerHTML = `${rows}<p>Fainter squares had fewer than 3 pings. Blank means nobody has measured there, not that there's no coverage.</p><p>Updated ${day(data.generated_at)}. Tap a square for details.</p>`;
  }

  function popupHtml(c) {
    const title = M.MODES.results.find(([kind]) => kind === M.resultOf(c))[1];
    const row = (k, v) => `<div class="popup-row"><span>${k}</span><span>${v}</span></div>`;
    return `<div class="popup-title">${title}</div>${row("Pings here", c.count)}${c.snr == null ? "" : row("Average signal (SNR)", `${c.snr} dB`)}${c.seen ? row("Best result on", day(c.seen)) : ""}${row("Our estimate", M.estimateText(c.predicted))}`;
  }

  // Planning and simulating use map clicks to place things.
  const clickIsFree = () => !document.querySelector(".plan-mode-btn.active") && !document.querySelector("#sim-panel:not(.hidden)");

  map.on("click", (e) => {
    if (mode === "off" || !data || !clickIsFree()) return;
    const c = byKey.get(`${Math.floor(e.latlng.lat / data.grid.lat)}_${Math.floor(e.latlng.lng / data.grid.lon)}`);
    if (c) L.popup().setLatLng(e.latlng).setContent(popupHtml(c)).openOn(map);
  });

  const control = L.control({ position: "topright" });
  control.onAdd = function () {
    const div = L.DomUtil.create("div", "measured-control");
    div.innerHTML = window.HopReachMapControls.collapsibleHtml("Measured on the ground",
      `<select id="measured-select" aria-label="Measured on the ground"><option value="off">Off</option><option value="results">What people measured</option><option value="compare">Where the estimate is wrong</option></select><div id="measured-key"></div>`, "measured");
    L.DomEvent.disableClickPropagation(div);
    L.DomEvent.disableScrollPropagation(div);
    window.HopReachMapControls.wireCollapsible(div);
    div.querySelector("select").addEventListener("change", (e) => setMode(e.target.value));
    return div;
  };
  control.addTo(map);

  map.on("simulatedeclutter", (e) => {
    if (!e.on || mode === "off") return;
    document.getElementById("measured-select").value = "off";
    setMode("off");
  });
})();
