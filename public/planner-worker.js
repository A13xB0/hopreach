// Computes a coverage-preview raster for a set of planned repeater sites,
// off the main thread so dragging a marker never janks the map. Mirrors
// coverage.go's coverageRaster/coverageRow, scaled down to a modest preview
// size since this runs live on every edit rather than once a day. Also
// predicts each planned site's neighbours (other planned sites + nearby
// real repeaters) using the same terrain grid, since there's no observed
// radio data for a site that doesn't exist yet — unlike real repeaters,
// whose neighbours come from CoreScope's own reach data (see planner.js).
importScripts("wasm_exec.js", "wasm-bridge.js", "png.js", "terrain.js", "propagation.js", "clutter.js", "meshsim-scenario.js", "meshsim-bridge.js");

// The real (nightly, server-side) map searches out to the full link-budget
// range (often ~100km) because it's computed once a day over the whole
// region. A live preview recomputed on every marker drag can't afford
// that: at DEM_ZOOM≈11 a single 100km-radius site needs 250+ elevation
// tiles just to start. Cap the preview's search radius and use a coarser
// zoom — plenty to judge "does this fill the gap", not meant to reproduce
// the full map's extreme-range hilltop cases. A one-off request (the
// single-repeater view) can pass maxRangeKm to take the full range instead.
const PREVIEW_MAX_RANGE_KM = 35;
const PREVIEW_ZOOM_CAP = 10;
const MAX_NEIGHBORS_PER_SITE = 8;

// How a site's own antenna does. A height someone has set stands on its own;
// otherwise a real repeater has what the server worked out for it.
const heightOf = (s, p) => s.antennaHeightM ?? s.fittedHeightM ?? p.antennaHeightM;
const gainOf = (s) => (s.antennaHeightM == null && s.fittedGainDb) || 0;

self.onmessage = async (e) => {
  // Both hang off the same compiled module (wasm/main.go registers
  // propagation/demgrid and calls registerMeshsim for the simulator), so
  // this is one load — connect-repeaters checks its finished route with
  // the simulator, see checkRoute.
  try {
    await Propagation.ready; // wasm/main.go's exports must be registered before any handler below touches them
    await MeshSim.ready;
  } catch (err) {
    // A rejection here never reaches the page's Worker.onerror, so say so.
    const { generation, kind } = e.data;
    self.postMessage({ generation, kind, type: "error", message: `Could not load the propagation engine: ${err.message || err}` });
    return;
  }
  if (e.data.kind === "connect") return handleConnect(e.data);
  if (e.data.kind === "area-coverage") return handleAreaCoverage(e.data);
  return handlePreview(e.data);
};

