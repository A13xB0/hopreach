// A stack of layers: predicted coverage, the chance map, and any number of
// filtered sets of measured squares, each with its own rule and colour.
(function (root) {
  "use strict";
  const CSS = `.ly-head{display:flex;align-items:center;gap:6px;padding:10px 12px;border-bottom:1px solid #1b1b1b;flex-wrap:wrap}.ly-head b{margin-right:auto}.ly-head button,.ly-foot button{height:32px;padding:0 10px;background:var(--card);border:1px solid var(--line);border-radius:4px;font-size:15px}
.ly{display:grid;grid-template-columns:36px 26px 1fr auto auto;align-items:center;border-bottom:1px solid #1b1b1b;background:var(--card);min-height:46px}.ly.on{background:color-mix(in srgb,var(--accent) 28%,var(--card))}.ly.off .nm{opacity:.5}.ly button{background:none;border:0;padding:0}.ly .eye{height:46px}.ly .eye svg{display:block;margin:auto}.ly .sw{width:18px;height:18px;border-radius:3px}.ly .nm{text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;height:46px}.ly .ct{color:var(--soft);font-size:14px;padding:0 6px;font-variant-numeric:tabular-nums}.ly .mv{display:grid}.ly .mv button{width:28px;height:23px;color:var(--soft)}
.ly-ed{padding:14px 12px;display:grid;gap:10px}.ly-ed label{display:grid;grid-template-columns:104px 1fr;align-items:center;gap:8px;font-size:15px}.ly-ed select,.ly-ed input:not([type=range]):not([type=color]){height:34px;min-width:0;width:100%;background:#222;border:1px solid var(--line);border-radius:4px;padding:0 8px}.ly-ed input[type=color]{width:60px;height:30px;padding:0;border:1px solid var(--line);background:none}.ly-ed .rule{background:#222;padding:10px;border-radius:4px;line-height:1.4}.ly-foot{display:flex;gap:6px;flex-wrap:wrap}`;
  const PEOPLE = [["", "Anything"], ["worked", "Got through"], ["partly", "One way only"], ["failed", "Nothing came back"]], MAP = [["", "Anything"], ["strong", "Strong"], ["fair", "Fair"], ["weak", "Weak"], ["none", "No signal"]], AGE = [["", "Any time"], ["7", "Last 7 days"], ["30", "Last 30 days"], ["90", "Last 90 days"]];
  const BAND = (p) => (p < -1 ? "unknown" : p < 0 ? "none" : p < 5 ? "weak" : p < 10 ? "fair" : "strong");
  const FRESH = ["#4DA3FF", "#FF5D5D", "#FFC83D", "#61D095", "#C58BFF", "#FF9A4D"];

  // Does this measured square belong in this layer?
  const fits = (l, now) => (c) => (!l.people || c.result === l.people) && (!l.map || BAND(c.predicted) === l.map) && c.count >= (l.tries || 1) && (!l.age || c.seen >= now - l.age * 86400) && (l.by === undefined || l.by === "" || c.by.includes(+l.by)) && (!l.far || c.span >= l.far);

  function create(H, dock) {
    const { esc, data: d, map } = H, style = document.head.appendChild(document.createElement("style")), stack = []; style.textContent = CSS;
    let at = -1, n = 0, grabbed = null;
    for (const c of d.cells) c.span = Math.max(0, ...c.by.map((i) => H.R.kmBetween(c, { lat: d.heard.repeaters[i][2], lon: d.heard.repeaters[i][3] })));
    const pickList = d.heard.repeaters.map((r, i) => [i, r[1]]).sort((a, b) => a[1].localeCompare(b[1]));
    H.show("reach", false);
    H.paintChance((p, tries) => (p < 0.2 ? (tries >= 1.5 ? [255, 93, 93, 120] : null) : [77 + 100 * p, 120 + 110 * p, 255, 60 + 150 * p])); H.addChance(); H.show("chance", false);

    function apply(l) {
      if (l.kind === "cells") { l.cells = d.cells.filter(fits(l, d.until)); (l.set ??= H.squares(l.id, { cells: [], colour: () => l.colour })).set({ cells: l.cells, colour: () => l.colour, on: l.on, opacity: l.opacity / 100 }); }
      else H.show(l.kind, l.on, l.opacity / 100);
    }
    // The top of the list is the top of the map. Rasters stay under the squares.
    const order = () => H.dress(() => { for (const l of [...stack].reverse()) if (l.kind === "cells" && map.getLayer(l.id)) map.moveLayer(l.id, "peak"); });
    function add(l) { const x = { on: true, opacity: 90, ...l }; x.id = `layer${++n}`; if (x.kind === "cells") { x.colour ??= FRESH[n % FRESH.length]; stack.unshift(x); } else { if (stack.some((s) => s.kind === x.kind)) return; stack.push(x); } apply(x); order(); at = stack.indexOf(x); draw(); }
    const rule = (l) => `${l.cells.length.toLocaleString()} squares${l.people ? ` where people ${{ worked: "got through", partly: "only got one way", failed: "got nothing back" }[l.people]}` : ""}${l.map ? `${l.people ? "," : " where"} the map says ${MAP.find((m) => m[0] === l.map)[1].toLowerCase()}` : ""}${l.tries > 1 ? `, tried ${l.tries} times or more` : ""}${l.by !== undefined && l.by !== "" ? `, heard by ${d.heard.repeaters[l.by][1]}` : ""}${l.far ? `, from ${l.far} km or more away` : ""}${l.age ? `, in the last ${l.age} days` : ""}.`;
    const opts = (list, now) => list.map(([v, t]) => `<option value="${v}"${String(v) === String(now ?? "") ? " selected" : ""}>${esc(t)}</option>`).join("");
    const eye = (on) => `<svg width="20" height="14" viewBox="0 0 20 14" fill="none" stroke="currentColor" stroke-width="1.8">${on ? '<path d="M1 7s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6z"/><circle cx="10" cy="7" r="2.6" fill="currentColor"/>' : '<path d="M1 7s3.5 6 9 6 9-6 9-6"/>'}</svg>`;

    function draw() {
      const l = stack[at];
      dock.innerHTML = `<div class="ly-head"><b>Layers</b><button data-new="cells">Add squares</button><button data-new="chance">Add chance</button><button data-new="reach">Add coverage</button></div>
        ${stack.map((x, i) => `<div class="ly ${i === at ? "on" : ""} ${x.on ? "" : "off"}" data-i="${i}"><button class="eye" aria-label="${x.on ? "Hide" : "Show"} ${esc(x.name)}">${eye(x.on)}</button><span class="sw" style="background:${x.kind === "cells" ? x.colour : x.kind === "reach" ? "linear-gradient(90deg,#666,#eee)" : "linear-gradient(90deg,#6b83c9,#a8c4ff)"}"></span><button class="nm">${esc(x.name)}</button><span class="ct">${x.kind === "cells" ? x.cells.length.toLocaleString() : ""}</span><span class="mv"><button data-mv="-1" aria-label="Move up">▴</button><button data-mv="1" aria-label="Move down">▾</button></span></div>`).join("")}
        ${l ? `<div class="ly-ed"><label>Name<input data-f="name" value="${esc(l.name)}"></label><label>Opacity<input type="range" min="5" max="100" data-f="opacity" value="${l.opacity}"></label>${l.kind === "cells" ? `<label>Colour<input type="color" data-f="colour" value="${l.colour}"></label>
          <label>People<select data-f="people">${opts(PEOPLE, l.people)}</select></label><label>Map says<select data-f="map">${opts(MAP, l.map)}</select></label><label>Tries, at least<input type="number" min="1" max="50" data-f="tries" value="${l.tries || 1}"></label><label>When<select data-f="age">${opts(AGE, l.age)}</select></label><label>Heard by<select data-f="by"><option value="">Anyone</option>${opts(pickList, l.by === "" ? undefined : l.by)}</select></label><label>Km away, at least<input type="number" min="0" max="200" data-f="far" value="${l.far || 0}"></label><p class="rule">${esc(rule(l))}</p>` : l.kind === "reach" ? `<label>Whose<select data-f="scope"><option value="">Every repeater</option>${opts(Object.keys(d.meta.scope_coverage).map((s) => [s, s]), l.scope)}</select></label>` : `<p class="rule">Coverage corrected by what people found nearby.</p>`}
          <div class="ly-foot">${l.kind === "cells" ? '<button data-do="copy">Duplicate</button><button data-do="zoom">Zoom to it</button><button data-do="csv">Export .csv</button>' : ""}<button data-do="drop">Delete</button></div></div>` : ""}`;
    }
    dock.addEventListener("click", (e) => {
      const b = e.target.closest("button"), row = e.target.closest("[data-i]"), l = row ? stack[+row.dataset.i] : stack[at]; if (!b) return;
      if (b.dataset.new) return add({ kind: b.dataset.new, name: { cells: "New squares", chance: "Chance of getting through", reach: "Predicted coverage" }[b.dataset.new] });
      if (b.className === "eye") { l.on = !l.on; apply(l); return draw(); }
      if (b.className === "nm") { at = at === +row.dataset.i ? -1 : +row.dataset.i; return draw(); }
      if (b.dataset.mv) { const i = +row.dataset.i, j = i + +b.dataset.mv; if (!stack[j]) return; [stack[i], stack[j]] = [stack[j], stack[i]]; if (at === i) at = j; else if (at === j) at = i; order(); return draw(); }
      if (b.dataset.do === "drop") { l.set ? l.set.drop() : H.show(l.kind, false); stack.splice(at, 1); at = -1; return draw(); }
      if (b.dataset.do === "copy") return add({ ...l, set: undefined, name: l.name + " copy", colour: FRESH[(n + 1) % FRESH.length] });
      if (b.dataset.do === "zoom" && l.cells.length) return H.fit(l.cells);
      if (b.dataset.do === "csv") { const q = (t) => `"${String(t).replace(/"/g, '""')}"`, text = ["lat,lon,result,tries,last_tried,map_says_db,heard_by", ...l.cells.map((c) => [c.lat.toFixed(5), c.lon.toFixed(5), c.result, c.count, new Date(c.seen * 1000).toISOString(), c.predicted, q(c.by.map((i) => d.heard.repeaters[i][1]).join("; "))].join(","))].join("\n"); const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" })); a.download = l.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase() + ".csv"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }
    });
    dock.addEventListener("input", (e) => { const f = e.target.dataset.f, l = stack[at]; if (!f || !l) return; if (f === "scope") { l.scope = e.target.value; H.useField(l.scope); return; } l[f] = e.target.type === "number" || e.target.type === "range" ? +e.target.value : e.target.value; if (f !== "name") apply(l); if (e.target.tagName === "SELECT") return draw(); const row = dock.querySelector(`[data-i="${at}"]`); row.querySelector(".nm").textContent = l.name; if (l.kind === "cells") { row.querySelector(".ct").textContent = l.cells.length.toLocaleString(); row.querySelector(".sw").style.background = l.colour; dock.querySelector(".rule").textContent = rule(l); } });
    draw();
    return { add, edit: (i) => { at = i; draw(); }, stack };
  }
  root.HopLayers = { create, fits };
})(self);
