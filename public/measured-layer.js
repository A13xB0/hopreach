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
  let heard = { repeaters: [], squares: {} }; // which repeaters heard a square, where we know
  let only = null; // a repeater's key: show just the squares it heard
  const groups = new Map(); // "mode/size" -> grouped squares

  const card = window.HopReachMeasuredCard.init({ map, cfg, repeaters: () => activeRepeaters(), onToggle: (open) => layer.setOpacity(open ? 0.35 : 1) });

  function activeRepeaters() {
    const all = window.MapState.currentGeojson ? window.MapState.currentGeojson.features : [];
    return all.filter((f) => f.properties.status === "active").map((f) => ({ name: f.properties.name, lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] }));
  }
  const heardBy = (c) => (heard.squares[`${c.row}_${c.col}`] || []).map((i) => heard.repeaters[i]);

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
    const key = `${mode}/${size}/${only}`;
    if (!groups.has(key)) groups.set(key, M.group(only ? data.cells.filter((c) => heardBy(c).some((r) => r.key === only)) : data.cells, size, mode));
    return groups.get(key);
  }

  function load() {
    if (!loading) {
      const get = (name) => fetch(`data/${name}?t=${Math.floor(Date.now() / 900000)}`).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))));
      loading = Promise.all([get("measured.json"), get("heard.json").catch(() => null)])
        .then(([json, who]) => {
          if (who) heard = { squares: who.squares, repeaters: who.repeaters.map(([key, name, lat, lon]) => ({ key, name, lat, lon })) };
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
      card.close();
      only = null;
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

  function showKey(message, about) {
    const el = document.getElementById("measured-key");
    if (!el) return;
    if (message || mode === "off") {
      el.textContent = message || "";
      return;
    }
    const rows = M.MODES[mode].map(([kind, label]) => `<div class="measured-row"><i style="background:${M.COLOURS[kind]}"></i>${label}</div>`).join("");
    el.innerHTML = `${rows}<p>Fainter squares had fewer than 3 pings. Blank means nobody has measured there, not that there's no coverage.</p><p>Updated ${day(data.generated_at)}. Click a square to see which repeaters heard it, or a repeater to see its squares.</p>`;
    if (about) el.lastElementChild.textContent = about;
  }

  // Planning and simulating use map clicks to place things.
  const clickIsFree = () => !document.querySelector(".plan-mode-btn.active") && !document.querySelector("#sim-panel:not(.hidden)");

  map.on("click", (e) => {
    if (mode === "off" || !data || !clickIsFree()) return;
    const c = byKey.get(`${Math.floor(e.latlng.lat / data.grid.lat)}_${Math.floor(e.latlng.lng / data.grid.lon)}`);
    if (c) card.open(c, data.grid, heardBy(c));
    else card.close();
  });

  // A repeater's popup narrows the squares to the ones it heard.
  map.on("popupopen", (e) => {
    const button = e.popup.getElement() && e.popup.getElement().querySelector(".popup-focus");
    if (mode === "off" || !data || !button) return;
    const key = button.dataset.pubkey.toLowerCase();
    const n = data.cells.filter((c) => heardBy(c).some((r) => r.key === key)).length;
    card.close();
    if (n) { only = key; layer.redraw(); }
    showKey(null, n ? `Showing the ${n} square${n === 1 ? "" : "s"} we know ${button.dataset.name} heard. Close its box to see them all.` : `We have no record of ${button.dataset.name} hearing a measured square.`);
  });
  map.on("popupclose", () => {
    if (mode === "off" || !data) return;
    showKey();
    if (!only) return;
    only = null;
    if (map.hasLayer(layer)) layer.redraw();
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
