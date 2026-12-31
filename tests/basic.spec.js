// @ts-check
const { test, expect } = require("@playwright/test");
const { gotoReady } = require("./helpers");

// A new deployment may have no data yet, and the page is meant to cope. The
// browser still logs the 404s; anything else fails the test.
const EXPECTED_STARTUP_RACE_ERRORS = [/HTTP 404/, /Failed to load resource/];

test("site loads, map renders, WASM ready, no unexpected console errors", async ({ page }) => {
  const errors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(err.message));

  await gotoReady(page);
  await expect(page).toHaveTitle(/./); // non-empty; the site's own configured title, not hardcoded here
  await expect(page.locator("#map")).toBeVisible();
  await expect(page.locator("#map canvas")).toBeVisible();

  const unexpected = errors.filter((e) => !EXPECTED_STARTUP_RACE_ERRORS.some((pattern) => pattern.test(e)));
  expect(unexpected, `unexpected console/page errors:\n${unexpected.join("\n")}`).toEqual([]);
});

test("progress.json is well-formed JSON with a known stage", async ({ page, request }) => {
  await page.goto("/");
  const resp = await request.get("/data/progress.json");
  expect(resp.ok()).toBeTruthy();
  const body = await resp.json();
  expect(typeof body.stage).toBe("string");
  expect(body.stage.length).toBeGreaterThan(0);
});

// The one test in this suite that genuinely depends on the container's
// background fetch reaching a live, third-party CoreScope instance over
// the real network — kept isolated from every other test (which have no
// actual need for real data, see helpers.js) so a slow/unreachable
// CoreScope from a given CI environment fails only this one check, not the
// whole suite.

test("repeater counts fill in from real data", async ({ page }) => {
  test.slow();
  await gotoReady(page);
  await expect
    .poll(async () => {
      if (await page.locator("#new-map").isVisible()) await page.reload();
      return page.locator('#stat [data-s="active"]').count();
    }, { timeout: 120_000 })
    .toBe(1);
});

