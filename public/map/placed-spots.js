// "Better spots": higher ground near the placed repeater, scored against it.
(function (root) {
  "use strict";
  const P = root.HopPlaced;

  // at() gives the repeater the card is about, mast(r) its height, and
  // standing() the repeaters already there.
  function attach(H, { at, mast, standing }) {
    const { $, esc, cfg, map } = H;
    let spots = [],
      spotKey = "";
    // --- higher ground close by ---
    $("pc-find").onclick = async () => {
      const r = at(),
        b = $("pc-find");
      if (!r) return;
      b.disabled = true;
      $("pc-spots").innerHTML = "<li>Searching the high ground</li>";
      await new Promise((ok) => setTimeout(ok, 30));
      try {
        const km = +$("pc-km").value,
          k = `${r.lat},${r.lon}`,
          x = P.box(r, P.RANGE_KM),
          has = await H.field.load({ s: x.south, n: x.north, w: x.west, e: x.east }),
          out = await P.better(cfg, r, mast(r), km, standing(), (la, lo) => has(la, lo) !== null);
        if (!at() || `${at().lat},${at().lon}` !== k) return;
        spotKey = k;
        spots = out.spots;
        const names = spots.map((s) => H.nameOf(s));
        $("pc-spots").innerHTML = spots.length
          ? spots
              .map(
                (s, i) =>
                  `<li><button data-i="${i}"><b>${names[i] ? `Near ${esc(names[i])}, ` : ""}${Math.round(s.height)} m up</b><span>${R1(root.HopReach.kmBetween(r, s))} km ${P.direction(r, s)}. ${more(s, out.now)}, ${s.links ? H.plural(s.links, "link") : "no links"}.</span></button></li>`,
              )
              .join("")
          : `<li>Nothing clearly better within ${km} km.</li>`;
      } catch {
        $("pc-spots").innerHTML = "<li>The hills didn't load. Try again.</li>";
      } finally {
        b.disabled = false;
      }
    };
    const R1 = (km) => (km < 10 ? km.toFixed(1) : Math.round(km)),
      more = (s, now) =>
        now.adds < 2
          ? `About ${P.area(s.adds).toLowerCase()} new`
          : s.adds >= now.adds * 1.1
            ? `About ${(s.adds / now.adds).toFixed(1)} times the new ground`
            : "Less new ground";
    $("pc-spots").onclick = (e) => {
      const b = e.target.closest("button");
      if (b) {
        const s = spots[b.dataset.i];
        root.HopReachPlanner.updateRepeater(at().id, { lat: s.lat, lon: s.lon });
        map.panTo([s.lon, s.lat]);
      }
    };

    return {
      // Drops the list once the repeater has moved off the spot it was for.
      moved(r) {
        if (spotKey !== `${r.lat},${r.lon}`) $("pc-spots").innerHTML = "";
      },
    };
  }
  root.HopPlacedSpots = { attach };
})(self);
