(function () {
  const S = window.MapState;

  const cfg = window.HOPREACH_CONFIG;

  window.HopReachBrand.applyBrand(document, cfg, { title: true });

  // The zoom ceiling belongs to the map, not to whichever basemap happens
  // to be showing. Left unset, Leaflet takes it from the tile layers on the
  // map, so it dropped to 17 whenever Terrain (OpenTopoMap) was the base.
  // One wheel notch is ~100-120px in Chromium; at Leaflet's default 60px per
  // level that rounds up to two levels a notch, which skipped straight past
  // the detail you were zooming towards.
  const MAP_MAX_ZOOM = 19;
  const map = L.map("map", { maxZoom: MAP_MAX_ZOOM, wheelPxPerZoomLevel: 120 }).setView(cfg.mapCenter, cfg.mapZoom);

  // Shared collapsible-header pattern for the small custom controls
  // stacked top-right (Map detail, region scope filter, and — added by
  // simulator.js only while Simulate mode is open — the simulator's own
  // view options). Exposed on window (app.js loads before simulator.js —
  // see index.html's own script order) so both files build their controls
  // the same way rather than each growing its own collapse logic. Each
  // control's own collapsed state persists independently (keyed by
  // storageKey) — having several of these stacked up at once was the
  // whole reason to make each one collapsible, so leaving one collapsed
  // shouldn't reset just because the page reloaded.
  // Phone widths don't get a different default here: below this
  // breakpoint these controls aren't stacked on the map at all, they're
  // moved into the Map options sheet (see syncMapOptionsSheet), which is
  // a surface you open specifically to change something — so arriving to
  // a column of collapsed headers would just cost an extra tap each.
  const NARROW_VIEWPORT_PX = 700;

  // --- module wiring ---
  //
  // Responsive map chrome: the declutter button, bottom clearances, the phone-only map-options sheet, and the drag-to-dismiss bottom sheets the panels become on a narrow screen.
  const {
    darkRoads,
    initialBasemap,
    layersControl,
  } = window.MapResponsive.init({
    NARROW_VIEWPORT_PX, map,
  });

  // Feature modules are initialised here, after the top-level consts exist.
  // Helpers are passed as arrow wrappers so they resolve at call time.


  window.HopReachMapControls = {
    collapsibleHtml(title, bodyHtml, storageKey) {
      const collapsed = localStorage.getItem(`hopreach.mapControlCollapsed.${storageKey}`) === "1";
      return `
        <div class="map-control-header" data-storage-key="${storageKey}">
          <span>${title}</span>
          <span class="map-control-chevron">${collapsed ? "▸" : "▾"}</span>
        </div>
        <div class="map-control-body${collapsed ? " hidden" : ""}">${bodyHtml}</div>
      `;
    },
    // Call once, right after setting a control div's innerHTML to
    // collapsibleHtml's output, to wire up the header's click-to-toggle.
    wireCollapsible(div) {
      const header = div.querySelector(".map-control-header");
      if (!header) return;
      header.addEventListener("click", () => {
        const key = header.dataset.storageKey;
        const body = div.querySelector(".map-control-body");
        const chevron = header.querySelector(".map-control-chevron");
        const nowCollapsed = !body.classList.contains("hidden");
        body.classList.toggle("hidden", nowCollapsed);
        chevron.textContent = nowCollapsed ? "▸" : "▾";
        localStorage.setItem(`hopreach.mapControlCollapsed.${key}`, nowCollapsed ? "1" : "0");
      });
    },
  };


  map.createPane("labels");
  map.getPane("labels").style.zIndex = 450;
  map.getPane("labels").style.pointerEvents = "none";
  const darkLabels = L.tileLayer(HopReachCartoTiles.withKey("https://{s}.basemaps.cartocdn.com/dark_only_labels/{z}/{x}/{y}{r}.png", cfg.cartoApiKey || ""), {
    pane: "labels",
    maxZoom: 19,
  });
  function syncLabelsLayer(basemapName) {
    if (basemapName === "Dark") {
      if (!map.hasLayer(darkRoads)) darkRoads.addTo(map);
      if (!map.hasLayer(darkLabels)) darkLabels.addTo(map);
    } else {
      if (map.hasLayer(darkRoads)) map.removeLayer(darkRoads);
      if (map.hasLayer(darkLabels)) map.removeLayer(darkLabels);
    }
  }
  syncLabelsLayer(initialBasemap);
  map.on("baselayerchange", (e) => syncLabelsLayer(e.name));

  // Persistent (survives basemap switches, unlike each layer's own
  // attribution) link to the source repo, so anyone looking at the map can
  // find where it comes from. version-tag starts empty and is filled in by
  // loadMeta() once meta.json's own Version field is known — always
  // obvious at a glance which release actually generated what's on screen.
  map.attributionControl.addAttribution(
    '<a href="https://github.com/A13xB0/hopreach" target="_blank" rel="noopener">HopReach on GitHub</a> <span id="version-tag"></span> · <a href="analytics.html">Analytics</a>'
  );

  const statusColor = { active: "#4ade80", degraded: "#facc15", silent: "#64748b" };
  // The ring that separates a marker from the map is the page background,
  // so it follows the theme (site-theme.css has loaded by now: scripts sit
  // at the end of <body>). The fill above is data and does not.
  const markerRing = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim() || "#0a1929";

    // Off by default (clustered) — see the general "Marker clustering" map
  // control below. L.featureGroup (not plain layerGroup) so getBounds()
  // still works for the initial fitBounds the same way markerClusterGroup
  // already provides it.
              
  // "Map detail": which repeater positions + which coverage raster to show.
  // standard/precision use reported positions; calibrated/calibrated_precision
  // use positions nudged to fit observed reach data (see calibration.go).
  // precision/calibrated_precision are the same model rendered at a much
  // higher pixel resolution (COVERAGE_PRECISION_WIDTH) for a sharper result.
  const POSITION_MODE_KEY = "hopreach.positionMode";
  const MAP_DETAIL_OPTIONS = [
    { value: "standard", label: "Standard" },
    { value: "calibrated", label: "Calibrated" },
    { value: "precision", label: "Precision" },
    { value: "calibrated_precision", label: "Calibrated Precision" },
  ];
  const CALIBRATED_MODES = new Set(["calibrated", "calibrated_precision"]);

  // Default "Map detail" is Calibrated Precision (the most accurate tier)
  // when it's actually available — ensurePositionModeControl falls back to
  // whatever the current instance does have if it isn't. Once a visitor
  // has ever picked something themselves, that choice is saved and always
  // wins over this default (see the change listener below).
  const DEFAULT_POSITION_MODE = "calibrated_precision";
  // One-time reset, keyed to this change: every visitor — including one
  // with an older saved preference from before Calibrated Precision was
  // the default — gets switched to it once. POSITION_MODE_MIGRATION_KEY
  // itself is what remembers "already did this," so it never fires again
  // for a given browser; any choice made after that (including switching
  // straight back to their old preference) is saved and respected exactly
  // as before.
  const POSITION_MODE_MIGRATION_KEY = "hopreach.positionModeDefaultMigrated.2026-07-25";
    if (localStorage.getItem(POSITION_MODE_MIGRATION_KEY)) {
    S.positionMode = localStorage.getItem(POSITION_MODE_KEY) || DEFAULT_POSITION_MODE;
  } else {
    S.positionMode = DEFAULT_POSITION_MODE;
    localStorage.setItem(POSITION_MODE_KEY, S.positionMode);
    localStorage.setItem(POSITION_MODE_MIGRATION_KEY, "1");
  }
  
  function usesCalibratedPositions(mode) {
    return CALIBRATED_MODES.has(mode);
  }

  function displayedLatLng(props, fallbackLatLng) {
    if (usesCalibratedPositions(S.positionMode) && props.calibrated_lat != null && props.calibrated_lon != null) {
      return L.latLng(props.calibrated_lat, props.calibrated_lon);
    }
    return fallbackLatLng;
  }

  // Scope-filter checkboxes: purely client-side, re-filters whatever was
  // already fetched — doesn't touch the server for the marker filtering
  // itself. The scope *list* does come from the server side, though: real,
  // currently-active region names straight from CoreScope's own analytics
  // (GET /api/scope-stats — the same "byRegion" list corescope.
  // scope_inference itself now uses), not a fixed config list, so a region
  // appearing/disappearing on the real mesh shows up here automatically.
  // "unscoped" is a synthetic option matching repeaters with neither a
  // reported nor an observed scope at all, not a literal region value.
  const scopeFilterState = {};

  // A repeater's real scope(s) for filtering/coverage purposes — a real
  // MeshCore repeater can have more than one region enabled at once, so
  // this is a set, not a single value. observed_scopes (decoded from real
  // packets' own cryptographic transport codes — see
  // corescope.ObservedScopes) is the reliable signal; falls back to the
  // older inferred_scopes property for one release while older cached
  // repeaters.geojson data rolls over (the server dual-writes both — see
  // output.go's buildFeatures). default_scope (self-reported, sparse) is
  // folded in too in case it names a region the observation window missed.
  // Empty array means no scope is known at all.
  function repeaterScopesOf(props) {
    const scopes = new Set(props.observed_scopes || props.inferred_scopes || []);
    if (props.default_scope) scopes.add(props.default_scope);
    return Array.from(scopes);
  }

  function matchesScopeFilter(props) {
    const checked = Object.keys(scopeFilterState).filter((k) => scopeFilterState[k]);
    if (checked.length === 0) return true;
    const scopes = repeaterScopesOf(props);
    return checked.some((code) => (code === "unscoped" ? scopes.length === 0 : scopes.includes(code)));
  }

  function scopeFilterActive() {
    return Object.values(scopeFilterState).some(Boolean);
  }

  // --- per-scope coverage overlays ----------------------------------
  //
  // Beyond filtering which markers show, each *checked* scope also gets
  // its own coverage-raster overlay — pre-computed server-side, nightly,
  // the same way the main "Estimated coverage" layer is (see run()'s
  // "computing_scope_coverage" block and meta.json's scope_coverage
  // field), restricted to only the repeaters actually observed in that
  // scope. Checking multiple scopes at once overlays their tiles
  // together, so real per-region reach can be visually compared, not
  // just the marker set. Static tiles (not a client-side WASM
  // computation) so this loads instantly and matches the main coverage
  // layer's own reliability, rather than depending on the browser's own
  // compute for a potentially slow live raster.
  const scopeOverlayGroups = new Map(); // scope name -> L.layerGroup (of its own tiles)

  function clearScopeOverlay(name) {
    const group = scopeOverlayGroups.get(name);
    if (group) {
      map.removeLayer(group);
      layersControl.removeLayer(group);
      scopeOverlayGroups.delete(name);
    }
  }

  function renderScopeOverlay(name) {
    clearScopeOverlay(name);
    const cm = S.currentMeta && S.currentMeta.scope_coverage && S.currentMeta.scope_coverage[name];
    if (!cm || !cm.tiles || cm.tiles.length === 0) return;
    const tileLayers = cm.tiles.map((t) => {
      const b = t.bounds;
      const overlay = L.imageOverlay(`data/${t.image}?t=${Date.parse(S.currentMeta.generated_at)}`, [[b.South, b.West], [b.North, b.East]], {
        interactive: false,
      });
      // Nearest-neighbour, same as the main coverage layer (see
      // applyCoverageLayer) and for the same reason — a smoothly-scaled
      // Standard-tier raster overlapping a sharp one can visually appear
      // shifted relative to it.
      overlay.on("add", () => {
        const img = overlay.getElement();
        if (img) img.classList.add("coverage-crisp");
      });
      return overlay;
    });
    const group = L.layerGroup(tileLayers).addTo(map);
    layersControl.addOverlay(group, `Scope coverage: ${name}`);
    scopeOverlayGroups.set(name, group);
  }

  async function initScopeFilterControl() {
    // Region filtering needs the COMPLETE set of regions. A backend that can
    // only report the ones it has locally observed (Beacon) would give a
    // filter that silently omits regions — and a missing region reads as "no
    // repeaters there", which is a wrong answer rather than a missing one. So
    // the control is not offered at all unless the backend says it can
    // enumerate them; see meshsource.Capabilities.ScopeCatalog.
    if (!(await MeshApi.supportsScopeCatalog())) return;

    let regionNames = [];
    try {
      // window is one of CoreScope's own fixed enum values ("1h"/"24h"/
      // "7d"), not an arbitrary hour count — "7d" (its longest) gives this
      // the best chance of finding a region that's gone quiet recently,
      // since this call's only job is discovering which real regions
      // exist at all, not tallying anything within a specific window.
      const resp = await fetch(`${MeshApi.BASE}/scope-stats`);
      if (resp.ok) {
        const data = await resp.json();
        regionNames = (data.byRegion || []).map((r) => r.name).filter(Boolean);
      }
    } catch {
      // CoreScope unreachable — fall through to the local-data fallback below.
    }
    if (regionNames.length === 0 && S.currentGeojson) {
      const seen = new Set();
      for (const f of S.currentGeojson.features) {
        for (const s of repeaterScopesOf(f.properties)) seen.add(s);
      }
      regionNames = Array.from(seen).sort();
    }
    if (regionNames.length === 0) return; // nothing to filter by yet, on this instance

    for (const name of regionNames) scopeFilterState[name] = false;
    scopeFilterState["unscoped"] = false;

    const scopeFilterControl = L.control({ position: "topright" });
    scopeFilterControl.onAdd = function () {
      const div = L.DomUtil.create("div", "scope-filter-control");
      const rows =
        regionNames.map((name) => `<label><input type="checkbox" data-scope="${escapeHtml(name)}"> ${escapeHtml(name)}</label>`).join("") +
        `<label><input type="checkbox" data-scope="unscoped"> Unscoped</label>`;
      div.innerHTML = window.HopReachMapControls.collapsibleHtml("Filter by region scope", rows, "region-scope-filter");
      L.DomEvent.disableClickPropagation(div);
      window.HopReachMapControls.wireCollapsible(div);
      div.querySelectorAll("input[type=checkbox]").forEach((input) => {
        input.addEventListener("change", (e) => {
          const name = e.target.dataset.scope;
          const wasFiltering = scopeFilterActive();
          scopeFilterState[name] = e.target.checked;
          renderFilteredRepeaters();
          if (name !== "unscoped") {
            if (e.target.checked) renderScopeOverlay(name);
            else clearScopeOverlay(name);
          }
          // The main "Estimated coverage" raster is the union of EVERY
          // repeater, so it drowns out the per-scope overlays the moment a
          // filter is on — swap it out while any scope box is ticked and
          // back in once the last one is unticked. Only on the on/off
          // transition (not every click), so a coverage choice the user
          // makes mid-filter isn't fought over; and never during Simulate
          // mode, which force-hides coverage behind its own snapshot (see
          // applySimulateDeclutter) that this would corrupt.
          const nowFiltering = scopeFilterActive();
          if (nowFiltering !== wasFiltering && !S.simDeclutterSnapshot) {
            setCoverageVisible(!nowFiltering);
          }
        });
      });
      return div;
    };
    scopeFilterControl.addTo(map);
  }
  initScopeFilterControl();

  // Always available, regardless of mode (Plan/Simulate/neither) — unlike
  // the Plan panel's own "show all neighbours" (planned repeaters'
  // predicted links only, see planner.js's allNeighborsLayer), this draws
  // every REAL repeater's actual CoreScope-observed reach at once: the
  // union of every currently-known real link, not a prediction. Both
  // start unchecked — a busy region drawing every link/marker
  // individually at once is a lot of visual noise to default to.
  function initMapDisplayControl() {
    // Starts collapsed (unlike collapsibleHtml's own default) — this is a
    // secondary/advanced control, and expanded-by-default was pushing the
    // topright control stack tall enough to visually overlap the
    // bottom-right legend on a typical viewport. Only seeds the default
    // once; a user's own explicit expand/collapse (see wireCollapsible)
    // still persists and wins from then on.
    const MAP_DISPLAY_COLLAPSE_KEY = "hopreach.mapControlCollapsed.map-display";
    if (localStorage.getItem(MAP_DISPLAY_COLLAPSE_KEY) === null) {
      localStorage.setItem(MAP_DISPLAY_COLLAPSE_KEY, "1");
    }
    const displayControl = L.control({ position: "topright" });
    displayControl.onAdd = function () {
      const div = L.DomUtil.create("div", "map-display-control");
      const body = `
        <label><input type="checkbox" id="show-all-real-neighbors-toggle"> Show all neighbours (observed)</label>
        <label><input type="checkbox" id="disable-clustering-toggle"> Disable marker clustering</label>
      `;
      div.innerHTML = window.HopReachMapControls.collapsibleHtml("Map display", body, "map-display");
      L.DomEvent.disableClickPropagation(div);
      window.HopReachMapControls.wireCollapsible(div);
      div.querySelector("#show-all-real-neighbors-toggle").addEventListener("change", (e) => {
        if (window.HopReachPlanner) window.HopReachPlanner.setShowAllRealNeighbors(e.target.checked);
      });
      div.querySelector("#disable-clustering-toggle").addEventListener("change", (e) => {
        setClusteringDisabled(e.target.checked);
      });
      return div;
    };
    displayControl.addTo(map);
  }
  initMapDisplayControl();

  function relativeTime(iso) {
    if (!iso) return "never";
    const diffMs = Date.now() - new Date(iso).getTime();
    const mins = Math.round(diffMs / 60000);
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.round(mins / 60);
    if (hours < 48) return `${hours}h ago`;
    return `${Math.round(hours / 24)}d ago`;
  }

  // Exposed globally: planner.js appends a neighbours section to this same
  // popup (rather than opening a second, separate box) once it's fetched —
  // see the map's popupopen handler in planner.js.
  function popupHtml(props) {
    const status = props.status;
    return `
      <div class="popup-status ${status}">${status}</div>
      <div class="popup-title">${escapeHtml(props.name)}</div>
      <div class="popup-row"><span>Last heard</span><span>${relativeTime(props.last_heard)}</span></div>
      <div class="popup-row"><span>First seen</span><span>${props.first_seen ? new Date(props.first_seen).toLocaleDateString() : "–"}</span></div>
      <div class="popup-row"><span>Relays (1h / 24h)</span><span>${props.relay_count_1h ?? "–"} / ${props.relay_count_24h ?? "–"}</span></div>
      <div class="popup-row"><span>Adverts seen</span><span>${props.advert_count ?? "–"}</span></div>
      <div class="popup-row"><span>Elevation</span><span>${props.elevation_m ?? "–"} m</span></div>
      ${scopeRowsHtml(props)}
      <div class="popup-row"><span>Key</span><span>${escapeHtml((props.public_key || "").slice(0, 12))}</span></div>
      ${calibrationRowHtml(props)}
      ${props.public_key ? `<button type="button" class="popup-focus" data-pubkey="${escapeHtml(props.public_key)}" data-name="${escapeHtml(props.name || "")}">Show only this repeater's coverage</button>` : ""}
    `;
  }

  // default_scope (self-reported, often absent — see the map's own scope
  // filter above) and observed_scopes (every region decoded from this
  // repeater's own real packets' cryptographic transport codes —
  // MeshCore's actual region-scoping mechanism, not a guess from channel
  // names — see corescope.ObservedScopes, off by default) are shown
  // separately, not merged: they can legitimately disagree, and that
  // disagreement is itself useful information, not noise to hide.
  // observed_scopes can be more than one region — a real repeater can have
  // several enabled at once. Falls back to the older inferred_scopes
  // property for one release (see repeaterScopesOf's own comment).
  function scopeRowsHtml(props) {
    const observed = props.observed_scopes || props.inferred_scopes || [];
    if (!props.default_scope && observed.length === 0) return "";
    const rows = [];
    if (props.default_scope) {
      rows.push(`<div class="popup-row"><span>Scope (reported)</span><span>${escapeHtml(props.default_scope)}</span></div>`);
    }
    if (observed.length > 0) {
      rows.push(`<div class="popup-row"><span>Scope${observed.length > 1 ? "s" : ""} (observed)</span><span>${escapeHtml(observed.join(", "))}</span></div>`);
    }
    return rows.join("");
  }

  // Shown whenever the server computed a calibration score for this
  // repeater, regardless of which position mode is currently displayed —
  // the correction (or lack of one) should always be visible, never silent.
  function calibrationRowHtml(props) {
    if (props.calibration_score_before == null) return "";
    const detail = props.calibrated
      ? `moved ${props.calibration_offset_m} m (score ${props.calibration_score_before} → ${props.calibration_score_after})`
      : `not adjusted (score ${props.calibration_score_before})`;
    return `<div class="popup-row"><span>Calibration</span><span>${detail}</span></div>`;
  }

  function formatEta(seconds) {
    if (seconds == null || !isFinite(seconds) || seconds < 0) return null;
    if (seconds < 60) return "<1m";
    const mins = Math.round(seconds / 60);
    if (mins < 60) return `~${mins}m`;
    const hours = Math.floor(mins / 60);
    const remMins = mins % 60;
    return `~${hours}h ${remMins}m`;
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[c]));
  }

  function showError(msg) {
    const banner = document.getElementById("error-banner");
    banner.textContent = msg;
    banner.style.display = "block";
  }

  function addCoverageLegend(freqMHz) {
    if (S.legendControl) {
      map.removeControl(S.legendControl);
    }
    S.legendControl = L.control({ position: "bottomright" });
    S.legendControl.onAdd = function () {
      const div = L.DomUtil.create("div", "legend");
      // Item 14 — title/bar/labels/opacity stay always visible (the part
      // anyone actually needs at a glance); the explanatory note goes
      // behind its own small disclosure, collapsed by default (unlike the
      // shared map-control-header/collapsibleHtml default of expanded —
      // this one specific control wants the opposite starting state).
      const noteCollapsed = localStorage.getItem("hopreach.mapControlCollapsed.legend-note") !== "0";
      div.innerHTML = `
        <div class="legend-title">Estimated coverage (${freqMHz} MHz)</div>
        <div class="legend-bar"></div>
        <div class="legend-labels"><span>marginal signal</span><span>strong signal</span></div>
        <div class="legend-opacity">
          <label for="coverage-opacity">Opacity</label>
          <input type="range" id="coverage-opacity" min="0" max="100" value="100">
        </div>
        <div class="map-control-header" data-storage-key="legend-note">
          <span>Details</span>
          <span class="map-control-chevron">${noteCollapsed ? "▸" : "▾"}</span>
        </div>
        <div class="map-control-body${noteCollapsed ? " hidden" : ""}">
          <div class="legend-note">Terrain-aware estimate (free-space path loss + knife-edge diffraction over real elevation data). Best server per point — not foliage/building-aware.</div>
        </div>
      `;
      L.DomEvent.disableClickPropagation(div);
      L.DomEvent.disableScrollPropagation(div);
      div.querySelector("#coverage-opacity").addEventListener("input", (e) => {
        S.coverageTileOverlays.forEach((o) => o.setOpacity(e.target.value / 100));
      });
      window.HopReachMapControls.wireCollapsible(div);
      return div;
    };
    S.legendControl.addTo(map);
  }

  function renderFilteredRepeaters(fitBounds) {
    if (!S.currentGeojson) return;
    const filtered = { type: "FeatureCollection", features: S.currentGeojson.features.filter((f) => matchesScopeFilter(f.properties)) };

    if (S.clusters) {
      map.removeLayer(S.clusters);
    }
    S.clusters = S.clusteringDisabled ? L.featureGroup() : L.markerClusterGroup({ maxClusterRadius: 45 });
    S.drawnAt = new Map(); // public_key -> where its marker is drawn (repeaterLatLng)
    const layer = L.geoJSON(filtered, {
      pointToLayer: (feature, latlng) =>
        L.circleMarker(drawnAt(feature.properties, latlng), {
          radius: 7,
          fillColor: statusColor[feature.properties.status] || statusColor.silent,
          color: markerRing,
          weight: 1.5,
          fillOpacity: 0.9,
        }),
      onEachFeature: (feature, layer) => {
        layer.bindPopup(popupHtml(feature.properties));
      },
    });
    S.clusters.addLayer(layer);
    map.addLayer(S.clusters);
    if (fitBounds && filtered.features.length > 0) {
      map.fitBounds(S.clusters.getBounds(), { padding: [30, 30], maxZoom: 10 });
    }
    // planner.js (loaded after this script) hooks in here to attach
    // neighbour-hover behaviour to the currently-visible real repeater
    // markers, and to get the plain-data list it needs for the planning
    // tools. Re-runs on every filter change too, since hidden repeaters
    // shouldn't be hoverable.
    if (typeof window.onRepeatersLoaded === "function") {
      window.onRepeatersLoaded(filtered, layer);
    }
    map.fire("repeatersrendered"); // focus-view.js re-checks its repeater's point
  }

  function drawnAt(props, latlng) {
    const ll = displayedLatLng(props, latlng);
    if (props.public_key) S.drawnAt.set(props.public_key, ll);
    return ll;
  }

  // Where a repeater's marker is drawn right now, recorded as it is drawn, so
  // the single-repeater view (focus-view.js) computes from that exact point;
  // null when it isn't drawn (gone, or hidden by the scope filter).
  function repeaterLatLng(pubkey) {
    return (S.drawnAt && S.drawnAt.get(pubkey)) || null;
  }

  function setClusteringDisabled(disabled) {
    S.clusteringDisabled = disabled;
    renderFilteredRepeaters(false); // rebuild in the new mode, keeping the current view
  }

  function loadRepeaters() {
    fetch(`${cfg.dataUrl}?t=${Date.now()}`)
      .then((r) => {
        if (!r.ok) throw new Error(`${cfg.dataUrl}: HTTP ${r.status}`);
        return r.json();
      })
      .then((geojson) => {
        const isFirstLoad = !S.lastGeneratedAt;
        S.currentGeojson = geojson;
        // A shared plan brings its own view (planner.js).
        renderFilteredRepeaters(isFirstLoad && !new URLSearchParams(location.search).has("plan"));
      })
      .catch((err) => {
        console.error(err);
        showError(`Could not load repeater data: ${err.message}`);
      });
  }

  // Returns the coverage sub-object (image/bounds/assumptions) matching the
  // currently selected "Map detail" mode, falling back to standard if that
  // particular pass isn't available for some reason (e.g. it failed
  // server-side, or an older meta.json predates it).
  function currentCoverageMeta() {
    if (!S.currentMeta || !S.currentMeta.coverage) return null;
    return S.currentMeta.coverage[S.positionMode] || S.currentMeta.coverage.standard;
  }

  // Coverage rasters are served pre-split into a grid of tiles (see
  // writeCoverageTiles in main.go), not one giant image: a single
  // Precision-resolution PNG can run into tens of thousands of pixels on
  // a side, past which many GPUs fall back to a much slower software
  // compositing path for that whole layer — the direct cause of visible
  // "chugging" on every pan/zoom, not just a slow initial load. Several
  // moderately-sized textures are cheap for the browser to composite
  // where one huge one isn't.
  function applyCoverageLayer() {
    const cm = currentCoverageMeta();
    if (!cm || !cm.tiles || cm.tiles.length === 0) return;
    // Rebuilding must not resurrect a layer that's currently meant to be
    // hidden (Simulate mode's declutter, an active scope filter, or a plain
    // manual untick) — a background meta refresh lands whenever a run
    // finishes, and the rebuilt layer has to come back in the state the old
    // one was in, not blanket-on. The very first build (a fresh instance
    // finishing its first-ever tier mid-visit) has no old layer to read, so
    // it defaults visible unless a state that hides coverage is already
    // active at that moment.
    let coverageWasVisible = !scopeFilterActive() && !S.simDeclutterSnapshot;
    if (S.coverageLayer) {
      coverageWasVisible = map.hasLayer(S.coverageLayer);
      layersControl.removeLayer(S.coverageLayer);
      map.removeLayer(S.coverageLayer);
    }

    // Always crisp (nearest-neighbour), regardless of tier. This used to be
    // smooth (bilinear) for Standard/Calibrated and crisp only for
    // Precision/Calibrated Precision, on the theory that a coarser raster
    // looks nicer smoothed — but bilinear upscaling doesn't just blur a
    // layer's own detail, it also shifts *where* a boundary visually
    // appears to sit relative to any other, sharply-rendered layer
    // overlapping it (a real repeater-observed case: Standard coverage
    // visibly sat "too high" next to Precision detail, and the same
    // effect showed switching Standard<->Precision on their own). Uniform
    // nearest-neighbour rendering keeps every tier's boundary at its real,
    // unshifted position relative to every other — worth the coarser
    // tiers looking blockier when zoomed in past their native resolution.
    S.coverageTileOverlays = cm.tiles.map((t) => {
      const b = t.bounds;
      const overlay = L.imageOverlay(`data/${t.image}?t=${Date.parse(S.currentMeta.generated_at)}`, [[b.South, b.West], [b.North, b.East]], {
        opacity: 1,
        interactive: false,
      });
      overlay.on("add", () => {
        const img = overlay.getElement();
        if (img) img.classList.add("coverage-crisp");
      });
      return overlay;
    });
    S.coverageLayer = L.layerGroup(S.coverageTileOverlays);
    if (coverageWasVisible) S.coverageLayer.addTo(map);
    layersControl.addOverlay(S.coverageLayer, "Estimated coverage");
    addCoverageLegend(cm.frequency_mhz);
  }

  // Builds the option list from whichever meta.coverage keys are actually
  // present, rather than hardcoding all four — keeps the frontend honest if
  // a pass ever fails server-side, and hides the control entirely if
  // there's no coverage data at all (shouldn't normally happen, standard is
  // always computed whenever there's any repeater to cover).
  function ensurePositionModeControl(coverage) {
    const available = MAP_DETAIL_OPTIONS.filter((o) => coverage && coverage[o.value]);
    if (available.length === 0) {
      if (S.positionModeControl) {
        map.removeControl(S.positionModeControl);
        S.positionModeControl = null;
      }
      S.positionMode = "standard";
      return;
    }
    if (!available.some((o) => o.value === S.positionMode)) {
      S.positionMode = "standard";
    }
    if (S.positionModeControl) {
      map.removeControl(S.positionModeControl);
      S.positionModeControl = null;
    }
    S.positionModeControl = L.control({ position: "topright" });
    S.positionModeControl.onAdd = function () {
      const div = L.DomUtil.create("div", "position-mode-control");
      const options = available.map((o) => `<option value="${o.value}">${o.label}</option>`).join("");
      div.innerHTML = window.HopReachMapControls.collapsibleHtml("Map detail", `<select id="position-mode-select">${options}</select>`, "map-detail");
      L.DomEvent.disableClickPropagation(div);
      window.HopReachMapControls.wireCollapsible(div);
      const select = div.querySelector("#position-mode-select");
      select.value = S.positionMode;
      select.addEventListener("change", (e) => {
        S.positionMode = e.target.value;
        localStorage.setItem(POSITION_MODE_KEY, S.positionMode);
        renderFilteredRepeaters();
        applyCoverageLayer();
      });
      return div;
    };
    S.positionModeControl.addTo(map);
  }

  function loadMeta() {
    fetch(`${cfg.metaUrl}?t=${Date.now()}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((meta) => {
        S.currentMeta = meta;
        S.lastGeneratedAt = meta.generated_at;
        document.getElementById("count-active").textContent = meta.counts.active;
        document.getElementById("count-degraded").textContent = meta.counts.degraded;
        document.getElementById("count-silent").textContent = meta.counts.silent;
        document.getElementById("last-updated").textContent =
          `Last updated: ${new Date(meta.generated_at).toLocaleString()}`;
        const versionTag = document.getElementById("version-tag");
        if (versionTag && meta.version) versionTag.textContent = `(${meta.version})`;

        if (meta.coverage) {
          ensurePositionModeControl(meta.coverage);
          applyCoverageLayer();
        }
        // Re-render any currently-checked scope overlay too — meta.json's
        // scope_coverage tiles can go from absent to present (or get
        // replaced by a fresher run) mid-poll, same as the main coverage
        // layer above.
        for (const name of Object.keys(scopeFilterState)) {
          if (scopeFilterState[name] && name !== "unscoped") renderScopeOverlay(name);
        }
      })
      .catch((err) => console.error("meta.json load failed", err));
  }

  function loadData() {
    loadRepeaters();
    loadMeta();
  }

  // Tracks progress.json's own `stage` so each transition (not just the
  // final done/error) triggers a data reload — the backend now writes
  // meta.json incrementally, one coverage tier at a time (see
  // cmd/hopreach/run.go's writeTier), specifically so a tier that's
  // already finished shows up here without waiting for the whole run
  // (every remaining tier included) to complete first.
  
  // A run that gets killed (OOM, a manual kill, a host reboot) never
  // reaches its own "done"/"error" write — progress.json just stops
  // updating, frozen mid-stage. Without treating that as stale, the
  // banner would show "still computing" forever for anyone loading the
  // page, even though nothing is actually running (confirmed in
  // production: a forced recompute OOM-killed mid-Precision-tier left
  // progress.json frozen on computing_coverage_precision). Generous
  // enough that a real (if slow) network-bound stage — a big DEM tile
  // fetch, a slow CoreScope response — doesn't false-positive.
  const PROGRESS_STALE_MS = 3 * 60 * 1000;

  function pollProgress() {
    fetch(`data/progress.json?t=${Date.now()}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((progress) => {
        const banner = document.getElementById("progress-banner");
        const stale = progress && progress.updated_at && Date.now() - Date.parse(progress.updated_at) > PROGRESS_STALE_MS;
        if (!progress || progress.stage === "done" || progress.stage === "error" || stale) {
          const wasShowing = !banner.classList.contains("hidden");
          banner.classList.add("hidden");
          if (wasShowing) {
            // A generation just finished, failed, or (per `stale` above)
            // was silently killed — refresh the map data either way.
            loadData();
          }
          S.lastProgressStage = null;
          return;
        }
        if (progress.stage !== S.lastProgressStage) {
          S.lastProgressStage = progress.stage;
          // Reaching a new stage means whichever stage came before it (if
          // any produced a coverage tier) just finished and wrote its own
          // update to meta.json — pick that up now rather than waiting for
          // "done".
          loadData();
        }
        banner.classList.remove("hidden");
        const eta = formatEta(progress.eta_seconds);
        const backendLabel = { cpu: "CPU", gpu: "GPU", remote_gpu: "Remote GPU" }[progress.backend];
        document.getElementById("progress-text").textContent =
          (backendLabel ? `[${backendLabel}] ` : "") +
          (progress.message || progress.stage) +
          (eta ? ` — ${eta} remaining` : "");
        document.getElementById("progress-fill").style.width = `${Math.max(2, progress.percent)}%`;
      })
      .catch(() => {});
  }

  loadData();
  pollProgress();
  setInterval(pollProgress, 2000);

  // Minimal surface for planner.js to hook into — it's loaded after this
  // script and has no other way to reach the map/layers control.
  // Simulate mode is about individual repeaters and the links between
  // them, and the two heaviest bits of the normal map actively get in its
  // way: the coverage raster tints the whole area the simulator is drawing
  // its own coloured lines over, and marker clustering collapses the very
  // repeaters being simulated into count bubbles (which, being markers
  // themselves, also swallow clicks meant for the simulated nodes). Both
  // are switched off on the way in and put back on the way out.
  //
  // Restores the snapshot rather than blanket re-enabling: someone who had
  // coverage off, or clustering already disabled, before opening the
  // simulator gets exactly that back, not a map reconfigured behind them.
  
  function setCoverageVisible(visible) {
    if (!S.coverageLayer) return;
    if (visible) S.coverageLayer.addTo(map);
    else map.removeLayer(S.coverageLayer);
    // The Plan panel's own "Estimated coverage" checkbox only re-syncs on
    // panel open / preview recompute (see planner.js syncCoverageToggles),
    // so an external toggle — the scope filter's auto-swap above — has to
    // reflect into it here or it goes stale while the panel is open. (The
    // floating layers control needs nothing: it tracks the layer's own
    // add/remove events.)
    const planBox = document.getElementById("plan-toggle-coverage");
    if (planBox) planBox.checked = visible;
  }

  function applySimulateDeclutter(on) {
    map.fire("simulatedeclutter", { on }); // focus-view.js steps aside for Simulate
    if (on) {
      if (S.simDeclutterSnapshot) return; // already applied — don't overwrite the real snapshot
      S.simDeclutterSnapshot = {
        coverageVisible: !!(S.coverageLayer && map.hasLayer(S.coverageLayer)),
        clusteringDisabled: S.clusteringDisabled,
      };
      setCoverageVisible(false);
      if (!S.clusteringDisabled) setClusteringDisabled(true);
    } else {
      if (!S.simDeclutterSnapshot) return;
      const snap = S.simDeclutterSnapshot;
      S.simDeclutterSnapshot = null;
      // If a scope filter was ticked while simulating, leaving Simulate
      // mode must land in the same place ticking it outside would have:
      // main coverage swapped out for the per-scope overlays, whatever the
      // pre-Simulate snapshot says.
      setCoverageVisible(snap.coverageVisible && !scopeFilterActive());
      if (S.clusteringDisabled !== snap.clusteringDisabled) setClusteringDisabled(snap.clusteringDisabled);
    }
    // The "Disable marker clustering" checkbox lives in its own map control
    // and is the user's view of this state, so it has to follow.
    const box = document.getElementById("disable-clustering-toggle");
    if (box) box.checked = S.clusteringDisabled;
  }

  window.MCCoverageMap = {
    map,
    layersControl,
    popupHtml,
    getPositionMode: () => S.positionMode,
    usesCalibratedPositions,
    currentCoverageMeta,
    setClusteringDisabled,
    applySimulateDeclutter,
    setCoverageVisible,
    repeaterLatLng,
    // coverageLayer is reassigned on every recompute, so a live check
    // rather than a cached reference — a stale boolean here would leave
    // the Plan panel's own checkbox out of sync after a background refresh.
    isCoverageVisible: () => !!(S.coverageLayer && map.hasLayer(S.coverageLayer)),
  };
})();
