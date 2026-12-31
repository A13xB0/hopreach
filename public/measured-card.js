// What opens when someone clicks a measured square: a card saying what happened
// there and which repeaters heard it, with lines to them on the map. Repeaters
// we have a record of are solid; ones worked out from the hills are dashed.
(function (root) {
  "use strict";

  const M = root.HopReachMeasured;
  const RANGE_KM = 50;
  const DEM_ZOOM = 10; // as the companion pin: quick enough to click and see
  const MOST = 5;

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const day = (s) => new Date(s * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  const km = (d) => (d < 10 ? d.toFixed(1) : Math.round(d)) + " km";

  function init({ map, cfg, repeaters, onToggle }) {
    const lines = L.layerGroup();
    let card = null;
    let shown = 0; // counts openings, so a slow estimate can't land on a later square

    function close() {
      shown++;
      map.removeLayer(lines);
      if (card) card.remove();
      card = null;
      onToggle(false);
    }

    function open(cell, grid, heard) {
      close();
      const id = shown;
      const at = L.latLng((cell.row + 0.5) * grid.lat, (cell.col + 0.5) * grid.lon);
      const result = M.resultOf(cell);
      lines.clearLayers().addTo(map);
      L.rectangle([[cell.row * grid.lat, cell.col * grid.lon], [(cell.row + 1) * grid.lat, (cell.col + 1) * grid.lon]],
        { color: "#fff", weight: 2, fill: false, interactive: false }).addTo(lines);

      card = L.DomUtil.create("div", "measured-card", map.getContainer());
      L.DomEvent.disableClickPropagation(card);
      L.DomEvent.disableScrollPropagation(card);
      card.innerHTML = `
        <button type="button" class="measured-card-close" aria-label="Close">×</button>
        <div class="measured-card-title"><i style="background:${M.COLOURS[result]}"></i>${M.MODES.results.find(([k]) => k === result)[1]}</div>
        <div class="measured-card-sub">${cell.count} ping${cell.count === 1 ? "" : "s"} here${cell.seen ? `, the best on ${day(cell.seen)}` : ""}</div>
        <div class="measured-card-who"></div>
        ${cell.snr == null ? "" : `<div class="popup-row"><span>Average signal (SNR)</span><span>${cell.snr} dB</span></div>`}
        <div class="popup-row"><span>Our estimate here</span><span>${M.estimateText(cell.predicted)}</span></div>`;
      card.querySelector(".measured-card-close").addEventListener("click", close);
      onToggle(true);
      keepInView(at);

      if (heard.length) {
        show(at, withDistance(heard, at), { title: "Heard by", note: "From our own record of that ping. It covers the best ping here, not every one.", known: true });
        return;
      }
      who("<p>Working out which repeaters are likely…</p>");
      likely(at).then((list) => {
        if (id !== shown) return;
        const failed = result === "failed";
        show(at, list, {
          title: failed ? "Should have heard it" : "Most likely",
          note: `Our guess from the hills, using today's repeaters. ${failed ? "Nothing answered here." : "We have no record of which one it was."}`,
        });
      }).catch(() => { if (id === shown) who("<p>We couldn't work out which repeaters are likely.</p>"); });
    }

    // On a phone the card covers the bottom of the map.
    function keepInView(at) {
      if (window.innerWidth > 700) return;
      const y = map.latLngToContainerPoint(at).y, middle = map.getSize().y * 0.25;
      if (y > middle) map.panBy([0, y - middle]);
    }

    const who = (html) => { if (card) card.querySelector(".measured-card-who").innerHTML = html; };

    function show(at, list, { title, note, known }) {
      if (!list.length) {
        who("<p>No repeater within 50 km should reach here, going by the hills.</p>");
        return;
      }
      who(`<h4>${title}</h4><ol>${list.map((r, i) => `<li><button type="button" data-i="${i}"><span>${esc(r.name)}</span><span>${km(r.km)}</span></button></li>`).join("")}</ol><p>${note}</p>`);
      card.querySelectorAll("[data-i]").forEach((b) => b.addEventListener("click", () => {
        const r = list[b.dataset.i];
        map.fitBounds(L.latLngBounds([at, [r.lat, r.lon]]), { padding: [80, 80], maxZoom: 14 });
      }));
      const colour = known ? "#fff" : "#cbd5e1";
      list.forEach((r) => {
        L.polyline([at, [r.lat, r.lon]], { color: colour, weight: known ? 2.5 : 1.5, opacity: known ? 0.95 : 0.7, dashArray: known ? null : "5 6", interactive: false }).addTo(lines);
        L.circleMarker([r.lat, r.lon], { radius: 9, color: colour, weight: 2, fill: false, interactive: false })
          .bindTooltip(esc(r.name), { permanent: true, direction: "top", offset: [0, -8], className: "measured-name" }).addTo(lines);
      });
    }

    const withDistance = (list, at) => list.map((r) => ({ ...r, km: at.distanceTo([r.lat, r.lon]) / 1000 })).sort((a, b) => a.km - b.km);

    // The repeaters with the most signal to spare at this spot.
    async function likely(at) {
      await Propagation.ready;
      const near = withDistance(repeaters(), at).filter((r) => r.km <= RANGE_KM && r.km > 0.01);
      if (!near.length) return [];
      const reach = near[near.length - 1].km / 110, wide = reach / Math.cos((at.lat * Math.PI) / 180);
      const grid = await Terrain.buildLocalGrid(cfg.demTileURLBase, Math.min(cfg.demZoom, DEM_ZOOM),
        { south: at.lat - reach, north: at.lat + reach, west: at.lng - wide, east: at.lng + wide });
      return near
        .map((r) => ({ ...r, margin: Propagation.pathMargin(grid, cfg.propagation, r.lat, r.lon, grid.at(r.lat, r.lon) + cfg.propagation.antennaHeightM, at.lat, at.lng, r.km) }))
        .filter((r) => r.margin >= 0).sort((a, b) => b.margin - a.margin).slice(0, MOST);
    }

    document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
    return { open, close };
  }

  root.HopReachMeasuredCard = { init };
})(typeof self !== "undefined" ? self : this);