async function handlePreview({ generation, sites, realRepeaters, config, imageWidth, maxRangeKm }) {

  if (!sites || sites.length === 0) {
    self.postMessage({ generation, type: "result", empty: true });
    return;
  }

  try {
    const propagation = config.propagation;
    // maxRangeKm: the single-repeater view (focus-view.js) asks for the link
    // budget (up to its own cap), as the server map uses, not the planner's.
    const budgetKm = Propagation.linkBudgetMaxRangeKm(propagation);
    const rangeKm = Math.min(budgetKm, maxRangeKm || PREVIEW_MAX_RANGE_KM);
    const zoom = Math.min(config.demZoom, PREVIEW_ZOOM_CAP);

    const kmPerDegLat = 110.574;
    let south = Infinity, north = -Infinity, west = Infinity, east = -Infinity;
    for (const s of sites) {
      const kmPerDegLon = Math.max(1, 111.32 * Math.cos((s.lat * Math.PI) / 180));
      const latPad = rangeKm / kmPerDegLat;
      const lonPad = rangeKm / kmPerDegLon;
      south = Math.min(south, s.lat - latPad);
      north = Math.max(north, s.lat + latPad);
      west = Math.min(west, s.lon - lonPad);
      east = Math.max(east, s.lon + lonPad);
    }
    const bounds = { south, north, west, east };

    self.postMessage({ generation, type: "status", message: "Loading terrain…" });
    const grid = await Terrain.buildLocalGrid(config.demTileURLBase, zoom, bounds);

    const resolvedSites = sites.map((s) => {
      const groundM = grid.at(s.lat, s.lon);
      // isReal/label distinguish a personally-adjusted real repeater (see
      // planner.js's overrides) from a brand-new planned site, so it shows
      // up correctly (real name, "observed"-style styling) when it's
      // *another* site's predicted neighbour, not just when it's the
      // subject of its own prediction.
      return { id: s.id, lat: s.lat, lon: s.lon, txHeightM: groundM + heightOf(s, propagation), gainDb: gainOf(s), isReal: !!s.isReal, label: s.label || null };
    });

    // --- neighbour prediction (cheap compared to the raster below) ---
    const neighbors = {};
    // resolvedSiteIds also covers real repeaters that have been personally
    // adjusted (their pubkey reused as the site id, see planner.js) — such
    // a repeater must only appear once, via its resolvedSites entry (which
    // has the adjusted position/height), not again via realCandidates at
    // its stale original position.
    const resolvedSiteIds = new Set(resolvedSites.map((s) => s.id));
    const realCandidates = (realRepeaters || []).filter((r) => {
      if (resolvedSiteIds.has(r.id)) return false;
      const kmPerDegLon = Math.max(1, 111.32 * Math.cos((r.lat * Math.PI) / 180));
      return r.lat >= bounds.south && r.lat <= bounds.north && r.lon >= bounds.west && r.lon <= bounds.east && kmPerDegLon > 0;
    });
    for (const s of resolvedSites) {
      const candidates = [];
      for (const other of resolvedSites) {
        if (other.id === s.id) continue;
        candidates.push({ id: other.id, label: other.label, isReal: other.isReal, lat: other.lat, lon: other.lon });
      }
      for (const r of realCandidates) {
        candidates.push({ id: r.id, label: r.label, isReal: true, lat: r.lat, lon: r.lon });
      }

      const found = [];
      for (const c of candidates) {
        const d = Propagation.haversineKm(s.lat, s.lon, c.lat, c.lon);
        if (d > rangeKm || d < 0.01) continue;
        const margin = Propagation.pathMargin(grid, propagation, s.lat, s.lon, s.txHeightM, c.lat, c.lon, d) + s.gainDb;
        if (margin >= 0) {
          found.push({ id: c.id, label: c.label, isReal: c.isReal, lat: c.lat, lon: c.lon, distanceKm: d, marginDb: margin });
        }
      }
      found.sort((a, b) => b.marginDb - a.marginDb);
      neighbors[s.id] = found.slice(0, MAX_NEIGHBORS_PER_SITE);
    }

    // --- coverage raster ---
    const avgLat = (south + north) / 2;
    const kmPerDegLon = 111.32 * Math.cos((avgLat * Math.PI) / 180);
    const widthKm = (east - west) * kmPerDegLon;
    const heightKm = (north - south) * kmPerDegLat;
    const imageHeight = Math.max(1, Math.round(imageWidth * (heightKm / widthKm)));

    const margins = new Float32Array(imageWidth * imageHeight).fill(NaN);
    // Which sites reach each pixel, one bit each (the first 32 sites).
    const reach = new Uint32Array(imageWidth * imageHeight);

    const lostAt = await HopClutter.load(propagation);
    for (let py = 0; py < imageHeight; py++) {
      const lat = north - ((py + 0.5) / imageHeight) * (north - south);
      for (let px = 0; px < imageWidth; px++) {
        const lon = west + ((px + 0.5) / imageWidth) * (east - west);
        const lost = lostAt(lat, lon);
        let best = -Infinity;
        for (let i = 0; i < resolvedSites.length; i++) {
          const s = resolvedSites[i];
          const d = Propagation.haversineKm(lat, lon, s.lat, s.lon);
          if (d > rangeKm || d < 0.01) continue;
          const m = Propagation.pathMargin(grid, propagation, s.lat, s.lon, s.txHeightM, lat, lon, d) + s.gainDb - lost;
          if (m > best) best = m;
          if (m >= 0 && i < 32) reach[py * imageWidth + px] |= 1 << i;
        }
        if (best >= 0) margins[py * imageWidth + px] = best;
      }
      if (py % 5 === 0 || py === imageHeight - 1) {
        self.postMessage({ generation, type: "progress", done: py + 1, total: imageHeight });
      }
    }

    self.postMessage(
      {
        generation,
        type: "result",
        bounds,
        imageWidth,
        imageHeight,
        marginGreenDb: propagation.marginGreenDb,
        margins: margins.buffer,
        reach: reach.buffer,
        siteIds: resolvedSites.map((s) => s.id),
        neighbors,
        failedTiles: grid.failedTiles,
        rangeCappedKm: rangeKm < budgetKm ? rangeKm : null, // searched less far than the link budget reaches
      },
      [margins.buffer, reach.buffer]
    );
  } catch (err) {
    self.postMessage({ generation, type: "error", message: err.message || String(err) });
  }
}

// --- connect two repeaters: a route that works, with the fewest relays ---
//
// A real global-optimum placement search is intractable (it's a
// geometric Steiner-tree-like problem); this is a heuristic that mirrors
// how a human would actually plan it: lean on existing infrastructure
// first (a BFS reachability graph over real repeaters, same predicted-
// margin test as neighbour prediction above), and only invent new sites
// to bridge a genuine gap, walking the straight line between the closest
// bridgeable pair of already-reachable repeaters and biasing each new
// candidate toward higher local ground (real masts do better on hills).
//
// Fewest relays alone is the wrong objective, though, and used to be the
// only one. The greedy step takes the farthest candidate that clears the
// link-budget bar — that's precisely what keeps hop count down, and it's
// also what makes every hop as weak as the bar allows. With the bar at
// 0 dB (bare demodulation threshold) it reliably produced routes hanging
// on ~1 dB hops: connected on paper, unusable through ordinary fading.
//
// So the search runs once per quality target (CONNECT_QUALITY_TARGETS_DB,
// best first) and every route it finds — across all passes — is simulated
// with the real meshsim engine (see checkRoute). The ranking then puts
// working routes ahead of cheap ones: reliability tier, then fewest new
// relays, then most headroom. The 0 dB pass still runs, so a pair is never
// declared unbridgeable just because it can't be bridged nicely; that
// route simply ranks below a sturdier one when a sturdier one exists.
const CONNECT_MAX_RANGE_KM = 35; // same rationale as PREVIEW_MAX_RANGE_KM
const CONNECT_ZOOM_CAP = 10;
const CONNECT_DEFAULT_MAX_NEW_SITES = 6;
const CONNECT_CORRIDOR_PAD_KM = 40; // margin around the A-B box for the existing-repeater graph + candidate search
// Every reachable pair (up to this bound) is tried, not just the closest
// one — see the "multiple attempts, multiple paths" comment below.
const CONNECT_MAX_PAIRS_TRIED = 40;
// How many distinct route options to hand back for the user to choose
// between, ranked fewest-new-sites-first.
const CONNECT_MAX_PATH_OPTIONS = 3;
// Quality passes, best first. The search takes the FARTHEST candidate that
// clears the bar (that's what minimises hop count), so whatever bar it's
// given is roughly the margin the resulting hops land on — a 0 dB bar
// produces routes held together by ~1 dB hops, which are "connected" only
// in the sense that the link budget didn't quite go negative. 12 dB is
// comfortable through ordinary fading, 6 dB is workable, 0 dB is the old
// behaviour and stays as a last resort so a bridgeable pair is never
// reported unbridgeable just because it can't be done nicely.
const CONNECT_QUALITY_TARGETS_DB = [12, 6, 0];
// A hop below this is flagged (and demoted) even when every simulated
// trial delivered — it has essentially no headroom for fading. Matches
// MARGINAL_HOP_DB in planner.js, which words the same threshold for the
// user.
const CONNECT_GOOD_MARGIN_DB = 5;

