// The menu for one spot: right-click, or a long press on a phone.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(root);
  else root.HopMenu = factory(root);
})(typeof self !== "undefined" ? self : this, function (root) {
  "use strict";
  const PRESS_MS = 550,
    SLIP = 8; // how long a press is, and how far a finger may drift
  const spot = (p) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;
  const links = (p, facing = 0) => [
    ["Open in Google Maps", `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(spot(p))}`],
    [
      "Open in Street View",
      `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${encodeURIComponent(spot(p))}&heading=${Math.round(facing)}`,
    ],
  ];

  // place(e) names what was pressed: { lat, lon, name }. actions(p) lists more
  // entries as [text, what to do].
  function attach(map, { place, actions, esc }) {
    const box = Object.assign(document.createElement("div"), { className: "spot-menu", hidden: true });
    box.setAttribute("role", "menu");
    map.getContainer().append(box);
    const close = () => {
      box.hidden = true;
    };
    function open(e) {
      const p = place(e),
        more = actions(p);
      box.innerHTML = `<b>${esc(p.name || `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`)}</b>${links(p, map.getBearing())
        .map(([t, u]) => `<a role="menuitem" target="_blank" rel="noopener noreferrer" href="${esc(u)}">${t}</a>`)
        .join("")}${more.map(([t], i) => `<button role="menuitem" data-i="${i}">${t}</button>`).join("")}`;
      box.hidden = false;
      const c = map.getContainer();
      box.style.left = `${Math.max(6, Math.min(e.point.x, c.clientWidth - box.offsetWidth - 6))}px`;
      box.style.top = `${Math.max(6, Math.min(e.point.y, c.clientHeight - box.offsetHeight - 6))}px`;
      box.onclick = (ev) => {
        ev.stopPropagation();
        const b = ev.target.closest("[data-i]");
        if (b) more[b.dataset.i][1]();
        if (b || ev.target.closest("a")) close();
      };
      box.querySelector("a").focus({ preventScroll: true });
    }
    for (const t of ["mousedown", "touchstart", "dblclick", "wheel", "contextmenu"])
      box.addEventListener(t, (e) => e.stopPropagation());
    map.on("contextmenu", (e) => {
      e.preventDefault();
      clearTimeout(timer);
      open(e);
    });
    map.on("movestart", close);
    map.on("click", close);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") close();
    });
    document.addEventListener("mousedown", (e) => {
      if (!box.contains(e.target)) close();
    });
    // Not every phone turns a long press into a right-click.
    let timer = 0,
      from = null,
      pressed = false;
    map.on("touchstart", (e) => {
      clearTimeout(timer);
      close();
      if (e.points.length > 1) return;
      from = e.point;
      pressed = false;
      timer = setTimeout(() => {
        pressed = true;
        open(e);
      }, PRESS_MS);
    });
    // Lifting the finger would otherwise count as a click on the map.
    map.getCanvasContainer().addEventListener(
      "touchend",
      (e) => {
        if (pressed) {
          pressed = false;
          e.preventDefault();
        }
      },
      { capture: true, passive: false },
    );
    map.on("touchmove", (e) => {
      if (from && e.point.dist(from) > SLIP) clearTimeout(timer);
    });
    for (const t of ["touchend", "touchcancel"]) map.on(t, () => clearTimeout(timer));
    return { close };
  }
  return { links, attach };
});
