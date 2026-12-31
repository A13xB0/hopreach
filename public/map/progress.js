// When the map was worked out, and how a new one is coming along.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.HopProgress = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const STALE_MS = 6e5,
    EVERY_MS = 3e4;

  const running = (p, now) =>
    !!p && p.stage !== "done" && p.stage !== "error" && now - Date.parse(p.updated_at) < STALE_MS;

  function attach({ $, cfg, data }) {
    const at = data.meta.generated_at,
      when = (t) =>
        new Date(t).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }),
      get = (u) =>
        fetch(`${u}?t=${Date.now()}`)
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null);
    let was = false;

    async function look() {
      const p = await get("data/progress.json"),
        now = running(p, Date.now()),
        said = data.ready ? `Updated ${when(at)}` : "No map yet";
      $("updated").textContent = now ? `${said}. Recalculating, ${Math.round(p.percent)}% of this step` : said;
      if (was && !now) {
        const fresh = await get(cfg.metaUrl);
        if (fresh && !data.ready) location.reload();
        $("new-map").hidden = !fresh || fresh.generated_at === at;
      }
      was = now || (!data.ready && was);
    }
    $("new-map").onclick = () => location.reload();
    look();
    setInterval(look, EVERY_MS);
  }
  return { attach, running };
});
