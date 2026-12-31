// The hills between two places from the side, with masts you can drag, and the
// same path drawn on the map.
(function (root) {
  "use strict";
  function attach(H) {
    const { $ } = H;
    let link = null,
      turn = 0;

    function draw() {
      if (!link) return;
      const { held, heights, from, to } = link,
        slice = held.at(...heights);
      $("sky").hidden = false;
      $("app").classList.add("sky-on");
      root.HopBench.draw($("sky"), slice, {
        mhz: H.cfg.propagation.frequencyMhz,
        heights,
        names: [from.name || "First", to.name || "Second"],
        onHeight: (i, metres) => {
          if (link.onHeight && !link.onHeight(i, metres)) return;
          link.heights[i] = metres;
          draw();
        },
      });
      H.path(slice);
    }
    // job: { from, to, heights, onHeight }. onHeight(i, metres), if given, is
    // asked first and answers true to take the change. null closes it.
    async function show(job) {
      const mine = ++turn;
      if (!job) {
        link = null;
        $("sky").hidden = true;
        $("app").classList.remove("sky-on");
        H.beam.set([]);
        return;
      }
      const held = await root.HopBench.hold(H.cfg, job.from, job.to);
      if (mine !== turn) return;
      link = { ...job, held };
      draw();
    }
    addEventListener("resize", draw);
    return { show, redraw: draw };
  }
  root.HopSideview = { attach };
})(self);
