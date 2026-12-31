// The map underneath: which one, how tall the hills stand, contours, and the
// height under the pointer.
(function (root) {
  "use strict";
  const Hills = root.HopHills,
    OSM = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    MAPS = {
      Dark: null,
      Streets: { url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png", by: OSM, max: 19, named: true },
      Satellite: { url: ESRI, by: "Imagery: Esri, Maxar, Earthstar Geographics", max: 19 },
      Terrain: { url: "https://a.tile.opentopomap.org/{z}/{x}/{y}.png", by: `${OSM}, OpenTopoMap (CC-BY-SA)`, max: 17, named: true }, // prettier-ignore
    },
    OWN_NAMES = ["minor", "primary", "motorway", "river", "peak", "village", "townname", "city"];

  // onHills runs after the hills change height.
  function attach(H, { onHills }) {
    const { $, map, keep } = H;

    function use(name) {
      const m = MAPS[name];
      if (map.getLayer("photo")) {
        map.removeLayer("photo");
        map.removeSource("photo");
      }
      if (m) {
        map.addSource("photo", { type: "raster", tiles: [m.url], tileSize: 256, maxzoom: m.max, attribution: m.by });
        map.addLayer({ id: "photo", type: "raster", source: "photo" }, "reach");
      }
      for (const l of OWN_NAMES) map.setLayoutProperty(l, "visibility", m?.named ? "none" : "visible");
      map.setLayoutProperty("tint", "visibility", m ? "none" : "visible");
      map.setPaintProperty("relief", "hillshade-exaggeration", m ? 0.2 : 0.5);
    }
    $("base").innerHTML = Object.keys(MAPS)
      .map((b) => `<option>${b}</option>`)
      .join("");
    $("base").value = keep.get("basemap") in MAPS ? keep.get("basemap") : "Dark";
    $("base").onchange = () => {
      keep.set("basemap", $("base").value);
      use($("base").value);
    };

    $("tall").value = H.exag;
    $("tall").oninput = (e) => {
      H.setHills(+e.target.value);
      onHills();
    };
    $("contours").checked = keep.get("contours") !== "off";
    $("contours").onchange = (e) => {
      keep.set("contours", e.target.checked ? "on" : "off");
      Hills.contours(map, e.target.checked);
    };
    H.dress(() => {
      use($("base").value);
      Hills.contours(map, $("contours").checked);
    });

    let turn = 0;
    const say = (s) =>
      !s ? "" : s.height <= 0 ? "Sea level" : `${Math.round(s.height)} m, ${Math.round(s.slope)}° slope`;
    map.on("mousemove", async (e) => {
      const mine = ++turn,
        s = await Hills.at(e.lngLat.lat, e.lngLat.lng);
      if (mine === turn) $("spot").textContent = say(s);
    });
    map.on("mouseout", () => {
      turn++;
      $("spot").textContent = "";
    });
  }
  root.HopBasemap = { attach };
})(self);