async function handleConnect({ generation, pointA, pointB, realRepeaters, config, maxNewSites }) {
  const post = (msg) => self.postMessage({ generation, kind: "connect", ...msg });
  const siteCap = maxNewSites > 0 ? maxNewSites : CONNECT_DEFAULT_MAX_NEW_SITES;
  try {
    const propagation = config.propagation;
    const rangeKm = Math.min(Propagation.linkBudgetMaxRangeKm(propagation), CONNECT_MAX_RANGE_KM);
    const zoom = Math.min(config.demZoom, CONNECT_ZOOM_CAP);

    const kmPerDegLat = 110.574;
    const midLat = (pointA.lat + pointB.lat) / 2;
    const kmPerDegLon = Math.max(1, 111.32 * Math.cos((midLat * Math.PI) / 180));
    const latPad = CONNECT_CORRIDOR_PAD_KM / kmPerDegLat;
    const lonPad = CONNECT_CORRIDOR_PAD_KM / kmPerDegLon;
    const bounds = {
      south: Math.min(pointA.lat, pointB.lat) - latPad,
      north: Math.max(pointA.lat, pointB.lat) + latPad,
      west: Math.min(pointA.lon, pointB.lon) - lonPad,
      east: Math.max(pointA.lon, pointB.lon) + lonPad,
    };

    post({ type: "status", message: "Loading terrain…" });
    const grid = await Terrain.buildLocalGrid(config.demTileURLBase, zoom, bounds);

    const groundAt = (lat, lon) => grid.at(lat, lon);
    const txHeightAt = (lat, lon) => groundAt(lat, lon) + propagation.antennaHeightM;
    function marginBetween(fromLat, fromLon, toLat, toLon) {
      const d = Propagation.haversineKm(fromLat, fromLon, toLat, toLon);
      if (d < 0.01 || d > rangeKm) return -Infinity;
      return Propagation.pathMargin(grid, propagation, fromLat, fromLon, txHeightAt(fromLat, fromLon), toLat, toLon, d);
    }

    // Only consider real repeaters inside the search corridor — keeps
    // this bounded, same capping philosophy as the preview/LOS tools.
    const candidates = (realRepeaters || []).filter(
      (r) => r.lat >= bounds.south && r.lat <= bounds.north && r.lon >= bounds.west && r.lon <= bounds.east && r.id !== pointA.id && r.id !== pointB.id
    );
    const nodes = [pointA, pointB, ...candidates];
    const nodeById = new Map(nodes.map((n) => [n.id, n]));

    // Every pairwise margin computed here is also exactly what the
    // route check below needs to build a simulator scenario, and each one
    // is a full terrain walk — so keep them rather than recomputing the
    // same corridor from scratch once per route option or quality pass.
    const pairMargins = new Map(); // "idA|idB" (sorted) -> best-direction margin dB
    const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

    post({ type: "status", message: `Checking existing infrastructure (${nodes.length} repeaters)…` });
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const n1 = nodes[i], n2 = nodes[j];
        // Either direction clearing counts as connected — real masts
        // share the same default antenna height in this model, so
        // genuine asymmetry is rare, and this matches how the rest of
        // the planning tools already treat predicted links.
        const best = Math.max(
          marginBetween(n1.lat, n1.lon, n2.lat, n2.lon),
          marginBetween(n2.lat, n2.lon, n1.lat, n1.lon)
        );
        pairMargins.set(pairKey(n1.id, n2.id), best);
      }
    }

    // Which existing-repeater links count as usable depends on how much
    // headroom we're insisting on, so the graph is rebuilt per quality
    // pass — cheap, because it's only re-thresholding margins already
    // computed above, no further terrain work.
    function adjacencyFor(targetDb) {
      const adj = new Map(nodes.map((n) => [n.id, []]));
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const n1 = nodes[i], n2 = nodes[j];
          if (pairMargins.get(pairKey(n1.id, n2.id)) >= targetDb) {
            adj.get(n1.id).push(n2.id);
            adj.get(n2.id).push(n1.id);
          }
        }
      }
      return adj;
    }

    // --- check a proposed route with the actual simulator ----------------
    //
    // The search above only ever asks "is this hop's margin >= 0?", which
    // is the bare demodulation threshold — a hop scraping in at 0.2 dB
    // counts exactly the same as one with 25 dB of headroom, even though
    // the first won't survive ordinary fading. Rather than invent a second
    // rule of thumb for "strong enough", hand the finished route to the
    // same meshsim engine the Simulate panel uses and let it answer
    // empirically: flood a packet from one end and see how often the other
    // end actually receives it.
    //
    // That works because a scenario carries per-link channel noise (see
    // meshsim-scenario.js) — a marginal link genuinely varies between
    // seeded trials, so N trials give a reliability figure rather than a
    // single over-confident yes. It also picks up the things pure link
    // budget can't see at all: relay timing, duty cycle, the hop limit, and
    // collisions between the route's own relays and the surrounding real
    // repeaters (which are included for exactly that reason — a lone chain
    // in an empty world would never collide with anything and the check
    // would be theatre).
    const ROUTE_CHECK_TRIALS = 5;
    const ROUTE_CHECK_PAYLOAD_BYTES = 32;
    const ROUTE_CHECK_SIM_MS = 60000;

    function marginForPair(n1, n2) {
      const cached = pairMargins.get(pairKey(n1.id, n2.id));
      if (cached !== undefined) return cached;
      const m = Math.max(
        marginBetween(n1.lat, n1.lon, n2.lat, n2.lon),
        marginBetween(n2.lat, n2.lon, n1.lat, n1.lon)
      );
      pairMargins.set(pairKey(n1.id, n2.id), m);
      return m;
    }

    function checkRoute(chain) {
      const model = self.HopReachMeshModel;
      const prefs = model.defaultPrefs();
      const sf = prefs.radio.sf;

      // Weakest hop along the route itself — reported separately from the
      // simulation because it's the specific, actionable "this hop is the
      // problem" number, whereas delivery is a property of the whole route.
      let weakest = null;
      for (let i = 0; i + 1 < chain.length; i++) {
        const from = chain[i], to = chain[i + 1];
        const marginDb = marginForPair(from, to);
        if (!weakest || marginDb < weakest.marginDb) {
          weakest = {
            marginDb,
            fromLabel: from.label || (from.isNew ? "new relay" : from.id),
            toLabel: to.label || (to.isNew ? "new relay" : to.id),
            km: Propagation.haversineKm(from.lat, from.lon, to.lat, to.lon),
          };
        }
      }

      // The route plus the surrounding real repeaters, which relay and
      // contend just as they would in reality.
      const simNodes = [...chain];
      const seen = new Set(chain.map((n) => n.id));
      for (const n of nodes) {
        if (!seen.has(n.id)) simNodes.push(n);
      }

      const links = [];
      for (let i = 0; i < simNodes.length; i++) {
        for (let j = i + 1; j < simNodes.length; j++) {
          const marginDb = marginForPair(simNodes[i], simNodes[j]);
          if (marginDb < 0) continue;
          const snrDb = model.approxSnrFromMargin(marginDb, sf);
          links.push({ from: i, to: j, snrDb });
          links.push({ from: j, to: i, snrDb });
        }
      }

      const scenario = {
        nodes: simNodes.map(() => ({ prefs, canRelay: true })),
        links,
        channel: model.channel(),
      };
      const destIndex = chain.length - 1;
      const messages = [{ origin: 0, sendAtMs: 0, payloadLen: ROUTE_CHECK_PAYLOAD_BYTES }];

      let delivered = 0;
      for (let seed = 1; seed <= ROUTE_CHECK_TRIALS; seed++) {
        const report = MeshSim.run(scenario, messages, seed, ROUTE_CHECK_SIM_MS);
        const got = (report.receptions || []).some(
          (r) => r.node === destIndex && model.isCanonicalDelivery(r)
        );
        if (got) delivered++;
      }

      return {
        trials: ROUTE_CHECK_TRIALS,
        delivered,
        hops: Math.max(0, chain.length - 1),
        weakestHop: weakest,
      };
    }

    function bfsPath(startId, targetId, adjacency) {
      if (startId === targetId) return [startId];
      const visited = new Set([startId]);
      const prev = new Map();
      const queue = [startId];
      while (queue.length) {
        const cur = queue.shift();
        for (const next of adjacency.get(cur) || []) {
          if (visited.has(next)) continue;
          visited.add(next);
          prev.set(next, cur);
          if (next === targetId) {
            const path = [next];
            while (prev.has(path[0])) path.unshift(prev.get(path[0]));
            return path;
          }
          queue.push(next);
        }
      }
      return null;
    }

    function reachableSet(startId, adjacency) {
      const visited = new Set([startId]);
      const queue = [startId];
      while (queue.length) {
        const cur = queue.shift();
        for (const next of adjacency.get(cur) || []) {
          if (!visited.has(next)) {
            visited.add(next);
            queue.push(next);
          }
        }
      }
      return visited;
    }

    const toChainPoint = (n) => ({ id: n.id, lat: n.lat, lon: n.lon, label: n.label, isReal: true, isNew: false });

    // Ids have to be unique across the whole search, not just within one
    // route: checkRoute caches computed margins by node-id pair, so a
    // second route reusing "relay-0" for a site somewhere else entirely
    // would read back the first route's margin for it. That produced
    // hops reported at impossible values (a -15 dB "link" the search would
    // never have built) and, worse, fed the ranking bad numbers.
    let relaySeq = 0;

    function chainFor(bridge, a, b, adjacency) {
      const pathA = bfsPath(pointA.id, a.id, adjacency) || [a.id];
      const pathB = bfsPath(b.id, pointB.id, adjacency) || [b.id];
      return [
        ...pathA.map((id) => toChainPoint(nodeById.get(id))),
        ...bridge.map((site) => ({ id: `relay-${relaySeq++}`, lat: site.lat, lon: site.lon, label: null, isReal: false, isNew: true })),
        ...pathB.slice(1).map((id) => toChainPoint(nodeById.get(id))),
      ];
    }

    // Search candidate positions along the great-circle from `from`
    // toward `to`, farthest first, each with a small local search biased
    // toward higher ground. Returns the farthest candidate with positive
    // margin back to `from`, or null if nothing along the path works.
    //
    // The local search radius/angular resolution matter a lot in real
    // mountainous terrain: a valley or pass that a relay could actually see
    // through is often wider than a couple of km, and can be a fairly
    // narrow angular slice around a candidate point — too tight a radius or
    // too few angles searched can miss it entirely even though a real,
    // usable site sits just a few km off the direct line (confirmed by
    // reproducing a real Highlands route that a narrower search couldn't
    // bridge at all, at any hop count, but this one does).
    function findNextRelay(from, to, targetDb) {
      const totalKm = Propagation.haversineKm(from.lat, from.lon, to.lat, to.lon);
      const steps = 12;
      const searchRadiusKm = Math.min(15, totalKm * 0.15);
      const rings = 3;
      const angleCount = 16;
      for (let i = steps; i >= 1; i--) {
        const frac = i / steps;
        const baseLat = from.lat + (to.lat - from.lat) * frac;
        const baseLon = from.lon + (to.lon - from.lon) * frac;

        let best = null, bestElev = -Infinity;
        for (let ring = 0; ring <= rings; ring++) {
          const r = (ring / rings) * searchRadiusKm;
          const ac = ring === 0 ? 1 : angleCount;
          for (let a = 0; a < ac; a++) {
            const angle = (a / ac) * 2 * Math.PI;
            const lat = baseLat + (r * Math.cos(angle)) / kmPerDegLat;
            const lon = baseLon + (r * Math.sin(angle)) / kmPerDegLon;
            if (marginBetween(from.lat, from.lon, lat, lon) < targetDb) continue;
            const elev = groundAt(lat, lon);
            if (elev > bestElev) {
              bestElev = elev;
              best = { lat, lon };
            }
          }
        }
        if (best) return best;
      }
      return null;
    }

    // Try to bridge a->b in at most `cap` new sites, as few as possible.
    function bridgeGap(a, b, cap, targetDb) {
      if (marginBetween(a.lat, a.lon, b.lat, b.lon) >= targetDb) return [];
      if (cap <= 0) return null;
      const sites = [];
      let cur = a;
      for (let i = 0; i < cap; i++) {
        const next = findNextRelay(cur, b, targetDb);
        if (!next) return null; // stuck — no forward progress possible from here
        sites.push(next);
        if (marginBetween(next.lat, next.lon, b.lat, b.lon) >= targetDb) return sites;
        cur = next;
      }
      return null;
    }

    // Two bridges of the same length that land on essentially the same
    // ground aren't meaningfully different choices — skip offering both.
    function routesOverlap(bridgeA, bridgeB) {
      if (bridgeA.length !== bridgeB.length) return false;
      for (let i = 0; i < bridgeA.length; i++) {
        if (Propagation.haversineKm(bridgeA[i].lat, bridgeA[i].lon, bridgeB[i].lat, bridgeB[i].lon) > 1) return false;
      }
      return true;
    }

    // Search once per quality target, best first. The search is otherwise
    // biased *towards* marginal links: findNextRelay deliberately takes the
    // FARTHEST candidate that clears the bar, which is by construction the
    // weakest one that qualifies, so a 0 dB bar reliably produces routes
    // held together by ~1 dB hops. Insisting on real headroom instead
    // usually costs nothing; where it does cost a relay, the lower passes
    // still run so the fewest-relays answer is never lost — both end up in
    // the same ranked list and the ranking decides.
    const routeCandidates = []; // { bridge, chain, targetDb, check }

    for (let t = 0; t < CONNECT_QUALITY_TARGETS_DB.length; t++) {
      const targetDb = CONNECT_QUALITY_TARGETS_DB[t];
      const adjacency = adjacencyFor(targetDb);
      const label = targetDb > 0 ? `${targetDb} dB headroom` : "any usable link";

      // Already connected using existing repeaters only, at this quality?
      const directPath = bfsPath(pointA.id, pointB.id, adjacency);
      if (directPath) {
        const chain = directPath.map((id) => toChainPoint(nodeById.get(id)));
        if (!routeCandidates.some((c) => c.bridge.length === 0)) routeCandidates.push({ bridge: [], chain, targetDb });
        // Nothing beats zero new repeaters, and a lower-quality pass can
        // only ever find the same or a worse version of it.
        break;
      }

      const rA = [...reachableSet(pointA.id, adjacency)].map((id) => nodeById.get(id));
      const rB = [...reachableSet(pointB.id, adjacency)].map((id) => nodeById.get(id));
      const pairs = [];
      for (const a of rA) {
        for (const b of rB) {
          pairs.push({ a, b, d: Propagation.haversineKm(a.lat, a.lon, b.lat, b.lon) });
        }
      }
      pairs.sort((p, q) => p.d - q.d);

      // Multiple attempts, multiple paths: rather than committing to the
      // first (or even just the single best) pair that bridges — terrain
      // doesn't care about straight-line distance, so the closest reachable
      // pair isn't always the pair needing fewest new sites — every
      // reachable pair up to CONNECT_MAX_PAIRS_TRIED is tried.
      const pairsToTry = pairs.slice(0, CONNECT_MAX_PAIRS_TRIED);
      let foundThisPass = 0;
      for (let i = 0; i < pairsToTry.length; i++) {
        if (foundThisPass >= CONNECT_MAX_PATH_OPTIONS) break;
        const { a, b } = pairsToTry[i];
        post({
          type: "status",
          message: `Searching for relay positions (${label})… attempt ${i + 1}/${pairsToTry.length}, ${routeCandidates.length} route${routeCandidates.length === 1 ? "" : "s"} so far`,
        });
        const bridge = bridgeGap(a, b, siteCap, targetDb);
        if (!bridge) continue;
        if (routeCandidates.some((c) => c.bridge.length === bridge.length && routesOverlap(c.bridge, bridge))) continue;
        routeCandidates.push({ bridge, chain: chainFor(bridge, a, b, adjacency), targetDb });
        foundThisPass++;
      }
    }

    if (routeCandidates.length > 0) {
      post({ type: "status", message: `Checking ${routeCandidates.length} route${routeCandidates.length === 1 ? "" : "s"} with the simulator…` });
      for (const c of routeCandidates) {
        try {
          c.check = checkRoute(c.chain);
        } catch (err) {
          // A route that can't be checked is still a usable route — the
          // search result is the deliverable, this is added confidence.
          c.check = { error: err.message || String(err) };
        }
      }

      // Rank on what was actually asked for, in order: it has to work, then
      // cost as few new repeaters as possible, then have the most headroom.
      // Reliability outranks relay count deliberately — a route that only
      // gets through 3 times in 5 isn't a cheaper answer to the same
      // question, it's an answer to a different one. Headroom breaks ties
      // last, so among equally-cheap routes that all deliver, the sturdiest
      // wins.
      const tierOf = (c) => {
        const chk = c.check || {};
        if (chk.error || chk.trials == null) return 2; // unknown — rank between "works" and "doesn't"
        if (chk.delivered === 0) return 3;
        if (chk.delivered < chk.trials) return 2;
        const weak = chk.weakestHop && chk.weakestHop.marginDb < CONNECT_GOOD_MARGIN_DB;
        return weak ? 1 : 0; // delivered every trial; 0 only if no hop is marginal
      };
      const weakestOf = (c) => (c.check && c.check.weakestHop ? c.check.weakestHop.marginDb : -Infinity);

      routeCandidates.sort((x, y) => {
        const t = tierOf(x) - tierOf(y);
        if (t !== 0) return t;
        if (x.bridge.length !== y.bridge.length) return x.bridge.length - y.bridge.length;
        return weakestOf(y) - weakestOf(x);
      });

      const results = routeCandidates.slice(0, CONNECT_MAX_PATH_OPTIONS).map((c) => ({
        newSites: c.bridge,
        chain: c.chain,
        check: c.check,
      }));
      post({ type: "results", options: results });
      return;
    }

    post({
      type: "error",
      message: `Couldn't find a path within ${siteCap} new repeater${siteCap === 1 ? "" : "s"} — try raising the limit, picking two repeaters that are closer together, or build a chain manually with Check line of sight.`,
    });
  } catch (err) {
    post({ type: "error", message: err.message || String(err) });
  }
}

