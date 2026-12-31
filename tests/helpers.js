// @ts-check

// Waits for the page to be genuinely interactive: the map rendered and the
// WASM module (see wasm/main.go, public/wasm-bridge.js) ready — everything
// the planning tools and simulator actually need. Deliberately does NOT
// wait for real repeater data (meta.json/repeaters.geojson) to have
// loaded: that depends on the container's own background fetch reaching a
// live, third-party CoreScope instance over the real network, which can be
// meaningfully slower (or less reliable) from CI infrastructure than from
// a normal dev machine — a dependency most tests here have no actual need
// for (add-repeater/LOS/companion-pin/"load planned repeaters" are all
// client-only). Only basic.spec.js's dedicated "repeater stats populate"
// test should wait on real data, with its own generous timeout.
// `flat` leaves 3D off, which is much quicker to draw without a graphics card.
async function gotoReady(page, path = "/", { flat = false } = {}) {
  if (flat) await page.addInitScript(() => localStorage.setItem("hopreach.tilt", "off"));
  await page.goto(path);
  await page.waitForFunction(() => window.HopPage && window.HopPage.ready, null, { timeout: 60_000 });
  await page.evaluate(() => window.__hopreachWasmReadyPromise);
}

// Where a repeater near the middle of the screen is, clear of the panels, or
// null when there are none. `not` skips repeaters close to another point.
async function repeaterOnScreen(page, not = null) {
  return page.evaluate((not) => {
    const { map, shown } = window.HopPage.H, r = map.getCanvas().getBoundingClientRect();
    const mid = { x: r.width / 2.5, y: r.height / 2 };
    return shown
      .map((s) => ({ ...map.project([s.lon, s.lat]), name: s.name, key: s.key }))
      .filter((p) => p.x > 80 && p.x < r.width - 620 && p.y > 80 && p.y < r.height - 120)
      .filter((p) => !not || Math.hypot(p.x + r.x - not.x, p.y + r.y - not.y) > 60)
      .sort((a, b) => Math.hypot(a.x - (not?.x ?? mid.x), a.y - (not?.y ?? mid.y)) - Math.hypot(b.x - (not?.x ?? mid.x), b.y - (not?.y ?? mid.y)))
      .map((p) => ({ x: p.x + r.x, y: p.y + r.y, name: p.name, key: p.key }))[0] || null;
  }, not);
}

// Flat and close in, so one click means one repeater.
async function lookAtRepeaters(page, zoom = 9) {
  return page.evaluate((zoom) => {
    const { map, shown } = window.HopPage.H;
    if (!shown.length) return false;
    const by = (k) => shown.map((r) => r[k]).sort((a, b) => a - b)[shown.length >> 1];
    const near = [...shown].sort((a, b) => Math.hypot(a.lat - by("lat"), a.lon - by("lon")) - Math.hypot(b.lat - by("lat"), b.lon - by("lon")))[0];
    map.jumpTo({ center: [near.lon, near.lat], zoom, pitch: 0 });
    return true;
  }, zoom);
}

// Picks a saved plan, which sits behind "Saved plans and sharing".
async function openPlan(page, id) {
  const saved = page.locator("#plan-saved");
  if (!(await saved.evaluate((el) => el.open))) await saved.locator("summary").click();
  await page.selectOption("#plan-select", id);
}

module.exports = { gotoReady, openPlan, lookAtRepeaters, repeaterOnScreen };
