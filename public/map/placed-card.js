// The card under the planner's list: everything about the repeater you're placing.
(function (root) {
  "use strict";
  const P = root.HopPlaced,
    SHOWN = 5;
  const HTML = `<div class="pc-top"><h3 id="pc-name"></h3><p id="pc-where"></p></div><p id="pc-say" role="status"></p>
<label class="pc-mast">Mast <input type="range" id="pc-mast" min="1" max="30" step="1"><output id="pc-mast-m"></output></label>
<dl><dt>New ground</dt><dd id="pc-new"></dd><dt>All it reaches</dt><dd id="pc-all"></dd><dt>Failed tests in reach</dt><dd id="pc-fail"></dd><dt>Likely to fix</dt><dd id="pc-fix"></dd></dl><p id="pc-note"></p>
<label><input type="checkbox" id="pc-only"> Only show new ground</label>
<h4>Links</h4><ul id="pc-links"></ul>
<h4>Better spots</h4><div class="pc-find"><select id="pc-km" aria-label="How far to look"><option value="1">Within 1 km</option><option value="3" selected>Within 3 km</option><option value="5">Within 5 km</option><option value="10">Within 10 km</option></select><button id="pc-find">Search</button></div><ul id="pc-spots"></ul>`;

  function attach(H, T, { side, air }) {
    const { $, esc } = H,
      map = H.map,
      cfg = H.cfg,
      plan = () => root.HopReachPlanner.getActivePlan().repeaters;
    const card = Object.assign(document.createElement("section"), { id: "placed", hidden: true, innerHTML: HTML });
    $("plan-repeater-section").append(card);
    let id = null,
      seen = new Set(),
      found = [],
      all = false,
      turn = 0,
      live = null,
      open = null;
    const mine = () => plan().find((r) => r.id === id),
      mast = (r) => r.antennaHeightM ?? cfg.propagation.antennaHeightM;
    const others = () => [
      ...Object.values(root.HopReachPlanner.getRealRepeaters()).map((r) => ({
        id: r.id,
        name: r.label,
        lat: r.lat,
        lon: r.lon,
      })),
      ...plan()
        .filter((r) => r.id !== id)
        .map((r) => ({ id: r.id, name: r.label, lat: r.lat, lon: r.lon, planned: true, mast: mast(r) })),
    ];

    // --- links, on the map and in the list ---
    H.dress(() => {
      map.addSource("placed", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer(
        {
          id: "placed",
          type: "line",
          source: "placed",
          layout: { "line-cap": "round" },
          paint: {
            "line-color": ["match", ["get", "kind"], "strong", "#4ade80", "fair", "#a3e635", "#facc15"],
            "line-width": ["match", ["get", "kind"], "strong", 3, "fair", 2.4, 1.6],
            "line-opacity": 0.9,
          },
        },
        "repeaters",
      );
    });
    const COLOUR = { strong: "#4ade80", fair: "#a3e635", weak: "#facc15" };
    let drawn = [{}, []];
    const lines = (p, list) => {
      drawn = [p, list];
      air.set(
        "placed",
        H.tilt ? list.map((r) => ({ a: p, b: r, color: COLOUR[r.kind], width: r.kind === "weak" ? 1.6 : 2.4 })) : [],
      );
      flat(p, H.tilt ? [] : list);
    };
    const flat = (p, list) =>
      map.getSource("placed")?.setData({
        type: "FeatureCollection",
        features: list.map((r) => ({
          type: "Feature",
          properties: { kind: r.kind },
          geometry: {
            type: "LineString",
            coordinates: [
              [p.lon, p.lat],
              [r.lon, r.lat],
            ],
          },
        })),
      });
    const showing = () => !card.hidden && !$("plan-panel").classList.contains("hidden");

    async function links(at) {
      const r = mine();
      if (!r) return;
      const go = ++turn,
        p = at || { lat: r.lat, lon: r.lon };
      const got = await P.links(cfg, p, live ?? mast(r), others()).catch(() => null);
      if (go !== turn) return;
      if (!got) {
        $("pc-say").textContent = "The hills didn't load. Move it slightly to try again.";
        return;
      }
      found = got.list;
      const good = found.filter((l) => l.margin >= 0),
        real = good.filter((l) => !l.planned);
      $("pc-say").className = real.length ? "ok" : good.length ? "" : "bad";
      $("pc-say").textContent = real.length
        ? `Joins the mesh through ${H.plural(real.length, "repeater")}.`
        : good.length
          ? "Only reaches your other planned repeaters."
          : found.length
            ? `Can't join the mesh from here. ${found[0].name} is ${Math.ceil(-found[0].margin)} dB short.`
            : "Can't join the mesh from here. No repeater is close to reach.";
      $("pc-where").dataset.h = Math.round(got.height);
      where();
      list(good);
      lines(p, showing() ? good : []);
    }
    function list(good) {
      const rows = good.length ? good : found.slice(0, 3),
        show = all ? rows : rows.slice(0, SHOWN);
      $("pc-links").innerHTML =
        show
          .map(
            (l) =>
              `<li><button data-l="${esc(l.id)}"${open === l.id ? ' aria-pressed="true"' : ""}><b>${esc(l.name)}</b><span>${l.word}, ${l.km.toFixed(l.km < 10 ? 1 : 0)} km</span><em>${l.margin > 0 ? "+" : ""}${Math.round(l.margin)} dB</em></button></li>`,
          )
          .join("") +
        (rows.length > show.length ? `<li><button data-all class="pc-more">Show all ${rows.length}</button></li>` : "");
    }
    $("pc-links").onclick = (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      if ("all" in b.dataset) {
        all = true;
        return list(found.filter((l) => l.margin >= 0));
      }
      const r = mine(),
        l = found.find((x) => x.id === b.dataset.l);
      if (!r || !l) return;
      if (open === l.id) {
        open = null;
        side(null);
      } else {
        open = l.id;
        view(l);
      }
      list(found.filter((x) => x.margin >= 0));
    };
    // The hills between it and one repeater. The far end keeps the height the
    // planner assumes for whoever is listening.
    const view = (l) => {
      const r = mine();
      side({
        from: { name: l.name, lat: l.lat, lon: l.lon },
        to: { name: r.label, lat: r.lat, lon: r.lon },
        heights: [cfg.propagation.rxHeightM, live ?? mast(r)],
        onHeight: (i, v) => {
          if (i !== 1) return false;
          slide(v);
          settle();
          return true;
        },
      });
    };

    // --- the mast ---
    const slide = (v) => {
      live = v;
      $("pc-mast").value = v;
      $("pc-mast-m").textContent = `${v} m`;
      links();
    };
    let wait = 0;
    const settle = () => {
      clearTimeout(wait);
      wait = setTimeout(() => {
        const v = live;
        live = null;
        if (v !== null && mine() && v !== mast(mine())) root.HopReachPlanner.updateRepeater(id, { antennaHeightM: v });
      }, 350);
    };
    $("pc-mast").oninput = (e) => {
      slide(+e.target.value);
      settle();
      if (open) {
        const l = found.find((x) => x.id === open);
        if (l) view(l);
      }
    };

    const ground = root.HopPlacedGround.attach(H, T, { at: mine, showing }),
      spots = root.HopPlacedSpots.attach(H, { at: mine, mast, standing: () => others().filter((o) => !o.planned) });

    // --- which repeater ---
    let key = "";
    const where = () => {
      $("pc-where").textContent =
        `${$("pc-where").dataset.name ? `Near ${$("pc-where").dataset.name}. ` : ""}Ground ${$("pc-where").dataset.h ?? "?"} m.`;
    };
    function show() {
      const list = plan(),
        fresh = list.filter((r) => !seen.has(r.id));
      seen = new Set(list.map((r) => r.id));
      if (fresh.length) id = fresh.at(-1).id;
      else if (!mine()) id = list.at(-1)?.id ?? null;
      const r = mine();
      card.hidden = !r;
      document
        .querySelectorAll("#plan-repeater-list [data-id]")
        .forEach((x) => x.classList.toggle("picked", x.dataset.id === id));
      if (!r) {
        turn++;
        ground.clear();
        lines({}, []);
        if (open) {
          open = null;
          side(null);
        }
        key = "";
        return;
      }
      $("pc-name").textContent = r.label;
      if (live === null) {
        $("pc-mast").value = mast(r);
        $("pc-mast-m").textContent = `${mast(r)} m`;
      }
      const now = `${id},${r.lat},${r.lon}`,
        moved = now !== key;
      key = now;
      if (moved) {
        all = false;
        $("pc-where").dataset.name = H.nameOf(r);
        where();
        spots.moved(r);
      }
      links().then(() => {
        const l = open && found.find((x) => x.id === open);
        if (moved && open) {
          if (l) view(l);
          else {
            open = null;
            side(null);
          }
        }
      });
      ground.draw();
    }
    let due = 0;
    const later = () => {
      clearTimeout(due);
      due = setTimeout(show, 0);
    };
    $("plan-repeater-list").addEventListener("click", (e) => {
      const x = e.target.closest("[data-id]");
      if (x && !e.target.closest("button")) {
        id = x.dataset.id;
        show();
      }
    });
    let last = 0;
    T.map.on("planchanged", later);
    T.map.on("planpicked", (e) => {
      id = e.id;
      show();
    });
    T.map.on("plandragged", (e) => {
      if (e.id !== id) {
        id = e.id;
        show();
      }
      if (Date.now() - last < 60) return;
      last = Date.now();
      links({ lat: e.latlng.lat, lon: e.latlng.lng });
    });
    show();
    return {
      refresh: show,
      tilted: () => lines(...drawn),
      closed: () => {
        open = null;
      },
      get id() {
        return id;
      },
    };
  }
  root.HopPlacedCard = { attach };
})(self);
