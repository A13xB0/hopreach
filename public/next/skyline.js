// The slice of ground between two aerials, drawn as you'd see it from the side.
(function (root) {
  "use strict";
  const NS = "http://www.w3.org/2000/svg";
  const make = (tag, attrs, text) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (text != null) e.textContent = text; return e; };

  function draw(box, s, names, onMove) {
    const w = box.clientWidth, h = box.clientHeight, left = 14, right = 14, top = 34, bottom = Math.round(h * 0.3);
    const pts = s.points, tops = pts.map((p) => Math.max(p.seen, p.line)), low = Math.min(...pts.map((p) => p.seen)), high = Math.max(...tops), room = Math.max(high - low, 40);
    const x = (km) => left + (km / s.km) * (w - left - right), y = (m) => h - bottom - ((m - low) / room) * (h - top - bottom);
    const svg = make("svg", { viewBox: `0 0 ${w} ${h}`, width: w, height: h, role: "img", "aria-label": `The ground between ${names[0]} and ${names[1]}` });
    const land = pts.map((p) => `${x(p.km).toFixed(1)},${y(p.seen).toFixed(1)}`).join(" ");
    svg.append(make("polygon", { class: "sky-land", points: `${x(0)},${h} ${land} ${x(s.km)},${h}` }));
    let run = [], bad = null;
    const flush = () => { if (run.length > 1) svg.append(make("polyline", { class: bad ? "sky-line bad" : "sky-line", points: run.join(" ") })); };
    pts.forEach((p) => {
      const now = !s.works && p.seen > p.line + 0.01, at = `${x(p.km).toFixed(1)},${y(s.works ? p.path : p.line).toFixed(1)}`;
      if (bad !== null && now !== bad) { run.push(at); flush(); run = []; }
      bad = now; run.push(at);
    });
    flush();
    for (const [p, a] of [[pts[0], "start"], [pts[pts.length - 1], "end"]]) {
      svg.append(make("line", { class: "sky-mast", x1: x(p.km), x2: x(p.km), y1: y(p.seen), y2: y(p.line) }), make("circle", { class: "sky-end", cx: x(p.km), cy: y(p.line), r: 4.5 }));
      svg.append(make("text", { class: "sky-name", x: x(p.km), y: 18, "text-anchor": a }, a === "start" ? names[0] : names[1]));
    }
    const tip = make("text", { class: "sky-tip", y: h - 7, "text-anchor": "middle", x: w / 2 }, s.clear ? `${s.km.toFixed(1)} km, clear all the way` : s.works ? `${s.km.toFixed(1)} km, bending over the ground on the way` : `${s.km.toFixed(1)} km, ${Math.max(1, Math.round(s.worst.over))} m of ground in the way`);
    const mark = make("line", { class: "sky-mark", y1: top - 8, y2: h - bottom, visibility: "hidden" });
    svg.append(mark, tip);
    const rest = tip.textContent;
    svg.addEventListener("pointermove", (e) => {
      const i = Math.round(Math.max(0, Math.min(1, (e.clientX - svg.getBoundingClientRect().left - left) / (w - left - right))) * (pts.length - 1)), p = pts[i], gap = Math.round(p.line - p.seen);
      mark.setAttribute("x1", x(p.km)); mark.setAttribute("x2", x(p.km)); mark.setAttribute("visibility", "visible");
      tip.textContent = `${p.km.toFixed(1)} km along, ground at ${Math.round(p.ground)} m, ${gap >= 0 ? `beam ${gap} m above it` : `beam ${-gap} m below it`}`;
      onMove({ lat: s.a.lat + ((s.b.lat - s.a.lat) * i) / (pts.length - 1), lon: s.a.lon + ((s.b.lon - s.a.lon) * i) / (pts.length - 1) });
    });
    svg.addEventListener("pointerleave", () => { mark.setAttribute("visibility", "hidden"); tip.textContent = rest; onMove(null); });
    box.replaceChildren(svg);
  }
  root.HopSkyline = { draw };
})(self);
