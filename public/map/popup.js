// What a repeater's popup says. planner.js adds its neighbours underneath.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.HopPopup = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  function calibration(p) {
    if (p.calibrated_height_m == null) return null;
    if (!p.calibrated) return "Not enough heard to tell";
    const g = p.calibrated_gain_db,
      antenna = g ? `antenna ${Math.abs(g)} dB ${g > 0 ? "better" : "worse"} than usual` : "usual antenna",
      moved = p.calibration_offset_m ? `, ${p.calibration_offset_m} m from where it says` : "";
    return `Acts like ${p.calibrated_height_m} m up, ${antenna}${moved}`;
  }

  function rows(p) {
    const seen = p.observed_scopes || p.inferred_scopes || [];
    return [
      ["Status", p.status],
      ["Passed on, last hour", p.relay_count_1h],
      ["Adverts heard", p.advert_count],
      ["First seen", p.first_seen ? new Date(p.first_seen).toLocaleDateString() : null],
      ["Scope it reports", p.default_scope],
      ["Scopes heard", seen.length ? seen.join(", ") : null],
      ["Set-up (our guess)", calibration(p)],
      ["Key", (p.public_key || "").slice(0, 12)],
    ].filter(([, v]) => v !== null && v !== undefined && v !== "");
  }

  function html(p, { esc, ago }) {
    const scopes = [...new Set([...(p.observed_scopes || p.inferred_scopes || []), p.default_scope].filter(Boolean))],
      height = p.elevation_m == null ? "" : ` ${Math.round(p.elevation_m)} m above the sea.`,
      pills = scopes.map((s) => `<span>${esc(s)}</span>`).join("");
    return `<h3>${esc(p.name || "Repeater")}</h3>
      <p>Heard ${ago(p.last_heard)}.${height} Passed on ${p.relay_count_24h ?? 0} messages today.</p>
      ${pills ? `<p class="scope-pills">${pills}</p>` : ""}
      <details class="popup-more"><summary>More details</summary><dl>${rows(p)
        .map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`)
        .join("")}</dl></details>
      ${p.public_key ? `<button type="button" class="popup-focus" data-pubkey="${esc(p.public_key)}" data-name="${esc(p.name || "")}">Show only this repeater's coverage</button>` : ""}`;
  }
  return { html, rows };
});