test("picking a scope leaves only its repeaters, and Clear brings the rest back", async ({ page }) => {
  await gotoReady(page);
  const boxes = page.locator("#scopes input"), shown = () => page.evaluate(() => window.HopPage.H.shown.length);
  test.skip((await boxes.count()) === 0, "no repeaters on this instance yet");
  const names = await boxes.evaluateAll((els) => els.map((el) => el.dataset.scope));
  for (const n of names) expect(n === "unscoped" || /^#/.test(n), `unexpected scope ${n}`).toBeTruthy();

  const all = await shown();
  await boxes.last().check();
  await expect.poll(shown).toBeLessThan(all);
  await page.click("#clear");
  await expect.poll(shown).toBe(all);
  await expect(boxes.last()).not.toBeChecked();
});

test("the scopes stay away when the source can't list them all", async ({ page }) => {
  await page.route("**/mesh-api/api/source", (route) => route.fulfill({ json: { capabilities: { scope_catalog: false } } }));
  await gotoReady(page);
  await expect(page.locator("#stat input").first()).toBeVisible();
  await expect(page.locator("#scopes")).toBeHidden();
});

test("a scope with its own coverage swaps it in for the whole map's", async ({ page }) => {
  await gotoReady(page);
  const name = await page.evaluate(() => Object.keys(window.HopPage.H.data.meta.scope_coverage)[0]);
  test.skip(!name, "no scope has its own coverage on this instance");
  const same = () => page.evaluate(() => (window.wasField === window.HopPage.H.field));
  await page.evaluate(() => { window.wasField = window.HopPage.H.field; });
  await page.check(`#scopes [data-scope="${name}"]`);
  await expect.poll(same).toBe(false);
});

test("the coverage tick and the planner's stay in step", async ({ page }) => {
  await gotoReady(page);
  const shown = () => page.evaluate(() => window.MCCoverageMap.isCoverageVisible());
  expect(await shown()).toBe(true);
  await page.click("#plan-toggle");
  await page.uncheck("#plan-toggle-coverage");
  await expect.poll(shown).toBe(false);
  await page.check("#plan-toggle-coverage");
  await expect.poll(shown).toBe(true);
});

test("map detail starts on the best there is, and remembers a change", async ({ page }) => {
  await gotoReady(page);
  const detail = page.locator("#tier"), options = await detail.locator("option").evaluateAll((els) => els.map((el) => el.value));
  test.skip(options.length < 2, "this instance has fewer than two kinds of coverage");
  await expect(detail).toHaveValue(options[0]);
  await detail.selectOption(options.at(-1));
  await page.reload();
  await gotoReady(page);
  await expect(detail).toHaveValue(options.at(-1));
});

test("the 3D button tilts the map and back, and it always opens flat", async ({ page }) => {
  await gotoReady(page);
  const pitch = () => page.evaluate(() => Math.round(window.HopPage.H.map.getPitch()));
  await page.click("#three");
  await expect(page.locator("#three")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(pitch).toBeGreaterThan(20);
  await page.click("#three");
  await expect.poll(pitch).toBe(0);
  await page.click("#three");
  await gotoReady(page);
  expect(await pitch()).toBe(0);
});

test("without WebGL the page says so instead of staying blank", async ({ page }) => {
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  await page.goto("/");
  await expect(page.locator("#error-banner")).toBeVisible();
  await expect(page.locator("#error-banner")).toContainText(/\w/);
});

// Regression test for a real bug found from live phone screenshots:
// #map-tools docks bottom-left and the panels used to dock right at up to
// 92vw, so on a phone a panel's left edge sat ON TOP of the toolbar —
// same z-index, later in DOM order, so the panel won. The toolbar stayed
// visibly on screen but every tap on it hit whatever panel content was
// underneath, confirmed via elementFromPoint at a button's own centre
// landing on an unrelated button inside the panel.
//
// The phone layout removes the overlap rather than working around it: the
// panels are bottom SHEETS and #map-tools is the full-width tab bar
// directly beneath them, so the two stack. The invariant worth pinning
// down is therefore the one the bug actually violated — a tap on a tab
// bar button reaches that button — not the old workaround of hiding the
// bar, which cost the phone layout its navigation.
test("the tab bar stays tappable, not swallowed by an open sheet, on a narrow viewport", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/");
  await expect(page.locator("#map-tools")).toBeVisible();

  for (const [openId, panelId, closeId] of [
    ["#sim-toggle", "#sim-panel", "#sim-panel-close"],
    ["#plan-toggle", "#plan-panel", "#plan-panel-close"],
  ]) {
    await page.click(openId);
    await expect(page.locator(panelId)).toBeVisible();
    // The nav stays put while a sheet is open — that's the whole point of
    // a tab bar.
    await expect(page.locator("#map-tools")).toBeVisible();

    // The sheet must sit entirely ABOVE the bar, never across it.
    const stacked = await page.evaluate((sel) => {
      const sheet = document.querySelector(sel).getBoundingClientRect();
      const bar = document.querySelector("#map-tools").getBoundingClientRect();
      return { overlaps: sheet.bottom > bar.top + 1, barTop: bar.top, sheetBottom: sheet.bottom };
    }, panelId);
    expect(stacked.overlaps, `sheet ${panelId} overlaps the tab bar: ${JSON.stringify(stacked)}`).toBe(false);

    // And the original bug directly: hit-testing each button's own centre
    // must return that button, not something inside the sheet.
    const misrouted = await page.evaluate(() => {
      const bad = [];
      document.querySelectorAll("#map-tools button").forEach((btn) => {
        if (btn.offsetParent === null) return; // not shown at this width
        const r = btn.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (!hit || hit.closest("#map-tools") === null) bad.push(btn.id);
      });
      return bad;
    });
    expect(misrouted, `taps on these tab bar buttons land elsewhere: ${misrouted.join(", ")}`).toEqual([]);

    await page.click(closeId);
    await expect(page.locator(panelId)).toBeHidden();
  }

  // Desktop must be completely unaffected — there the toolbar is still the
  // floating bottom-left cluster and the panels are still right-docked
  // sidebars, which coexist without overlapping at all.
  await page.setViewportSize({ width: 1500, height: 900 });
  await page.click("#sim-toggle");
  await expect(page.locator("#sim-panel")).toBeVisible();
  await expect(page.locator("#map-tools")).toBeVisible();
});

test("on a phone the controls are behind the Map tab", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoReady(page);
  await expect(page.locator("#stack")).toBeHidden();
  await page.click("#map-options-toggle");
  await expect(page.locator("#stack")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.click("#map-options-toggle");
  await expect(page.locator("#stack")).toBeHidden();
  await page.setViewportSize({ width: 1500, height: 900 });
  await expect(page.locator("#stack")).toBeVisible();
});

test("says so when the map library doesn't download", async ({ page }) => {
  await page.route("**/maplibre-gl.js", (r) => r.abort());
  await page.goto("/");
  await expect(page.locator("#error-banner")).toContainText("didn't download");
});

test("opens flat on the whole area, centred beside the panel", async ({ page }) => {
  await gotoReady(page);
  const at = await page.evaluate(() => {
    const { map, shown, tilt, cfg } = window.HopPage.H,
      { width, height, right } = map.getContainer().getBoundingClientRect(),
      free = width - (right - document.querySelector(".stack").getBoundingClientRect().left),
      ends = cfg.mapArea ? [[cfg.mapArea[1], cfg.mapArea[0]], [cfg.mapArea[3], cfg.mapArea[2]]].map((p) => map.project(p)) : null,
      on = shown.map((r) => map.project([r.lon, r.lat])).filter((p) => p.x > 0 && p.y > 0 && p.x < free && p.y < height);
    return { tilt, pitch: map.getPitch(), seen: shown.length ? on.length / shown.length : 1, off: ends && [(ends[0].x + ends[1].x - free) / 2, (ends[0].y + ends[1].y - height) / 2] };
  });
  expect(at.tilt).toBe(false);
  expect(at.pitch).toBe(0);
  expect(at.seen).toBeGreaterThan(0.98);
  for (const px of at.off || []) expect(Math.abs(px)).toBeLessThan(15);
});

test("dragging with the right button tilts the map and turns 3D on", async ({ page }) => {
  await gotoReady(page);
  await expect(page.locator("#three")).toHaveAttribute("aria-pressed", "false");
  await page.mouse.move(500, 450);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(500, 330, { steps: 8 });
  await page.mouse.up({ button: "right" });
  await expect(page.locator("#three")).toHaveAttribute("aria-pressed", "true");
  const { pitch, ground } = await page.evaluate(() => ({ pitch: window.HopPage.H.map.getPitch(), ground: !!window.HopPage.H.map.getTerrain() }));
  expect(pitch).toBeGreaterThan(10);
  expect(ground).toBe(true);
});
