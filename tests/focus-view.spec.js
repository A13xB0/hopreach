// @ts-check
const { test, expect } = require("@playwright/test");
const { gotoReady } = require("./helpers");

// Needs real repeater data and terrain tiles: skips when there are none.
test.beforeEach(async ({ page }) => {
  await gotoReady(page, "/", { flat: true });
});

// Opens the first repeater's popup; returns its name, or null with no repeaters.
async function openFirstPopup(page) {
  return page.evaluate(() => {
    const { H, T } = window.HopPage, r = H.shown[0];
    if (!r) return null;
    H.map.jumpTo({ center: [r.lon, r.lat], zoom: 8 });
    T.marker(r.key).openPopup();
    return r.name;
  });
}

const container = (page) => page.locator("#map");
// Pictures drawn over the map: the planner's and this view's.
const pictures = (page) => page.evaluate(() => {
  const { map } = window.HopPage.H, { layers, sources } = map.getStyle();
  return layers.filter((l) => sources[l.source]?.type === "image" && map.getPaintProperty(l.id, "raster-opacity") !== 0).length;
});

test("a repeater's coverage shows on its own, and Show all puts the map back", async ({ page }) => {
  test.setTimeout(240_000); // one full computation, slower on CI runners
  const name = await openFirstPopup(page);
  test.skip(!name, "no repeaters");

  await page.locator(".popup-focus").dispatchEvent("click"); // the popup may still be panning into view
  const bar = page.locator(".focus-bar");
  await expect(bar).toContainText(`Preview estimate: ${name} only`);
  await expect(container(page)).toHaveClass(/focus-active/);

  // Finished either way, then it must have drawn (a failure shows its reason here).
  const status = bar.locator(".focus-bar-status");
  await expect(status).not.toHaveText(/^(Loading|Computing)/, { timeout: 180_000 });
  await expect(status).toHaveText("computed in your browser, at preview detail");
  await expect.poll(() => pictures(page)).toBeGreaterThan(0);
  // The main coverage is out of the way.
  expect(await page.evaluate(() => window.HopPage.H.reachShown())).toBe(false);

  // A Map detail change that leaves the marker where it is keeps the result.
  await page.evaluate(() => {
    const select = document.getElementById("tier");
    if (select) select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect(bar).toHaveClass(/ok/);
  await expect.poll(() => pictures(page)).toBeGreaterThan(0);

  await page.click(".focus-bar-close");
  await expect(bar).toHaveCount(0);
  await expect(container(page)).not.toHaveClass(/focus-active/);
  await expect.poll(() => pictures(page)).toBe(0);
  expect(await page.evaluate(() => window.HopPage.H.reachShown())).toBe(true);
});

test("Esc ends the view, but not while typing or under an open popup", async ({ page }) => {
  const name = await openFirstPopup(page);
  test.skip(!name, "no repeaters");
  await page.locator(".popup-focus").dispatchEvent("click"); // the popup may still be panning into view
  const bar = page.locator(".focus-bar");
  await expect(bar).toBeVisible();

  await page.evaluate(() => {
    const input = document.createElement("input");
    input.id = "focus-test-input";
    document.body.append(input);
    input.focus();
  });
  await page.keyboard.press("Escape");
  await expect(bar).toBeVisible();

  // With a popup open and the map focused (as after clicking a marker), the
  // first Esc closes the popup; the next one ends the view.
  await page.evaluate(() => document.getElementById("focus-test-input").remove());
  await openFirstPopup(page);
  await container(page).focus();
  await page.keyboard.press("Escape");
  await expect(page.locator(".tool-popup")).toHaveCount(0);
  await expect(bar).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(bar).toHaveCount(0);
});

test("Simulate ends the view, and it can't start while Simulate is open", async ({ page }) => {
  const name = await openFirstPopup(page);
  test.skip(!name, "no repeaters");
  await page.locator(".popup-focus").dispatchEvent("click"); // the popup may still be panning into view
  await expect(page.locator(".focus-bar")).toBeVisible();
  await page.click("#sim-toggle");
  await expect(page.locator(".focus-bar")).toHaveCount(0);
  await expect(container(page)).not.toHaveClass(/focus-active/);

  await openFirstPopup(page);
  const button = page.locator(".popup-focus").last(); // the previous popup may still be fading out
  await expect(button).toBeHidden();
  await button.dispatchEvent("click");
  await expect(page.locator(".focus-bar")).toHaveCount(0);
});

test("terrain tiles that fail to load are reported, not drawn as complete", async ({ page }) => {
  test.setTimeout(300_000); // two full computations
  // Fail every other tile column with a server error (not a 404, which is sea).
  await page.route("**/dem-tiles/**", (route) => {
    const x = Number(route.request().url().split("/").slice(-2)[0]);
    return x % 2 ? route.fulfill({ status: 500 }) : route.continue();
  });
  const name = await openFirstPopup(page);
  test.skip(!name, "no repeaters");
  await page.locator(".popup-focus").dispatchEvent("click"); // the popup may still be panning into view
  const status = page.locator(".focus-bar-status");
  await expect(status).toContainText("terrain tile(s) failed to load", { timeout: 180_000 });
  await expect(page.locator(".focus-bar")).not.toHaveClass(/ok/);

  // Once the tiles are back, the same button retries.
  await page.unroute("**/dem-tiles/**");
  await openFirstPopup(page);
  await page.locator(".popup-focus").last().dispatchEvent("click");
  await expect(status).toHaveText("computed in your browser, at preview detail", { timeout: 180_000 });
});