// --- maximal-coverage placement over a drawn area ------------------------
//
// A true optimal placement is a maximum-coverage / set-cover problem
// (NP-hard); this uses the standard greedy maximum-coverage heuristic —
// repeatedly add whichever candidate site newly covers the most
// still-uncovered ground — which is provably within ~63% (1 - 1/e) of
// optimal. Same "principled heuristic, not a solver" framing as the
// connect-repeaters search above. Candidate sites are restricted to
// strictly inside the drawn polygon.
const AREA_MAX_BBOX_KM = 100; // cap on the polygon's bounding-box diagonal
const AREA_ZOOM_CAP = 10;
const AREA_DEFAULT_MAX_NEW_SITES = 6;
const AREA_SAMPLE_GRID_COLS = 26; // "is this bit of the area covered?" grid
const AREA_CANDIDATE_GRID_COLS = 14; // candidate new-site grid (coarser)
// Greedy set-cover is deterministic for a fixed candidate grid, but a fixed
// grid can easily miss the actual best site (it just wasn't a grid point
// this time) — each attempt shifts the candidate grid by a fraction of a
// cell so a different set of physical positions gets tried, keeping
// whichever attempt covers the most ground for the same site budget.
const AREA_MAX_ATTEMPTS = 3;

// Standard ray-casting point-in-polygon test, treating lon/lat as a plain
// x/y plane — fine at this scale/latitude (a single region within
// Scotland), same approach latitude-scaling is skipped elsewhere in this
// file for anything that only needs topological inside/outside, not a
// metric distance.
function pointInPolygon(lat, lon, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const yi = polygon[i].lat, xi = polygon[i].lon;
    const yj = polygon[j].lat, xj = polygon[j].lon;
    const intersects = yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

async function handleAreaCoverage({ generation, polygon, maxNewSites, existingSites, realRepeaters, config }) {
  const post = (msg) => self.postMessage({ generation, kind: "area-coverage", ...msg });
  const siteCap = maxNewSites > 0 ? maxNewSites : AREA_DEFAULT_MAX_NEW_SITES;
  try {
    if (!polygon || polygon.length < 3) {
      post({ type: "error", message: "Draw at least 3 points before finishing the shape." });
      return;
    }
    const propagation = config.propagation;

    let south = Infinity, north = -Infinity, west = Infinity, east = -Infinity;
    for (const v of polygon) {
      south = Math.min(south, v.lat);
      north = Math.max(north, v.lat);
      west = Math.min(west, v.lon);
      east = Math.max(east, v.lon);
    }
    const diagonalKm = Propagation.haversineKm(south, west, north, east);
    if (diagonalKm > AREA_MAX_BBOX_KM) {
      post({
        type: "error",
        message: `Selected area is too large for a live preview (~${Math.round(diagonalKm)}km across, max ${AREA_MAX_BBOX_KM}km) — try a smaller area.`,
      });
      return;
    }

    // Deliberately reuses PREVIEW_MAX_RANGE_KM (not AREA_MAX_BBOX_KM, which
    // only bounds how large a shape you can draw) — this is what actually
    // gets *rendered* by the coverage-preview overlay once these sites
    // land in the plan. Scoring against a longer range than the renderer
    // will ever draw is exactly what caused this tool to report coverage
    // percentages the map didn't visually back up: a site could be
    // credited with "covering" a point 50km away that the preview's own
    // 35km search radius will never draw a pixel for.
    const rangeKm = Math.min(Propagation.linkBudgetMaxRangeKm(propagation), PREVIEW_MAX_RANGE_KM);
    const zoom = Math.min(config.demZoom, AREA_ZOOM_CAP);
    const bounds = { south, north, west, east };

    const midLat = (south + north) / 2;
    const kmPerDegLat = 110.574;
    const kmPerDegLon = Math.max(1, 111.32 * Math.cos((midLat * Math.PI) / 180));
    const widthKm = (east - west) * kmPerDegLon;
    const heightKm = (north - south) * kmPerDegLat;

    // The terrain grid is padded by rangeKm beyond the polygon's own bbox —
    // without this, an existing repeater just outside the drawn shape
    // (which can legitimately cover part of the interior) would have its
    // path profile computed against terrain clamped to the polygon's edge
    // rather than the real ground between it and the interior, silently
    // corrupting that link's margin.
    const latPad = rangeKm / kmPerDegLat;
    const lonPad = rangeKm / kmPerDegLon;
    const gridBounds = { south: south - latPad, north: north + latPad, west: west - lonPad, east: east + lonPad };

    post({ type: "status", message: "Loading terrain…" });
    const grid = await Terrain.buildLocalGrid(config.demTileURLBase, zoom, gridBounds);

    function buildGridPoints(cols, phaseRow = 0, phaseCol = 0) {
      const rows = Math.max(1, Math.round(cols * (heightKm / Math.max(widthKm, 0.001))));
      const points = [];
      for (let ry = 0; ry < rows; ry++) {
        const lat = north - ((ry + 0.5 + phaseRow) / rows) * (north - south);
        for (let rx = 0; rx < cols; rx++) {
          const lon = west + ((rx + 0.5 + phaseCol) / cols) * (east - west);
          if (pointInPolygon(lat, lon, polygon)) points.push({ lat, lon });
        }
      }
      return points;
    }

    function centroid() {
      let clat = 0, clon = 0;
      for (const v of polygon) { clat += v.lat; clon += v.lon; }
      return { lat: clat / polygon.length, lon: clon / polygon.length };
    }

    const samplePoints = buildGridPoints(AREA_SAMPLE_GRID_COLS);
    if (samplePoints.length === 0) samplePoints.push(centroid()); // very small/thin polygon

    function resolveSite(s) {
      const groundM = grid.at(s.lat, s.lon);
      return { id: s.id, lat: s.lat, lon: s.lon, txHeightM: groundM + heightOf(s, propagation), gainDb: gainOf(s) };
    }

    // Existing infrastructure is free to use, same philosophy as
    // connect-repeaters: baseline coverage comes from real repeaters
    // (adjusted position if overridden) plus anything already in the
    // current plan. Dedup real repeaters that are also present via an
    // override, same pattern handlePreview uses above.
    const resolvedExisting = (existingSites || []).map(resolveSite);
    const existingIds = new Set(resolvedExisting.map((s) => s.id));
    const resolvedReal = (realRepeaters || []).filter((r) => !existingIds.has(r.id)).map(resolveSite);
    const baseline = [...resolvedExisting, ...resolvedReal];

    const lostAt = await HopClutter.load(propagation);
    function marginFromSite(site, lat, lon) {
      const d = Propagation.haversineKm(site.lat, site.lon, lat, lon);
      if (d > rangeKm || d < 0.01) return -Infinity;
      return Propagation.pathMargin(grid, propagation, site.lat, site.lon, site.txHeightM, lat, lon, d) + (site.gainDb || 0) - lostAt(lat, lon);
    }

    post({ type: "status", message: "Checking existing coverage…" });
    const covered = samplePoints.map((sp) => baseline.some((s) => marginFromSite(s, sp.lat, sp.lon) >= 0));
    const totalCount = samplePoints.length;
    let coveredCount = covered.filter(Boolean).length;
    const beforePct = Math.round((100 * coveredCount) / totalCount);

    if (coveredCount === totalCount) {
      post({ type: "result", newSites: [], beforePct: 100, afterPct: 100, polygon });
      return;
    }

    // Candidate new-site grid, each nudged toward locally higher ground
    // within its cell (real masts do better on hills) — same ring-search
    // bias findNextRelay uses above, just scored by actual newly-covered
    // count rather than elevation alone. The nudge radius/angle count need
    // to be genuinely generous, not just "a fraction of a grid cell": a
    // real dominant hilltop can sit well outside a narrow search disc, and
    // settling for a mediocre nearby point instead means the greedy loop
    // needs *more* sites to reach full coverage than a handful of truly
    // well-placed ones would (confirmed by the same class of bug in
    // findNextRelay above, on a real route a too-narrow search couldn't
    // bridge at all).
    function buildCandidates(phaseRow, phaseCol) {
      let candidatePoints = buildGridPoints(AREA_CANDIDATE_GRID_COLS, phaseRow, phaseCol);
      if (candidatePoints.length === 0) candidatePoints = [centroid()];
      const nudgeRadiusKm = Math.max(1, Math.min(widthKm, heightKm) / AREA_CANDIDATE_GRID_COLS);
      return candidatePoints.map((c) => {
        let best = c, bestElev = grid.at(c.lat, c.lon);
        for (let ring = 1; ring <= 3; ring++) {
          const r = (ring / 3) * nudgeRadiusKm;
          for (let a = 0; a < 16; a++) {
            const angle = (a / 16) * 2 * Math.PI;
            const lat = c.lat + (r * Math.cos(angle)) / kmPerDegLat;
            const lon = c.lon + (r * Math.sin(angle)) / kmPerDegLon;
            if (!pointInPolygon(lat, lon, polygon)) continue;
            const elev = grid.at(lat, lon);
            if (elev > bestElev) { bestElev = elev; best = { lat, lon }; }
          }
        }
        return resolveSite(best);
      });
    }

    // Greedy set-cover over one candidate grid — deterministic for that
    // grid, but a fixed grid can miss the true best site simply because it
    // wasn't a grid point. Multiple attempts (below) shift the grid by a
    // fraction of a cell each time and keep whichever attempt covers the
    // most ground for the same site budget, rather than trusting the
    // first grid alignment tried.
    function runGreedy(candidates, attemptLabel) {
      const covered2 = covered.slice();
      let coveredCount2 = coveredCount;
      const chosen = [];
      let remaining = candidates.slice();
      for (let iter = 0; iter < siteCap && remaining.length > 0; iter++) {
        let bestIdx = -1, bestGain = 0, bestNewlyCovered = null;
        for (let ci = 0; ci < remaining.length; ci++) {
          const c = remaining[ci];
          let gain = 0;
          const newlyCovered = [];
          for (let si = 0; si < samplePoints.length; si++) {
            if (covered2[si]) continue;
            if (marginFromSite(c, samplePoints[si].lat, samplePoints[si].lon) >= 0) {
              gain++;
              newlyCovered.push(si);
            }
          }
          if (gain > bestGain) {
            bestGain = gain;
            bestIdx = ci;
            bestNewlyCovered = newlyCovered;
          }
        }
        if (bestIdx === -1) break; // no remaining candidate improves coverage at all — stop early

        chosen.push(remaining[bestIdx]);
        for (const si of bestNewlyCovered) covered2[si] = true;
        coveredCount2 += bestGain;
        remaining.splice(bestIdx, 1);

        const pct = Math.round((100 * coveredCount2) / totalCount);
        post({ type: "status", message: `${attemptLabel} — Evaluating candidate sites… (${chosen.length}/${siteCap} placed, ${pct}% covered)` });
        if (coveredCount2 === totalCount) break; // fully covered — no need to keep searching
      }
      return { chosen, coveredCount: coveredCount2 };
    }

    let best = null; // { chosen, coveredCount }
    for (let attempt = 0; attempt < AREA_MAX_ATTEMPTS; attempt++) {
      const phase = attempt / AREA_MAX_ATTEMPTS;
      const attemptLabel = `Attempt ${attempt + 1}/${AREA_MAX_ATTEMPTS}`;
      post({ type: "status", message: `${attemptLabel} — Evaluating candidate sites… (0/${siteCap} placed, ${beforePct}% covered)` });
      const candidates = buildCandidates(phase, phase);
      const result = runGreedy(candidates, attemptLabel);
      if (!best || result.coveredCount > best.coveredCount || (result.coveredCount === best.coveredCount && result.chosen.length < best.chosen.length)) {
        best = result;
      }
      if (best.coveredCount === totalCount) break; // can't beat full coverage
    }

    const afterPct = Math.round((100 * best.coveredCount) / totalCount);
    post({
      type: "result",
      newSites: best.chosen.map((c) => ({ lat: c.lat, lon: c.lon })),
      beforePct,
      afterPct,
      polygon,
    });
  } catch (err) {
    post({ type: "error", message: err.message || String(err) });
  }
}
