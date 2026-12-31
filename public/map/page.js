// Starts the page once the data is in: joins the map to the planner, the
// simulator and the controls.
(async (root) => {
  "use strict";
  const { H, T } = root.HopPage,
    { $, map } = H,
    rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255),
    { DOT } = root.HopFilters,
    INK = Object.fromEntries(Object.entries(DOT).map(([k, v]) => [k, rgb(v)]));

  // --- pins, and lines through the air ---
  const pin = (r) => ({ id: r.key, lat: r.lat, lon: r.lon, rgb: INK[r.status] || INK.silent, head: true, r });
  // The planner's own markers bring their heads and only need sticks.
  const sticks = () => T.map.standing().map((p) => ({ id: `${p.lat},${p.lng}`, lat: p.lat, lon: p.lng }));
  // A neighbour whose own pin is hidden still gets one.
  function ends() {
    const have = new Set(H.shown.map((r) => `${r.lat},${r.lon}`));
    return T.map.ink
      .ends()
      .map((p) => ({ lat: p.getLatLng().lat, lon: p.getLatLng().lng, rgb: rgb(p.options.fillColor), head: true }))
      .filter((p) => !have.has(`${p.lat},${p.lon}`))
      .map((p) => ({ ...p, id: `end ${p.lat},${p.lon}` }));
  }
  const pins = (H.pins = root.HopPins.create(map, {
    tilted: () => H.tilt,
    things: () => [...H.shown.map(pin), ...sticks(), ...ends()],
    after: () => T.map.settleAll(),
  }));
  H.repeaterAt = (e) => pins.at(e.point)?.r;
  const air = root.HopAir.create(map, () => (H.tilt ? H.exag : 0), root.HopBeam, root.HopHills.over, pins.lift);
  H.dress(() => {
    map.addLayer(air.layer);
    map.addLayer(pins.layer);
  });
  T.map.ink.airborne = () => H.tilt;
  T.map.ink.air = (lines) => air.set("tools", lines);
  T.map.rise = (p) => pins.rise({ lat: p.lat, lon: p.lng });

  root.HopSheet.attach();
  const side = root.HopSideview.attach(H);
  root.HopBasemap.attach(H, {
    onHills: () => {
      air.redraw();
      side.redraw();
    },
  });

  // --- the data ---
  H.data = await root.HopData.load(H.cfg);
  const filters = root.HopFilters.attach(H, T),
    found = root.HopFound.attach(H),
    card = root.HopPlacedCard.attach(H, T, { side: side.show, air });
  filters.onChange(() => card.refresh());
  root.HopProgress.attach(H);
  if ($("version-tag") && H.data.meta.version) $("version-tag").textContent = H.data.meta.version;
  if (!new URLSearchParams(location.search).has("plan")) H.showMost(H.data.cells.length ? H.data.cells : H.shown);

  // --- buttons ---
  $("three").setAttribute("aria-pressed", H.tilt);
  $("three").onclick = () => {
    H.setTilt(!H.tilt);
    $("three").setAttribute("aria-pressed", H.tilt);
    T.map.ink.touch();
    card.tilted();
    side.redraw();
  };
  const flips = (button, name) => {
    $(button).onclick = () => $(button).classList.toggle("active", $("app").classList.toggle(name));
  };
  flips("map-declutter-toggle", "bare");
  flips("map-options-toggle", "options");
  let asked = 0;
  $("links").onchange = async (e) => {
    const mine = ++asked;
    $("links-note").textContent = e.target.checked ? "Loading" : "";
    await root.HopReachPlanner.setShowAllRealNeighbors(e.target.checked);
    if (mine === asked) $("links-note").textContent = "";
  };

  // --- clicks on the map ---
  const open = (id) => !$(id).classList.contains("hidden"),
    busy = () => open("plan-panel") || open("sim-panel"),
    pinning = () => $("companion-pin-toggle").classList.contains("active");
  // The last hop of a line-of-sight check, seen from the side.
  function hop() {
    const c = T.chain();
    if (root.PlanState.mode !== "los" || c.length < 2) return side.show(null);
    const [from, to] = c.slice(-2);
    return side.show({ from, to, heights: [from, to].map((p) => Math.round(p.antennaHeightM ?? H.mast)) });
  }
  map.on("click", (e) => {
    if (busy() || pinning()) {
      T.click(e);
      if (root.PlanState.mode === "los") hop();
      return;
    }
    const r = H.repeaterAt(e);
    if (r) T.marker(r.key)?.fire("click", {});
    else found.open({ lat: e.lngLat.lat, lon: e.lngLat.lng });
  });
  document.addEventListener("click", (e) => {
    if (!e.target.closest(".plan-mode-btn,#plan-los-clear,#plan-panel-close")) return;
    card.closed();
    setTimeout(hop);
  });
  let was = false;
  function panels() {
    const now = busy();
    if (now === was) return;
    was = now;
    $("app").classList.toggle("busy", now);
    if (!now) {
      side.show(null);
      card.closed();
    }
    card.refresh();
    found.close();
  }
  new MutationObserver(panels).observe($("map-wrap"), { subtree: true, attributes: true, attributeFilter: ["class"] });
  panels(); // a shared plan may have opened one already

  function planHere(p) {
    if (!open("plan-panel")) $("plan-toggle").click();
    const add = document.querySelector("[data-mode=add-repeater]");
    if (root.PlanState.mode !== "add-repeater") add.click();
    T.map.fire("click", { latlng: { lat: p.lat, lng: p.lon } });
    add.click();
  }
  root.HopMenu.attach(map, {
    esc: H.esc,
    place: (e) => {
      const r = H.repeaterAt(e);
      return r ? { lat: r.lat, lon: r.lon, name: r.name } : { lat: e.lngLat.lat, lon: e.lngLat.lng };
    },
    actions: (p) => [
      ["Plan a repeater here", () => planHere(p)],
      ["Copy location", () => navigator.clipboard?.writeText(`${p.lat.toFixed(6)}, ${p.lon.toFixed(6)}`)],
    ],
  });
  root.HopPage.ready = true;
})(self);
