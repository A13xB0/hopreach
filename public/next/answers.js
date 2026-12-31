// Answers about the ground between two places: the list, the skyline under the
// map, and the path in the air above it.
(function (root) {
  "use strict";
  function create({ $, s, map, R, look, esc, small, calm, tall }) {
    const beam = HopBeam.create(map, () => (s.tilt ? tall : 0));
    const along = new maplibregl.Marker({ element: Object.assign(document.createElement("div"), { className: "along" }) });
    let shown = null, list = [], me = "You";
    const bars = (m) => `<span class="bars" aria-hidden="true">${[0, 5, 10].map((n) => `<u${m >= n ? ' class="f"' : ""}></u>`).join("")}</span>`;
    const listing = (rows, first = true) => `<ul class="who">${rows.map((r, i) => `<li><button data-i="${i}" aria-pressed="${first && !i}"><b>${esc(r.name)}</b><i>${R.far(r.km)}</i><small>${bars(r.margin)}${r.word}. ${esc(R.why(r.slice, r.margin))}</small></button></li>`).join("")}</ul>`;

    function hush() { shown = null; beam.set([]); $("sky").hidden = true; along.remove(); map.resize(); }
    function draw() {
      if (!shown) return;
      $("sky").hidden = false; map.resize();
      HopSkyline.draw($("slice"), shown.slice, shown.names, (p) => (p ? along.setLngLat([p.lon, p.lat]).addTo(map) : along.remove()));
      const c = look(); beam.set(HopBeam.fromSlice(shown.slice, { clear: c.beam, blocked: c.blocked, edge: c.edging }));
    }
    // Looks across the path from the side, so the hills in it can be seen.
    function frame({ a, b }) {
      const heading = (Math.atan2((b.lon - a.lon) * Math.cos((a.lat * Math.PI) / 180), b.lat - a.lat) * 180) / Math.PI, side = ((heading - 90 + 540) % 360) - 180, turn = Math.abs(side) > 90 ? side - 180 * Math.sign(side) : side;
      map.fitBounds([[Math.min(a.lon, b.lon), Math.min(a.lat, b.lat)], [Math.max(a.lon, b.lon), Math.max(a.lat, b.lat)]], { padding: small.matches ? 40 : 110, maxZoom: 13, pitch: s.tilt ? 58 : 0, bearing: s.tilt ? turn : 0, duration: calm ? 0 : 1500 });
    }
    function show(slice, margin, names, move) { slice.works = margin >= 0; shown = { slice, names }; draw(); if (move) frame(slice); }
    function offer(rows, name) { list = rows; me = name; }
    function choose(i, move) {
      document.querySelectorAll("#answer .who [data-i]").forEach((b, n) => b.setAttribute("aria-pressed", n === i));
      show(list[i].slice, list[i].margin, [me, list[i].name], move);
    }
    $("answer").addEventListener("click", (e) => { const b = e.target.closest("[data-i]"); if (b) choose(+b.dataset.i, true); });
    addEventListener("resize", draw);
    return { layer: beam.layer, listing, hush, draw, show, offer, choose };
  }
  root.HopAnswers = { create };
})(self);
