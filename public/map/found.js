// The MeshMapper view: what people measured, which kinds show, and the card
// for the square you click.
(function (root) {
  "use strict";
  const M = root.HopReachMeasured,
    { tick, swatch } = root.HopFilters;

  function attach(H) {
    const { $, esc, data: d } = H,
      hidden = new Set(),
      squares = root.HopSquares.create(H);
    let view = "reach";
    const buttons = document.querySelectorAll("[data-v]");
    $("views").hidden = !d.hasMeasured;

    const fill = () => squares.set(d.cells.filter((c) => !hidden.has(c.result)));
    $("kinds").innerHTML = Object.keys(M.NAMES)
      .map((k) => {
        const n = d.cells.filter((c) => c.result === k).length;
        return tick(H, "data-k", k, true, swatch(M.COLOURS[k]), M.NAMES[k], n);
      })
      .join("");
    $("kinds").onchange = (e) => {
      const k = e.target.dataset.k;
      e.target.checked ? hidden.delete(k) : hidden.add(k);
      fill();
    };

    // One repeater shown on its own (focus-view.js) hides the rest.
    const alone = () => H.map.getContainer().classList.contains("focus-active"),
      reach = () => {
        H.hideReach("one repeater", alone());
        H.hideReach("tests", view === "found" && !$("under").checked);
      },
      close = () => ($("info").hidden = true);
    function show(v) {
      view = v;
      for (const b of buttons) b.setAttribute("aria-pressed", b.dataset.v === v);
      $("opt-reach").hidden = v !== "reach";
      $("opt-found").hidden = v === "reach";
      squares.show(v === "found");
      reach();
      close();
    }
    for (const b of buttons) b.onclick = () => show(b.dataset.v);
    $("under").onchange = reach;
    new MutationObserver(reach).observe(H.map.getContainer(), { attributes: true, attributeFilter: ["class"] });
    fill();

    function heardBy(c) {
      if (!d.knowsHearers) return "";
      return `<p>${c.by.length ? `Heard by ${c.by.map(esc).join(", ")}.` : "We don't know which repeater heard it."}</p>`;
    }
    // Shows the card for a square, if there's one there.
    function open(p) {
      const c = view === "found" && squares.at(p, 1);
      $("info").hidden = !c;
      if (!c) return;
      $("info").innerHTML = `<h3>${M.NAMES[c.result]}</h3>
        <p>${c.count} ${c.count === 1 ? "try" : "tries"}, last on ${H.day(c.seen * 1000)}. Our map says: ${M.estimateText(c.predicted).toLowerCase()}.</p>
        ${heardBy(c)}<button>Close</button>`;
      $("info").querySelector("button").onclick = close;
    }
    return { open, close };
  }
  root.HopFound = { attach };
})(self);
