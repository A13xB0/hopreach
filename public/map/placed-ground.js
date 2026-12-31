// The placed repeater's figures: ground gained, failed tests in reach, and the
// picture of only the new ground.
(function (root) {
  "use strict";
  const P = root.HopPlaced;

  // at() gives the repeater the card is about; showing() whether the card is up.
  function attach(H, T, { at, showing }) {
    const { $, cfg } = H;
    // Without MeshMapper there are no tests to count.
    for (const k of ["pc-fail", "pc-fix"]) $(k).hidden = $(k).previousElementSibling.hidden = !H.data.hasMeasured;
    let preview = null,
      picture = null;
    // --- the ground it adds ---
    const blank = () => {
      for (const k of ["pc-new", "pc-all", "pc-fail", "pc-fix"]) $(k).textContent = "Working it out";
      $("pc-note").textContent = "";
    };
    async function ground() {
      const r = at(),
        msg = preview;
      if (!r || !msg || msg.empty || !msg.siteIds.includes(r.id)) return blank();
      const [has, g] = await Promise.all([
        H.field.load({ s: msg.bounds.south, n: msg.bounds.north, w: msg.bounds.west, e: msg.bounds.east }),
        P.ground(cfg, r),
      ]);
      if (msg !== preview || r !== at()) return;
      const sum = P.tally(
        msg,
        r.id,
        (la, lo) => has(la, lo) !== null,
        (la, lo) => g.at(la, lo) > 0,
      );
      if (!sum) return blank();
      const failed = H.data.cells.filter((c) => c.result === "failed" && P.reaches(msg, r.id, c)),
        v = new Float32Array(msg.margins),
        b = msg.bounds,
        w = msg.imageWidth,
        h = msg.imageHeight;
      const db = (c) =>
          v[
            Math.floor(((b.north - c.lat) / (b.north - b.south)) * h) * w +
              Math.floor(((c.lon - b.west) / (b.east - b.west)) * w)
          ],
        likely = Math.round(failed.reduce((s, c) => s + H.data.rates[root.HopChance.binOf(db(c))], 0));
      $("pc-new").textContent = P.area(sum.fresh);
      $("pc-all").textContent = P.area(sum.all);
      $("pc-fail").textContent = failed.length || "None";
      $("pc-fix").textContent = likely ? `About ${likely}` : "None";
      $("pc-note").textContent = [
        sum.shared > 1 ? `Your other planned repeaters also reach ${P.area(sum.shared)} of the new ground.` : "",
        "New means land with no predicted signal now. Looks up to 35 km away.",
      ]
        .join(" ")
        .trim();
      paint(has);
    }
    function paint(has) {
      picture?.remove();
      picture = null;
      const own = root.HopReachPlanner.getPreviewOverlay(),
        only = $("pc-only").checked && showing();
      own?.setOpacity(only ? 0 : 1);
      if (!only || !preview || preview.empty || !$("plan-toggle-preview").checked) return;
      const { bounds: b, imageWidth: w, imageHeight: h } = preview,
        v = Float32Array.from(new Float32Array(preview.margins), (m, i) =>
          Number.isNaN(m) ||
          has(
            b.north - ((Math.floor(i / w) + 0.5) / h) * (b.north - b.south),
            b.west + (((i % w) + 0.5) / w) * (b.east - b.west),
          ) !== null
            ? NaN
            : m,
        );
      const c = Object.assign(document.createElement("canvas"), { width: w, height: h }),
        x = c.getContext("2d"),
        img = x.createImageData(w, h);
      root.HopReachRamp.paintMargins(img.data, v, preview.marginGreenDb, 215, [56, 189, 248], [168, 85, 247]);
      x.putImageData(img, 0, 0);
      picture = L.imageOverlay(
        c.toDataURL(),
        [
          [b.south, b.west],
          [b.north, b.east],
        ],
        {},
      ).addTo(T.map);
    }
    $("pc-only").onchange = ground;
    $("plan-toggle-preview").addEventListener("change", ground);

    T.map.on("planpreview", (e) => {
      preview = e.result.empty ? null : { ...e.result, reach: new Uint32Array(e.result.reach) };
      ground();
    });
    return {
      draw: ground,
      clear() {
        preview = null;
        picture?.remove();
        picture = null;
      },
    };
  }
  root.HopPlacedGround = { attach };
})(self);
