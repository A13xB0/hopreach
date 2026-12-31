// Phone layout: the planner and simulator as sheets you drag up and down, and
// the room the buttons and replay bar take at the bottom of the map.
(function (root) {
  "use strict";
  const NARROW_VIEWPORT_PX = 700,
    isNarrow = () => window.innerWidth <= NARROW_VIEWPORT_PX;

  const mapToolsEl = document.getElementById("map-tools");
  const mapWrapEl = document.getElementById("map-wrap");
  const transportEl = document.getElementById("sim-transport");
  function syncBottomClearances() {
    if (!mapToolsEl || !mapWrapEl) return;
    const gapPx = 12; // matches #map-tools' own 0.75rem bottom offset
    const transportH = transportEl ? transportEl.getBoundingClientRect().height : 0;
    const toolsH = mapToolsEl.getBoundingClientRect().height;
    mapWrapEl.style.setProperty("--transport-clearance", `${Math.round(transportH)}px`);
    mapWrapEl.style.setProperty("--map-tools-clearance", `${Math.round(transportH + toolsH + gapPx * 2)}px`);
    mapWrapEl.style.setProperty("--tools-h", `${Math.round(toolsH)}px`);
  }

  // Dragging down stops at the title strip. It never closes the panel, which
  // would stop a running replay.
  const SHEET_PEEK_PX = 68; // grabber + the sticky title row
  const SHEET_SNAP_FRACTIONS = [0.45, 0.88];
  const TAP_SLOP_PX = 6;

  function initBottomSheet(panelId) {
    const panel = document.getElementById(panelId);
    if (!panel) return;
    const grab = panel.querySelector(".panel-grab");
    if (!grab) return;

    let startY = 0;
    let startH = 0;
    let moved = 0;
    let dragging = false;

    const availableH = () =>
      mapWrapEl.getBoundingClientRect().height -
      (parseFloat(getComputedStyle(mapWrapEl).getPropertyValue("--tools-h")) || 0) -
      (parseFloat(getComputedStyle(mapWrapEl).getPropertyValue("--transport-clearance")) || 0);

    // Ascending, so "the next one up" is just the following entry.
    const snapPoints = () => [SHEET_PEEK_PX, ...SHEET_SNAP_FRACTIONS.map((f) => Math.round(availableH() * f))];

    const setHeight = (px) => {
      panel.style.setProperty("--sheet-h", `${Math.round(px)}px`);
      // Minimised, the body would still be scrollable behind a 68px window,
      // so the title strip could be scrolled away leaving an unlabelled
      // stub with no way back. Clipping it keeps the strip stable.
      panel.classList.toggle("sheet-minimised", Math.round(px) <= SHEET_PEEK_PX + 1);
    };

    // Exposed so the header's own minimise button drives the same state as
    // the drag, rather than a second, subtly different notion of "small".
    panel.__hopreachSheet = {
      minimise: () => setHeight(SHEET_PEEK_PX),
      restore: () => setHeight(snapPoints()[1]),
      isMinimised: () => panel.classList.contains("sheet-minimised"),
    };

    grab.addEventListener("pointerdown", (e) => {
      if (!isNarrow()) return;
      dragging = true;
      moved = 0;
      startY = e.clientY;
      startH = panel.getBoundingClientRect().height;
      grab.classList.add("dragging");
      grab.setPointerCapture(e.pointerId);
    });

    grab.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const dy = e.clientY - startY;
      moved = Math.max(moved, Math.abs(dy));
      const avail = availableH();
      // Floors at the peek height rather than 0 — see SHEET_PEEK_PX.
      const h = Math.max(SHEET_PEEK_PX, Math.min(avail, startH - dy));
      setHeight(h);
    });

    const endDrag = (e) => {
      if (!dragging) return;
      dragging = false;
      grab.classList.remove("dragging");
      if (e && e.pointerId !== undefined && grab.hasPointerCapture(e.pointerId)) {
        grab.releasePointerCapture(e.pointerId);
      }
      const h = panel.getBoundingClientRect().height;
      const points = snapPoints();

      if (moved <= TAP_SLOP_PX) {
        // Treated as a tap: step up to the next height, wrapping back round
        // to minimised from the tallest. One repeatable gesture cycles the
        // whole range without needing an accurate drag.
        const next = points.find((p) => p > h + 1);
        setHeight(next === undefined ? points[0] : next);
        return;
      }
      setHeight(points.reduce((best, p) => (Math.abs(p - h) < Math.abs(best - h) ? p : best)));
    };
    grab.addEventListener("pointerup", endDrag);
    grab.addEventListener("pointercancel", endDrag);
  }

  function attach() {
    // simulator.js calls this when its replay bar comes or goes.
    root.HopReachSyncBottomClearances = syncBottomClearances;
    const watch = new ResizeObserver(syncBottomClearances);
    watch.observe(mapToolsEl);
    watch.observe(transportEl);
    syncBottomClearances();

    for (const id of ["plan-panel", "sim-panel"]) initBottomSheet(id);
    for (const btn of document.querySelectorAll(".panel-minimise")) {
      btn.addEventListener("click", () => {
        const sheet = btn.closest("#plan-panel, #sim-panel").__hopreachSheet,
          small = sheet.isMinimised();
        small ? sheet.restore() : sheet.minimise();
        btn.textContent = small ? "▾" : "▴";
        btn.setAttribute("aria-label", small ? "Minimise to watch the map" : "Expand the panel");
      });
    }
    addEventListener("resize", () => {
      if (isNarrow()) return;
      for (const id of ["plan-panel", "sim-panel"]) document.getElementById(id).style.removeProperty("--sheet-h");
    });
  }
  root.HopSheet = { attach };
})(self);
