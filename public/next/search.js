// The place box: repeaters by name, then towns, hills and postcodes.
(function (root) {
  "use strict";
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  function coordinates(q) {
    const m = /^(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)$/.exec(q);
    return m && [{ name: q, what: "Coordinates", lat: +m[1], lon: +m[2] }];
  }
  // url: the site's own place lookup, if it has one.
  function attach(form, repeaters, pick, url) {
    const input = form.querySelector("input"), list = form.querySelector(".hits");
    let hits = [], on = -1, wait, turn = 0;
    const close = () => { list.hidden = true; on = -1; };
    const choose = (h) => { input.value = h.name; close(); input.blur(); pick(h); };
    const paint = () => {
      list.innerHTML = hits.length ? hits.map((h, i) => `<li><button type="button" data-i="${i}"${i === on ? ' class="on"' : ""}><b>${esc(h.name)}</b><span>${esc(h.what)}</span></button></li>`).join("") : `<li class="none">Nothing by that name. Try a repeater, or coordinates.</li>`;
      list.hidden = false;
    };
    async function look() {
      const q = input.value.trim(), mine = ++turn;
      if (q.length < 2) return close();
      const l = q.toLowerCase(), found = repeaters().filter((r) => r.name.toLowerCase().includes(l)).slice(0, 3).map((r) => ({ ...r, what: "Repeater" }));
      const places = coordinates(q) || (url ? await fetch(`${url}?q=${encodeURIComponent(q)}`).then((r) => r.json()).catch(() => []) : []);
      if (mine !== turn) return;
      hits = [...places.slice(0, 6), ...found]; on = -1; paint();
    }
    input.addEventListener("input", () => { clearTimeout(wait); wait = setTimeout(look, 120); });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") close();
      if (list.hidden || !hits.length || !/^Arrow(Up|Down)$/.test(e.key)) return;
      e.preventDefault(); on = (on + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length; paint();
    });
    form.addEventListener("submit", async (e) => { e.preventDefault(); clearTimeout(wait); if (on < 0) await look(); if (hits.length) choose(hits[Math.max(on, 0)]); });
    list.addEventListener("click", (e) => { const b = e.target.closest("[data-i]"); if (b) choose(hits[b.dataset.i]); });
    document.addEventListener("click", (e) => { if (!form.contains(e.target)) close(); });
  }
  root.HopSearch = { attach };
})(self);
