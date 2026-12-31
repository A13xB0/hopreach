// Which repeaters and coverage show: status, region scopes and map detail.
(function (root) {
  "use strict";
  const Scopes = root.HopScopes,
    DOT = { active: "#4ade80", degraded: "#facc15", silent: "#64748b" },
    TIER = {
      calibrated_precision: "Calibrated, sharp",
      precision: "Reported, sharp",
      calibrated: "Calibrated",
      standard: "Reported",
    };

  function tick(H, attr, value, on, dot, name, n) {
    const { esc } = H;
    return `<label class="${n ? "" : "none"}"><input type="checkbox" ${attr}="${esc(value)}"${on ? " checked" : ""}>${dot}${esc(name)}<span class="n">${n.toLocaleString()}</span></label>`;
  }
  const swatch = (colour, round) => `<i style="background:${colour}${round ? ";border-radius:50%" : ""}"></i>`;

  function attach(H, T) {
    const { $, data: d, keep } = H,
      see = new Set(["active", "degraded"]),
      picked = new Set(),
      tiers = Object.keys(TIER).filter((t) => d.meta.coverage[t]),
      changed = [];
    H.tier = tiers.includes(keep.get("detail")) ? keep.get("detail") : tiers[0] || "standard";

    function place() {
      const moved = H.tier.startsWith("calibrated");
      for (const r of d.repeaters) Object.assign(r, (moved && r.worked) || r.told);
    }
    function redraw() {
      const inScope = d.repeaters.filter((r) => Scopes.matches(r, picked)),
        count = (k) => inScope.filter((r) => r.status === k).length;
      H.repeaters(inScope.filter((r) => see.has(r.status)));
      $("stat").innerHTML = Object.keys(DOT)
        .map((k) => tick(H, "data-s", k, see.has(k), swatch(DOT[k], true), k[0].toUpperCase() + k.slice(1), count(k)))
        .join("");
      $("clear").hidden = !picked.size;
      T.repeaters(inScope, d.geojson);
      for (const f of changed) f();
    }
    const rescope = () => {
      H.useScopes([...picked], H.tier);
      redraw();
    };
    const flip = (set, key, on) => (on ? set.add(key) : set.delete(key));

    $("scopes").innerHTML = Scopes.list(d.repeaters, Object.keys(d.meta.scope_coverage))
      .map((s) => tick(H, "data-scope", s.name, false, "", s.name === Scopes.NONE ? "No scope known" : s.name, s.count))
      .join("");
    $("scopes").onchange = (e) => {
      flip(picked, e.target.dataset.scope, e.target.checked);
      rescope();
    };
    // A source that can't list every scope gets no filter: one missing from it
    // would read as "no repeaters there".
    root.MeshApi.supportsScopeCatalog().then((all) => {
      $("scopes").closest("section").hidden = !all || !$("scopes").children.length;
    });
    $("clear").onclick = () => {
      picked.clear();
      for (const box of $("scopes").querySelectorAll("input")) box.checked = false;
      rescope();
    };
    $("stat").onchange = (e) => {
      flip(see, e.target.dataset.s, e.target.checked);
      redraw();
    };
    $("tier").innerHTML = tiers.map((t) => `<option value="${t}">${TIER[t]}</option>`).join("");
    $("tier").value = H.tier;
    $("tier").parentElement.hidden = tiers.length < 2;
    $("tier").onchange = () => {
      H.tier = $("tier").value;
      keep.set("detail", H.tier);
      place();
      rescope();
    };
    $("fade").oninput = (e) => H.map.setPaintProperty("reach", "raster-opacity", e.target.value / 100);
    place();
    rescope();
    return { onChange: (f) => changed.push(f) };
  }
  root.HopFilters = { attach, tick, swatch, DOT };
})(self);
