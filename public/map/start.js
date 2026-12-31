// Makes the map before the planner and simulator load, since both need it.
(function (root) {
  "use strict";
  const cfg = root.HOPREACH_CONFIG;
  root.HopReachBrand.applyBrand(document, cfg, { title: true });
  try {
    root.HopPage = { H: root.HopMap.create(cfg) };
    root.HopPage.T = root.HopTools.create(root.HopPage.H);
  } catch (err) {
    const box = document.getElementById("error-banner");
    box.textContent = root.maplibregl
      ? "This browser couldn't start the 3D map. It needs WebGL 2, which may be switched off."
      : "The map didn't download. Check your connection, then reload the page.";
    box.style.display = "block";
    throw err;
  }
})(self);
