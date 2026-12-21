// Capillary Shaper – multi-sheet A4 detail drawing.
// Standards applied:
//   ISO 5457 / ISO 216   A4 sheet, frame (20 mm filing margin, 10 mm elsewhere), centring marks, grid reference
//   ISO 7200             title block data fields (max. 180 mm wide, bottom right); scale, projection symbol and
//                        tolerancing are shown next to it, outside the title block fields
//   ISO 128-2/-3         line types and widths (line group 0.5: wide 0.5, narrow 0.25), sections, hatching,
//                        cutting planes, detail views
//   ISO 5456-2           first-angle projection (method 1)
//   ISO 5455             scales 1:1, 1:2, 1:5, 1:10, 2:1, 5:1, 10:1, 20:1
//   ISO 129-1            dimensioning (replaces DIN 406-10/-11/-12): values in mm without unit, Ø and R,
//                        dimension lines 10 mm from the outline and 7 mm apart, smaller dimensions inside,
//                        text above the line, readable from the bottom or the right
//   ISO 3098             lettering height 2.5 mm (values), 3.5/5 mm (designations)
//   ISO 8015, ISO 14405-1  GPS fundamental rules (independence principle), default linear size
// Paper space: mm, y down. Model views: (u, v) with v up, scaled by the view scale.
import { drawingToPolylines } from "./draw2d.js";
import { holeDia, inletCrests, inletDiaFor, INCH, connectorGeometry, sensorHoleGeom } from "./model.js";

const PW = 297, PH = 210; // A4 landscape (ISO 216)
const FRAME = { l: 20, t: 10, r: 10, b: 10 }; // ISO 5457
const LW = { wide: 0.5, narrow: 0.25, frame: 0.7, grid: 0.35 }; // ISO 128-2 line group 0.5
const TXT = 2.5; // ISO 3098 lettering for dimensions and notes
const ROW0 = 10, ROWN = 7, EXT = 2, ARW = 2.6; // ISO 129-1 spacing, extension overshoot, arrow length
const SCALES = [[20, 1], [10, 1], [5, 1], [2, 1], [1, 1], [1, 2], [1, 5], [1, 10]]; // ISO 5455
const scaleTxt = (s) => (s >= 1 ? `${Math.round(s)}:1` : `1:${Math.round(1 / s)}`);
const CHAIN = [6, 1.2, 0.5, 1.2]; // long-dashed dotted narrow (centre lines, cutting planes)
const TB = { w: 180, h: 36, strip: 9 }; // title block + strip above it

// ------------------------------------------------------------------ text metrics (Helvetica ≈ ISO 3098 type B)
const CW = { ".": 0.278, ",": 0.278, " ": 0.278, "-": 0.333, "–": 0.556, "×": 0.584, "Ø": 0.778, "°": 0.4, ":": 0.278, "(": 0.333, ")": 0.333, "/": 0.278, "±": 0.584, "\"": 0.355, "'": 0.191, "·": 0.278 };
const profileName = (P) => ({ arcs: "tangent arcs", sine: "sine", power: `sine power n = ${+(+P.capillary.n).toFixed(3)}`, formula: "free formula z(s)" })[P.capillary.profile || "arcs"];
export function textW(s, h = TXT) {
  let w = 0;
  for (const ch of String(s)) {
    if (ch >= "0" && ch <= "9") w += 0.556;
    else if (CW[ch] !== undefined) w += CW[ch];
    else if (ch >= "A" && ch <= "Z") w += ch === "I" ? 0.28 : ch === "M" || ch === "W" ? 0.85 : 0.68;
    else if (ch >= "a" && ch <= "z") w += "ijlft".includes(ch) ? 0.26 : "mw".includes(ch) ? 0.82 : 0.53;
    else w += 0.6;
  }
  return w * h * 1.38;
}

// ------------------------------------------------------------------ sheet primitives
class Sheet {
  constructor(title) { this.title = title; this.items = []; }
  line(a, b, w = LW.narrow, dash = null) { this.items.push({ t: "line", a, b, w, dash }); }
  poly(pts, w = LW.wide, dash = null, closed = false) { if (pts.length > 1) this.items.push({ t: "poly", pts, w, dash, closed }); }
  text(p, s, h = TXT, { anchor = "middle", rot = 0, bold = false } = {}) { this.items.push({ t: "text", p, s: String(s), h, anchor, rot, bold }); }
  arrow(tip, dir, len = ARW) { // closed filled arrowhead, 30° included angle (ISO 129-1)
    const [dx, dy] = dir, n = Math.hypot(dx, dy) || 1, ux = dx / n, uy = dy / n, w = len * 0.27;
    const b = [tip[0] - ux * len, tip[1] - uy * len];
    this.items.push({ t: "fill", pts: [tip, [b[0] - uy * w, b[1] + ux * w], [b[0] + uy * w, b[1] - ux * w]] });
  }
  dot(p, r = 0.5) { const pts = []; for (let i = 0; i < 12; i++) pts.push([p[0] + r * Math.cos((i * Math.PI) / 6), p[1] + r * Math.sin((i * Math.PI) / 6)]); this.items.push({ t: "fillpoly", pts }); }
  rect(x, y, w, h, lw = LW.narrow) { this.poly([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], lw, null, true); }
  circle(c, r, lw = LW.narrow, dash = null) { const p = []; for (let i = 0; i <= 64; i++) p.push([c[0] + r * Math.cos((i * Math.PI) / 32), c[1] + r * Math.sin((i * Math.PI) / 32)]); this.poly(p, lw, dash); }
  add(items, dx, dy) {
    for (const it of items) {
      const m = (p) => [p[0] + dx, p[1] + dy];
      const c = { ...it };
      if (it.a) c.a = m(it.a); if (it.b) c.b = m(it.b); if (it.p) c.p = m(it.p); if (it.pts) c.pts = it.pts.map(m);
      this.items.push(c);
    }
  }
}
function itemBox(it) {
  if (it.t === "text") {
    const w = textW(it.s, it.h), h = it.h * 1.05;
    let x0 = it.anchor === "start" ? 0 : it.anchor === "end" ? -w : -w / 2;
    if (it.rot) return [it.p[0] - h, it.p[1] - x0 - w, it.p[0] + 0.3, it.p[1] - x0]; // rotated -90 (reads from the right)
    return [it.p[0] + x0, it.p[1] - h, it.p[0] + x0 + w, it.p[1] + 0.3];
  }
  const pts = it.pts || [it.a, it.b];
  let b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of pts) b = [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])];
  return b;
}
const boxOf = (items) => items.reduce((b, it) => { const q = itemBox(it); return [Math.min(b[0], q[0]), Math.min(b[1], q[1]), Math.max(b[2], q[2]), Math.max(b[3], q[3])]; }, [Infinity, Infinity, -Infinity, -Infinity]);

// ------------------------------------------------------------------ cameras and views
const CAM = {
  front: { dir: [0, 1, 0], x: [-1, 0, 0], y: [0, 0, 1] }, // sensor side; u = -x, v = z
  top: { dir: [0, 0, 1], x: [-1, 0, 0], y: [0, -1, 0] }, //  u = -x, v = -y (method 1: below the front view)
  side: { dir: [1, 0, 0], x: [0, 1, 0], y: [0, 0, 1] }, //  from +X, u = y, v = z (method 1: right of the front view)
};
const dot3 = (p, a) => p[0] * a[0] + p[1] * a[1] + p[2] * a[2];

class View {
  constructor(cam, label = null) {
    this.cam = cam; this.label = label;
    this.vis = []; this.thin = []; this.faces = []; this.cl = []; this.crosses = [];
    this.dims = []; this.angs = []; this.notes = []; this.cuts = []; this.circles = [];
  }
  uv(p) { return [dot3(p, this.cam.x), dot3(p, this.cam.y)]; }
  dim(side, a, b, text) { this.dims.push({ side, a: this.uv(a), b: this.uv(b), text }); }
  ang(c, a0, a1, text, r = 9, legs = [true, true]) { this.angs.push({ c: this.uv(c), a0, a1, text, r, legs }); }
  note(tip, lines, side, end = "arrow") { this.notes.push({ tip: this.uv(tip), lines: Array.isArray(lines) ? lines : [lines], side, end }); }
  centre(a, b) { this.cl.push([this.uv(a), this.uv(b)]); }
  cross(c, r) { this.crosses.push({ c: this.uv(c), r }); }
  cut(a, b, letter, dir) { this.cuts.push({ a: this.uv(a), b: this.uv(b), letter, dir }); }
  detail(c, r, letter) { this.circles.push({ c: this.uv(c), r, letter }); }
}

// projection of a shape; edges lying on the clip window of a partial view are drawn narrow (ISO 128: boundary of a
// partial or detail view = continuous narrow line)
// Hidden-line projection to polylines (view plane coordinates).
// Drawn: sharp visible edges and, outside sections, the visible outlines (silhouettes) of curved faces.
// Not drawn (ISO 128-30/-40, ISO 128-50): tangent (smooth) edges between faces that meet without a kink –
// e.g. the joints between the arcs of the capillary or a bend and the straight part of a gas inlet – and, in
// sections and details, background silhouettes seen through cut holes.
function hlrPolylines(R, shape, pc, { outlines = true } = {}) {
  const OC = R.getOC();
  // mark the edges between faces that meet tangentially, so the hidden-line algorithm lists them apart
  try { (OC.BRepLib.EncodeRegularity_1 || OC.BRepLib.EncodeRegularity)(shape.wrapped, 1e-3); } catch (e) { /* drawn as sharp edges */ }
  const algo = new OC.HLRBRep_Algo();
  algo.Add(shape.wrapped, 0);
  const proj = new OC.HLRAlgo_Projector(pc.wrapped);
  algo.Projector(proj); algo.Update(); algo.Hide();
  const h = new OC.HLRBRep_HLRToShape(algo);
  const comps = [h.VCompound()];
  if (outlines) comps.push(h.OutLineVCompound());
  const out = [];
  for (const cp of comps) {
    if (!cp || cp.IsNull()) continue;
    let shp; try { shp = R.cast(cp); } catch (e) { continue; }
    for (const e of shp.edges) {
      try { OC.BRepLib.BuildCurves3d(e.wrapped); } catch (x) { /* already has a 3D curve */ }
      if (e.geomType === "LINE") { const a = e.startPoint, b = e.endPoint; out.push([[a.x, a.y], [b.x, b.y]]); continue; }
      const n = Math.max(4, Math.min(160, Math.ceil(e.length / 0.15)));
      const pts = [];
      for (let i = 0; i <= n; i++) { const p = e.pointAt(i / n); pts.push([p.x, p.y]); }
      out.push(pts);
    }
  }
  [h, proj, algo].forEach((o) => { try { o.delete(); } catch (x) { /* ignore */ } });
  return out;
}
function project(R, shape, cam, clipUV = null, section = false) {
  const pc = new R.ProjectionCamera([0, 0, 0], cam.dir, cam.x);
  const vis = [], thin = [];
  const onClip = (pl) => clipUV && [0, 1].some((k) => [clipUV[0][k], clipUV[1][k]].some((c) => pl.every((p) => Math.abs(p[k] - c) < 1e-3)));
  for (const pl of hlrPolylines(R, shape, pc, { outlines: !section })) (onClip(pl) ? thin : vis).push(pl);
  return { vis, thin };
}
function sectionFaces(half, axis, value) {
  const faces = [];
  for (const f of half.faces) {
    if (f.geomType !== "PLANE") continue;
    const nrm = f.normalAt(), nv = [nrm.x, nrm.y, nrm.z];
    if (Math.abs(Math.abs(nv[axis]) - 1) > 1e-6) continue;
    const cm = f.center, cv = [cm.x, cm.y, cm.z];
    if (Math.abs(cv[axis] - value) > 1e-3) continue;
    const polys = [];
    for (const w of f.wires) {
      const pieces = w.edges.map((e) => {
        const n = e.geomType === "LINE" ? 1 : 40, pts = [];
        for (let i = 0; i <= n; i++) { const p = e.pointAt(i / n); pts.push([p.x, p.y, p.z]); }
        return pts;
      });
      const d2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
      const chain = pieces.shift() || [];
      while (pieces.length) {
        const end = chain[chain.length - 1];
        let bi = 0, rev = false, bd = Infinity;
        pieces.forEach((pc, i) => { const a = d2(pc[0], end), b = d2(pc[pc.length - 1], end); if (a < bd) { bd = a; bi = i; rev = false; } if (b < bd) { bd = b; bi = i; rev = true; } });
        const pc = pieces.splice(bi, 1)[0];
        if (rev) pc.reverse();
        chain.push(...pc.slice(1));
      }
      polys.push(chain);
    }
    faces.push(polys);
  }
  return faces;
}
function hatch(S, polys, spacing = 2, angle = 45) { // ISO 128-3: narrow lines at 45°
  if (!polys.length) return;
  const a = (angle * Math.PI) / 180, d = [Math.cos(a), -Math.sin(a)], n = [-d[1], d[0]];
  const pr = (p, v) => p[0] * v[0] + p[1] * v[1];
  let lo = Infinity, hi = -Infinity;
  for (const pl of polys) for (const p of pl) { const t = pr(p, n); lo = Math.min(lo, t); hi = Math.max(hi, t); }
  for (let t = Math.ceil(lo / spacing) * spacing; t <= hi; t += spacing) {
    const xs = [];
    for (const pl of polys) for (let i = 0; i < pl.length; i++) {
      const p = pl[i], q = pl[(i + 1) % pl.length], tp = pr(p, n) - t, tq = pr(q, n) - t;
      if ((tp < 0) !== (tq < 0)) { const k = tp / (tp - tq); xs.push(pr([p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k], d)); }
    }
    xs.sort((u, v) => u - v);
    for (let i = 0; i + 1 < xs.length; i += 2) S.line([n[0] * t + d[0] * xs[i], n[1] * t + d[1] * xs[i]], [n[0] * t + d[0] * xs[i + 1], n[1] * t + d[1] * xs[i + 1]], LW.narrow * 0.7);
  }
}

// ------------------------------------------------------------------ rendering a view at a scale
// Returns the items relative to the view origin (model u = v = 0) and their bounding box.
// segments of the drawn geometry (paper coordinates), for placing letters and leaders clear of it
function geomSegs(V, P) {
  const segs = [];
  for (const pl of [...V.vis, ...V.thin]) for (let i = 1; i < pl.length; i++) segs.push([P(pl[i - 1]), P(pl[i])]);
  for (const f of V.faces) for (const pl of f) for (let i = 1; i < pl.length; i++) segs.push([P(pl[i - 1]), P(pl[i])]);
  return segs;
}
const segDist = (p, [a, b]) => {
  const d = [b[0] - a[0], b[1] - a[1]], l2 = d[0] * d[0] + d[1] * d[1];
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l2)) : 0;
  return Math.hypot(p[0] - a[0] - t * d[0], p[1] - a[1] - t * d[1]);
};
const segsCross = (p, q, [a, b]) => {
  const o = (u, v, w) => (v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0]);
  return o(p, q, a) * o(p, q, b) < 0 && o(a, b, p) * o(a, b, q) < 0;
};
// is the point inside a section face (hatched)?
const insideFaces = (pt, facesP) => facesP.some((f) => {
  let n = 0;
  for (const pl of f) for (let i = 1; i < pl.length; i++) { const [a, b] = [pl[i - 1], pl[i]]; if ((a[1] > pt[1]) !== (b[1] > pt[1]) && pt[0] < a[0] + ((pt[1] - a[1]) * (b[0] - a[0])) / (b[1] - a[1])) n++; }
  return n % 2 === 1;
});
function renderView(V, s) {
  const S = new Sheet(""), P = ([u, v]) => [s * u, -s * v];
  const SEG = geomSegs(V, P), FACES = V.faces.map((f) => f.map((pl) => pl.map(P)));
  // how badly a text box would sit on the drawing: lines through it, hatching under it
  // a segment touching the rectangle (grown by m)
  const segInRect = ([a, b], x0, y0, x1, y1, m = 0.6) => {
    x0 -= m; y0 -= m; x1 += m; y1 += m;
    const inR = (p) => p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1;
    if (inR(a) || inR(b)) return true;
    const E = [[[x0, y0], [x1, y0]], [[x1, y0], [x1, y1]], [[x1, y1], [x0, y1]], [[x0, y1], [x0, y0]]];
    return E.some(([p, q]) => segsCross(a, b, [p, q]));
  };
  const boxCost = (x0, y0, x1, y1) => {
    let c = 0;
    const ctr = [(x0 + x1) / 2, (y0 + y1) / 2];
    for (const sg of SEG) if (segInRect(sg, x0, y0, x1, y1)) c += 2;
    for (const it of S.items) {
      if (it.t === "text") { const q = itemBox(it); if (!(q[2] < x0 - 0.5 || q[0] > x1 + 0.5 || q[3] < y0 - 0.5 || q[1] > y1 + 0.5)) c += 5; continue; }
      const pts = it.t === "line" ? [it.a, it.b] : it.t === "poly" ? it.pts : null;
      if (pts) for (let i = 1; i < pts.length; i++) if (segInRect([pts[i - 1], pts[i]], x0, y0, x1, y1)) { c += 1; break; }
    }
    if (insideFaces(ctr, FACES)) c += 3;
    return c;
  };
  for (const pl of V.vis) S.poly(pl.map(P), LW.wide);
  for (const pl of V.thin) S.poly(pl.map(P), LW.narrow);
  for (const f of V.faces) hatch(S, f.map((pl) => pl.map(P)));
  const g = boxOf(S.items.length ? S.items : [{ t: "line", a: [0, 0], b: [0, 0] }]); // geometry box
  for (const [a, b] of V.cl) {
    const A = P(a), B = P(b), d = [B[0] - A[0], B[1] - A[1]], L = Math.hypot(...d) || 1, e = [(d[0] / L) * 3, (d[1] / L) * 3];
    S.line([A[0] - e[0], A[1] - e[1]], [B[0] + e[0], B[1] + e[1]], LW.narrow, CHAIN);
  }
  // centre marks (ISO 128-24): 2 mm beyond the circle; on small circles as continuous narrow lines
  for (const { c, r } of V.crosses) { const C = P(c), e = s * r + 2, dash = s * r * 2 < 12 ? null : CHAIN; S.line([C[0] - e, C[1]], [C[0] + e, C[1]], LW.narrow, dash); S.line([C[0], C[1] - e], [C[0], C[1] + e], LW.narrow, dash); }
  // cutting planes (ISO 128-3): narrow chain, wide at the ends, arrows in the viewing direction, capital letters
  // only the wide end strokes outside the outline are drawn (the narrow chain through the view is omitted)
  for (const c of V.cuts) {
    const A = P(c.a), B = P(c.b), d = [B[0] - A[0], B[1] - A[1]], L = Math.hypot(...d), u = [d[0] / L, d[1] / L];
    for (const [p, sg] of [[A, -1], [B, 1]]) {
      const p1 = [p[0] + u[0] * 1.5 * sg, p[1] + u[1] * 1.5 * sg], p2 = [p[0] + u[0] * 6.5 * sg, p[1] + u[1] * 6.5 * sg];
      S.line(p1, p2, LW.wide * 1.4);
      const tail = [p2[0] - c.dir[0] * 5.5, p2[1] - c.dir[1] * 5.5];
      S.line(tail, p2, LW.narrow); S.arrow(p2, c.dir);
      const lp = [tail[0] - c.dir[0] * 1.8 + u[0] * 0.5 * sg, tail[1] - c.dir[1] * 1.8 + u[1] * 0.5 * sg];
      S.text([lp[0], lp[1] + 1.75], c.letter, 3.5);
    }
  }
  // detail circles (ISO 128-3): narrow circle, capital letter
  for (const c of V.circles) {
    const C = P(c.c), r = s * c.r; S.circle(C, r, LW.narrow);
    // the letter next to the circle, where it touches the fewest lines and no hatching
    let best = null;
    for (const d of [r + 3.2, r + 5.5]) for (let k = 0; k < 16; k++) {
      const t = (k * Math.PI) / 8 + Math.PI * 0.75, q = [C[0] + d * Math.cos(t), C[1] - d * Math.sin(t)];
      const cost = boxCost(q[0] - 1.6, q[1] - 2, q[0] + 1.6, q[1] + 2) + k * 0.01 + (d - r) * 0.1;
      if (!best || cost < best.cost) best = { q, cost };
    }
    S.text([best.q[0], best.q[1] + 1.75], c.letter, 3.5);
  }
  // ---- linear dimensions in lanes around the geometry box
  const lanes = { top: [], bottom: [], left: [], right: [] };
  const sorted = [...V.dims].map((d) => ({ ...d, A: P(d.a), B: P(d.b) }))
    .sort((p, q) => (p.side === "top" || p.side === "bottom" ? Math.abs(p.A[0] - p.B[0]) - Math.abs(q.A[0] - q.B[0]) : Math.abs(p.A[1] - p.B[1]) - Math.abs(q.A[1] - q.B[1])));
  const rowsUsed = { top: 0, bottom: 0, left: 0, right: 0 };
  const extra = { top: 0, bottom: 0, left: 0, right: 0 }; // room for cutting-plane marks
  for (const c of V.cuts) { const A = P(c.a), B = P(c.b); if (Math.abs(A[0] - B[0]) > Math.abs(A[1] - B[1])) extra.left = extra.right = 7; else extra.top = extra.bottom = 7; }
  for (const d of sorted) {
    const hor = d.side === "top" || d.side === "bottom";
    const lo = hor ? Math.min(d.A[0], d.B[0]) : Math.min(d.A[1], d.B[1]), hi = hor ? Math.max(d.A[0], d.B[0]) : Math.max(d.A[1], d.B[1]);
    if (hi - lo < 1e-6) continue;
    const tw = textW(d.text), inside = hi - lo >= tw + 2 * ARW + 3;
    const span = inside ? [lo - 1, hi + 1] : [lo - ARW - 2, hi + ARW + 2 + tw + 2];
    let row = 0;
    while ((lanes[d.side][row] || []).some(([a, b]) => !(span[1] < a - 1.5 || span[0] > b + 1.5))) row++;
    (lanes[d.side][row] = lanes[d.side][row] || []).push(span);
    rowsUsed[d.side] = Math.max(rowsUsed[d.side], row + 1);
    const off = ROW0 + extra[d.side] + ROWN * row;
    if (hor) {
      const y = d.side === "top" ? g[1] - off : g[3] + off, sg = d.side === "top" ? -1 : 1;
      for (const p of [d.A, d.B]) S.line([p[0], p[1]], [p[0], y + sg * EXT], LW.narrow);
      if (inside) { S.line([lo, y], [hi, y]); S.arrow([lo, y], [-1, 0]); S.arrow([hi, y], [1, 0]); S.text([(lo + hi) / 2, y - 1], d.text); }
      else { S.line([lo - ARW - 3, y], [hi + ARW + 3 + tw + 1, y]); S.arrow([lo, y], [1, 0]); S.arrow([hi, y], [-1, 0]); S.text([hi + ARW + 3, y - 1], d.text, TXT, { anchor: "start" }); }
    } else {
      const x = d.side === "left" ? g[0] - off : g[2] + off, sg = d.side === "left" ? -1 : 1;
      for (const p of [d.A, d.B]) S.line([p[0], p[1]], [x + sg * EXT, p[1]], LW.narrow);
      if (inside) { S.line([x, lo], [x, hi]); S.arrow([x, lo], [0, -1]); S.arrow([x, hi], [0, 1]); S.text([x - 1, (lo + hi) / 2], d.text, TXT, { rot: -90 }); }
      else { S.line([x, lo - ARW - 3 - tw - 1], [x, hi + ARW + 3]); S.arrow([x, lo], [0, 1]); S.arrow([x, hi], [0, -1]); S.text([x - 1, lo - ARW - 3], d.text, TXT, { rot: -90, anchor: "start" }); }
    }
  }
  // ---- leader notes, outside the dimension lanes
  const laneEdge = (side) => (rowsUsed[side] ? ROW0 + extra[side] + ROWN * (rowsUsed[side] - 1) + 6 : 7 + extra[side]);
  const lineH = TXT * 1.6;
  const placed = { top: [], bottom: [], left: [], right: [] };
  const notes = V.notes.map((nt) => ({ ...nt, T: P(nt.tip), w: Math.max(...nt.lines.map((l) => textW(l))) + 2 }));
  const gcx = (g[0] + g[2]) / 2;
  // ISO 128-22: a leader ends on an outline with an arrowhead and must meet it at an angle, never run along
  // it or through a narrow passage. The outline at the tip decides the side of the note.
  for (const nt of notes) {
    const near = SEG.filter((sg) => segDist(nt.T, sg) < 0.6);
    if (!near.length) continue;
    const dirs = near.map(([a, b]) => { const d = [b[0] - a[0], b[1] - a[1]], l = Math.hypot(...d) || 1; return [d[0] / l, d[1] / l]; });
    const target = (side) => (side === "top" ? [nt.T[0] + 3, g[1] - laneEdge("top")] : side === "bottom" ? [nt.T[0] + 3, g[3] + laneEdge("bottom")] : side === "left" ? [g[0] - laneEdge("left"), nt.T[1]] : [g[2] + laneEdge("right"), nt.T[1]]);
    const score = (side) => {
      let T = nt.T;
      const q = target(side);
      let d = [q[0] - T[0], q[1] - T[1]], l = Math.hypot(...d) || 1;
      const ang = Math.min(...dirs.map((u) => (Math.acos(Math.min(1, Math.abs((u[0] * d[0] + u[1] * d[1]) / l))) * 180) / Math.PI));
      // a narrow channel: the leader would first cross the opposite wall – then it starts on that wall instead
      let bt = Infinity, bs = null;
      for (const sg of SEG) {
        if (segDist(T, sg) < 0.6) continue;
        const [a, b] = sg, e = [b[0] - a[0], b[1] - a[1]], den = d[0] * e[1] - d[1] * e[0];
        if (Math.abs(den) < 1e-12) continue;
        const t = ((a[0] - T[0]) * e[1] - (a[1] - T[1]) * e[0]) / den, u = ((a[0] - T[0]) * d[1] - (a[1] - T[1]) * d[0]) / den;
        if (t > 0 && u >= 0 && u <= 1 && t < bt) { bt = t; bs = sg; }
      }
      if (bs && bt * l < 6) {
        const [a, b] = bs, e = [b[0] - a[0], b[1] - a[1]], le = Math.hypot(...e) || 1;
        if (dirs.some((u) => Math.abs(u[0] * e[0] + u[1] * e[1]) / le > 0.94)) { T = [T[0] + d[0] * bt, T[1] + d[1] * bt]; d = [q[0] - T[0], q[1] - T[1]]; l = Math.hypot(...d) || 1; }
      }
      const p2 = [T[0] + (d[0] / l) * 6, T[1] + (d[1] / l) * 6];
      const crossings = SEG.filter((sg) => segDist(T, sg) > 0.6 && segsCross(T, p2, sg)).length;
      // all outlines the leader crosses on its way, and its length
      const all = SEG.filter((sg) => segDist(T, sg) > 0.6 && segsCross(T, q, sg)).length;
      return { ang, crossings, all, l, T };
    };
    const order = [nt.side, ...["top", "bottom", "left", "right"].filter((x) => x !== nt.side)];
    let best = null;
    for (const side of order) {
      const sc = score(side), val = (sc.ang >= 35 ? 100 : sc.ang) - sc.crossings * 30 - sc.all * 2 - sc.l / 25 - (side === nt.side ? 0 : 1);
      if (!best || val > best.val) best = { side, val, T: sc.T };
    }
    nt.side = best.side; nt.T = best.T;
  }
  for (const side of ["top", "bottom", "left", "right"]) {
    const hor = side === "top" || side === "bottom";
    const groups = hor ? [notes.filter((nt) => nt.side === side && nt.T[0] >= gcx), notes.filter((nt) => nt.side === side && nt.T[0] < gcx)] : [notes.filter((nt) => nt.side === side)];
    groups.forEach((list, gi) => {
    const leftward = hor && gi === 1;
    list.sort((p, q) => (hor ? (leftward ? q.T[0] - p.T[0] : p.T[0] - q.T[0]) : p.T[1] - q.T[1]));
    let next = leftward ? Infinity : -Infinity;
    for (const nt of list) {
      const hgt = nt.lines.length * lineH;
      let tipEnd, x0, yS;
      if (hor) {
        if (leftward) { const xe = Math.min(nt.T[0] - 3, next); x0 = xe - nt.w; next = x0 - 4; tipEnd = [xe, 0]; }
        else { x0 = Math.max(nt.T[0] + 3, next); next = x0 + nt.w + 4; tipEnd = [x0, 0]; }
        yS = side === "top" ? g[1] - laneEdge("top") : g[3] + laneEdge("bottom") + hgt;
        tipEnd[1] = yS;
        S.line([x0, yS], [x0 + nt.w, yS]);
        nt.lines.forEach((l, i) => S.text([x0 + 1, yS - 1 - (nt.lines.length - 1 - i) * lineH], l, TXT, { anchor: "start" }));
      } else {
        const y = Math.max(nt.T[1] - 3, next); next = y + hgt + 3;
        yS = y + hgt;
        if (side === "right") { x0 = g[2] + laneEdge("right"); tipEnd = [x0, yS]; S.line([x0, yS], [x0 + nt.w, yS]); }
        else { x0 = g[0] - laneEdge("left") - nt.w; tipEnd = [x0 + nt.w, yS]; S.line([x0, yS], [x0 + nt.w, yS]); }
        nt.lines.forEach((l, i) => S.text([x0 + 1, yS - 1 - (nt.lines.length - 1 - i) * lineH], l, TXT, { anchor: "start" }));
      }
      S.line(nt.T, tipEnd);
      if (nt.end === "dot") S.dot(nt.T); else S.arrow(nt.T, [nt.T[0] - tipEnd[0], nt.T[1] - tipEnd[1]]);
      placed[side].push(nt);
    }
    });
  }
  // ---- angular dimensions (local)
  for (const a of V.angs) {
    const C = P(a.c), r = a.r, pts = [], n = 24;
    for (let i = 0; i <= n; i++) { const t = ((a.a0 + ((a.a1 - a.a0) * i) / n) * Math.PI) / 180; pts.push([C[0] + r * Math.cos(t), C[1] - r * Math.sin(t)]); }
    S.poly(pts, LW.narrow);
    a.legs.forEach((on, k) => { if (!on) return; const t = (([a.a0, a.a1][k]) * Math.PI) / 180; S.line(C, [C[0] + (r + EXT) * Math.cos(t), C[1] - (r + EXT) * Math.sin(t)], LW.narrow); });
    const tg = (deg, sg) => { const t = (deg * Math.PI) / 180; return [-Math.sin(t) * sg, -Math.cos(t) * sg]; };
    const span = a.a1 - a.a0, sgn = Math.sign(span) || 1, arcLen = (Math.abs(span) * Math.PI * r) / 180;
    const at = (deg, rr = r) => { const t = (deg * Math.PI) / 180; return [C[0] + rr * Math.cos(t), C[1] - rr * Math.sin(t)]; };
    let textDegs;
    if (arcLen >= 2 * ARW + 1.5) {
      // room between the legs: arrows inside, pointing outwards
      S.arrow(pts[0], tg(a.a0, -sgn)); S.arrow(pts[n], tg(a.a1, sgn));
      textDegs = [(a.a0 + a.a1) / 2, a.a1 + sgn * 16, a.a0 - sgn * 16];
    } else {
      // too short (ISO 129-1): arrows outside, pointing at the legs, with short arc extensions
      const ext = ((ARW + 2.5) / r) * (180 / Math.PI), e0 = [], e1 = [];
      for (let i = 0; i <= 8; i++) { e0.push(at(a.a0 - sgn * (ext * i) / 8)); e1.push(at(a.a1 + sgn * (ext * i) / 8)); }
      S.poly(e0, LW.narrow); S.poly(e1, LW.narrow);
      S.arrow(pts[0], tg(a.a0, sgn)); S.arrow(pts[n], tg(a.a1, -sgn));
      textDegs = [a.a1 + sgn * (ext + 10), a.a0 - sgn * (ext + 10), (a.a0 + a.a1) / 2];
    }
    // the value where it touches the fewest lines and no hatching
    let best = null;
    for (const deg of [...textDegs, ...textDegs.map((x) => x + 12), ...textDegs.map((x) => x - 12)]) for (const dr of [2.5, 4.5, 7]) {
      const tm = (deg * Math.PI) / 180, w = textW(a.text), tr = r + dr + (w / 2) * Math.abs(Math.cos(tm));
      const q = [C[0] + tr * Math.cos(tm), C[1] - tr * Math.sin(tm)];
      const cost = boxCost(q[0] - w / 2, q[1] - TXT / 2, q[0] + w / 2, q[1] + TXT / 2) + dr * 0.08 + Math.abs(deg - textDegs[0]) * 0.004;
      if (!best || cost < best.cost) best = { q, cost };
    }
    S.text([best.q[0], best.q[1] + TXT / 2], a.text);
  }
  // ---- view designation above the view (ISO 128-3): "A–A", "Z (5:1)"
  const b0 = boxOf(S.items);
  if (V.label) S.text([(g[0] + g[2]) / 2, b0[1] - 3], V.label, 5);
  return { items: S.items, box: boxOf(S.items), g };
}

// ------------------------------------------------------------------ frame, grid reference, title block
function frame(S, meta, sheetNo, nSheets, sc) {
  const x0 = FRAME.l, y0 = FRAME.t, x1 = PW - FRAME.r, y1 = PH - FRAME.b;
  S.rect(x0, y0, x1 - x0, y1 - y0, LW.frame);
  // centring marks (ISO 5457): 0.7 mm, from the trimmed edge 5 mm into the frame
  for (const [a, b] of [[[PW / 2, 0], [PW / 2, y0 + 5]], [[PW / 2, PH], [PW / 2, y1]], [[0, PH / 2], [x0 + 5, PH / 2]], [[PW, PH / 2], [x1 - 5, PH / 2]]]) S.line(a, b, LW.frame);
  // grid reference (ISO 5457): 50 mm fields from the centring marks, numbers along top/bottom, letters along the sides
  const xs = [x0], ys = [y0];
  for (let x = PW / 2 - 50 * Math.floor((PW / 2 - x0) / 50); x < x1; x += 50) if (x > x0 + 1) xs.push(x);
  xs.push(x1);
  for (let y = PH / 2 - 50 * Math.floor((PH / 2 - y0) / 50); y < y1; y += 50) if (y > y0 + 1) ys.push(y);
  ys.push(y1);
  for (const x of xs.slice(1, -1)) { S.line([x, y0], [x, y0 - 5], LW.grid); S.line([x, y1], [x, y1 + 5], LW.grid); }
  for (const y of ys.slice(1, -1)) { S.line([x0, y], [x0 - 5, y], LW.grid); S.line([x1, y], [x1 + 5, y], LW.grid); }
  for (let i = 0; i + 1 < xs.length; i++) { const cx = (xs[i] + xs[i + 1]) / 2; S.text([cx, y0 - 3], String(i + 1), 3.5); S.text([cx, y1 + 6.5], String(i + 1), 3.5); }
  for (let i = 0; i + 1 < ys.length; i++) { const cy = (ys[i] + ys[i + 1]) / 2 + 1.75, L = String.fromCharCode(65 + i); S.text([x0 - 10, cy], L, 3.5); S.text([x1 + 5, cy], L, 3.5); }
  // title block (ISO 7200), 180 mm wide, bottom right
  const tx = x1 - TB.w, ty = y1 - TB.h, D = meta.drawing || {};
  S.rect(tx, ty, TB.w, TB.h, LW.frame);
  const cell = (x, y, w, h, label, value, vh = 2.5, bold = false) => {
    S.rect(tx + x, ty + y, w, h, LW.narrow);
    S.text([tx + x + 1, ty + y + 2.2], label, 1.8, { anchor: "start" });
    if (value) { const fit = Math.min(vh, (vh * (w - 2.4)) / Math.max(textW(value, vh) * (bold ? 1.08 : 1), 1e-6)); S.text([tx + x + 1.2, ty + y + h - 1.8], value, fit, { anchor: "start", bold }); }
  };
  cell(0, 0, 44, 9, "Created by", D.creator || "");
  cell(44, 0, 44, 9, "Approved by", D.approver || "");
  cell(88, 0, 46, 9, "Document type", "Detail drawing");
  cell(134, 0, 46, 9, "Document status", D.status || "");
  cell(0, 9, 88, 18, "Legal owner", D.owner || "", 3.5, true);
  cell(0, 27, 88, 9, "Technical reference", `Generated with Capillary Shaper ${meta.version}`, 2.2);
  cell(88, 9, 92, 18, "Title, supplementary title", "", 3.5);
  S.text([tx + 89.2, ty + 9 + 8.2], "Capillary test body", 3.5, { anchor: "start", bold: true });
  S.text([tx + 89.2, ty + 9 + 14.5], S.title, 2.5, { anchor: "start" });
  cell(88, 27, 44, 9, "Identification number", meta.label, 2.9, true);
  cell(132, 27, 8, 9, "Rev.", "A");
  cell(140, 27, 22, 9, "Date of issue", meta.date, 2.3);
  cell(162, 27, 8, 9, "Lang.", "en", 2.3);
  cell(170, 27, 10, 9, "Sheet", `${sheetNo}/${nSheets}`, 2.3);
  // strip above the title block: data presented outside the title block fields (ISO 7200, 4.4)
  const sy = ty - TB.strip;
  const sCell = (x, w, label, value) => { S.rect(tx + x, sy, w, TB.strip, LW.narrow); S.text([tx + x + 1, sy + 2.2], label, 1.8, { anchor: "start" }); if (value) S.text([tx + x + 1.2, sy + TB.strip - 1.8], value, 2.5, { anchor: "start" }); };
  sCell(0, 26, "Scale (ISO 5455)", sc || "–");
  sCell(26, 30, "Projection (ISO 5456-2)", "");
  projSymbol(S, [tx + 26 + 9, sy + 5.8]);
  sCell(56, 30, "Dimensions", meta.units === "in" ? "inch" : "mm");
  sCell(86, 34, "Tolerancing", "ISO 8015");
  sCell(120, 36, "Material", D.material || "");
  sCell(156, 24, "General notes", `sheet ${nSheets}`);
}
function projSymbol(S, [x, y]) { // first angle (ISO 5456-2): truncated cone on the left, circles on the right
  const h = 1.2;
  S.poly([[x, y - h], [x + 6, y - 2 * h], [x + 6, y + 2 * h], [x, y + h]], LW.narrow, null, true);
  S.line([x - 1.5, y], [x + 7.5, y], LW.narrow * 0.7, [2, 0.5, 0.4, 0.5]);
  S.circle([x + 13, y], 2 * h); S.circle([x + 13, y], h);
  S.line([x + 13 - 3, y], [x + 13 + 3, y], LW.narrow * 0.7, [2, 0.5, 0.4, 0.5]);
}

// ------------------------------------------------------------------ helpers
export function fmtLen(v, units) {
  if (units === "in") { let s = (v / INCH).toFixed(4); s = s.replace(/0+$/, "").replace(/\.$/, ""); return s === "-0" ? "0" : s; }
  let s = v.toFixed(3); s = s.replace(/0+$/, "").replace(/\.$/, ""); return s === "-0" ? "0" : s;
}
// area for views: inside the frame, above the strip of the title block
const AREA = { x0: FRAME.l + 6, y0: FRAME.t + 6, x1: PW - FRAME.r - 6, y1: PH - FRAME.b - TB.h - TB.strip - 4 };
// free area left of the title block for short notes
const NOTE_AREA = { x0: FRAME.l + 4, y0: PH - FRAME.b - TB.h - TB.strip + 2, x1: PW - FRAME.r - TB.w - 4, y1: PH - FRAME.b - 2 };
const fitsArea = (w, h, area = AREA) => w <= area.x1 - area.x0 && h <= area.y1 - area.y0;
// Placement of a group of view boxes inside the frame, keeping clear of the title block (an L-shaped area).
const INNER = { x0: FRAME.l + 5, y0: FRAME.t + 5, x1: PW - FRAME.r - 5, y1: PH - FRAME.b - 4 };
const TBZ = { x0: PW - FRAME.r - TB.w - 4, y0: PH - FRAME.b - TB.h - TB.strip - 4 };
function placeRects(rects) {
  const bx = rects.reduce((b, r) => [Math.min(b[0], r[0]), Math.min(b[1], r[1]), Math.max(b[2], r[2]), Math.max(b[3], r[3])], [Infinity, Infinity, -Infinity, -Infinity]);
  const dxs = [INNER.x0 - bx[0], INNER.x1 - bx[2]], dys = [INNER.y0 - bx[1], INNER.y1 - bx[3]];
  if (dxs[0] > dxs[1] || dys[0] > dys[1]) return null;
  const ok = (dx, dy) => rects.every((r) => r[2] + dx <= TBZ.x0 || r[3] + dy <= TBZ.y0);
  // prefer the centre of the area above the title block, then anything that fits
  const cxA = (INNER.x0 + INNER.x1) / 2, cyA = (INNER.y0 + TBZ.y0) / 2;
  const cand = [];
  for (let i = 0; i <= 12; i++) for (let j = 0; j <= 12; j++) cand.push([dxs[0] + ((dxs[1] - dxs[0]) * i) / 12, dys[0] + ((dys[1] - dys[0]) * j) / 12]);
  const pref = [Math.min(dxs[1], Math.max(dxs[0], cxA - (bx[0] + bx[2]) / 2)), Math.min(dys[1], Math.max(dys[0], cyA - (bx[1] + bx[3]) / 2))];
  cand.unshift(pref);
  cand.sort((p, q) => Math.hypot(p[0] - pref[0], p[1] - pref[1]) - Math.hypot(q[0] - pref[0], q[1] - pref[1]));
  for (const [dx, dy] of cand) if (ok(dx, dy)) return [dx, dy];
  return null;
}
const shift = (b, dx, dy) => [b[0] + dx, b[1] + dy, b[2] + dx, b[3] + dy];
function wrap(t, maxW, h = TXT) {
  const out = []; let cur = "";
  for (const w of String(t).split(" ")) { const nx = cur ? cur + " " + w : w; if (textW(nx, h) > maxW && cur) { out.push(cur); cur = w; } else cur = nx; }
  if (cur) out.push(cur);
  return out;
}

// ------------------------------------------------------------------ main
export function makeBlueprint(R, B, built, P, meta, buildOpts = {}) {
  const { shape, D, f } = built;
  const log = meta.log || (() => {});
  const clipped = (min, max) => { log("section"); return B.build(P, { ...buildOpts, clip: [min, max] }).shape; };
  const U = P.units, F = (v) => fmtLen(v, U), A = (v) => `${+(+v).toFixed(3)}°`; // angles stay in degrees
  const HN = (h) => (h.thread === "custom" ? "Ø" + F(h.dia) : h.thread); // hole size: thread or free diameter
  const L = P.body.length, H = P.body.height, T = D.T, C = P.connector, c = P.capillary, Sn = P.sensor;
  const conH = meta.connectorHeight ?? C.height, conD = meta.connectorDia ?? C.dia;
  const EPS = 0.003, big = 4 * Math.max(L, H + conH, T, 50);
  const sheets = [], N = 5;
  // capillary at the body centre (x = 0, where B–B cuts) and at the left end face (s = 0)
  const zCap = D.waveZ(0), d0 = D.dAt(0), dEndL = D.dAt(L / 2);
  const plain = D.plain;
  const footnote = (S, lines) => {
    let y = NOTE_AREA.y0 + 3;
    for (const l of lines) for (const w of wrap(l, NOTE_AREA.x1 - NOTE_AREA.x0)) { if (y > NOTE_AREA.y1) return; S.text([NOTE_AREA.x0, y], w, TXT, { anchor: "start" }); y += TXT * 1.6; }
  };
  const gen = ["General tolerances and surface data are not specified (nominal geometry).", `Dimensions in ${U === "in" ? "inch" : "mm"}. General notes: sheet ${N}.`];

  // ================= Sheet 1: front, top and left view (first-angle arrangement) =================
  {
    log("views");
    const FV = new View(CAM.front), TV = new View(CAM.top), LV = new View(CAM.side);
    Object.assign(FV, project(R, shape, CAM.front)); Object.assign(TV, project(R, shape, CAM.top)); Object.assign(LV, project(R, shape, CAM.side));
    // front view
    FV.dim("top", [L / 2, 0, H / 2], [-L / 2, 0, H / 2], F(L));
    FV.dim("top", [conD / 2, 0, H / 2 + conH], [-conD / 2, 0, H / 2 + conH], "Ø" + F(conD));
    FV.dim("left", [L / 2, 0, -H / 2], [L / 2, 0, H / 2], F(H));
    FV.dim("right", [-L / 2, 0, H / 2], [-conD / 2, 0, H / 2 + conH], F(conH));
    FV.cut([0, 0, H / 2 + conH], [0, 0, -H / 2], "B", [1, 0]);
    if (Sn.enabled) {
      const zs = D.zs, fw = Sn.floorW / 2, fh = Sn.floorH / 2;
      FV.dim("bottom", [fw, T / 2, zs - fh], [-fw, T / 2, zs - fh], F(Sn.floorW));
      FV.dim("right", [-fw, T / 2, zs - fh], [-fw, T / 2, zs + fh], F(Sn.floorH));
      if (!Sn.centered) { FV.centre([fw + 3, 0, zs], [-fw - 3, 0, zs]); FV.dim("right", [-L / 2, 0, -H / 2], [-fw - 3, 0, zs], F(zs + H / 2)); }
      if (f.sensorHoles.length) {
        const Hs = Sn.holes, SG = sensorHoleGeom(P, D), fx = SG.face[0], r = SG.r;
        for (const sx of [-1, 1]) for (const sz of [1, -1]) FV.cross([sx * fx, T / 2, zs + sz * Hs.spacing / 2], r);
        FV.dim("right", [-fx, T / 2, zs - Hs.spacing / 2], [-fx, T / 2, zs + Hs.spacing / 2], F(Hs.spacing));
        const zC = zs + Hs.spacing / 2;
        FV.cut([L / 2, 0, zC], [-L / 2, 0, zC], "C", [0, 1]);
        FV.note([fx + r * 0.7, T / 2, zC + r * 0.7], [`${f.sensorHoles.length}× ${HN(Hs)}`, `to the floor corner`, `(see C–C)`], "left");
      }
    }
    if (P.engraving.enabled) FV.note([P.engraving.size * 1.5, T / 2, -H / 2 + P.engraving.baseline + P.engraving.size * 0.3], ["Engraving", `(note 6, sheet ${N})`], "left", "dot");
    // top view
    TV.dim("left", [L / 2, -T / 2, H / 2], [L / 2, T / 2, H / 2], F(T));
    TV.cut([L / 2, 0, H / 2], [-L / 2, 0, H / 2], "A", [0, -1]);
    TV.cross([0, 0, H / 2 + conH], conD / 2);
    if (C.source === "default") {
      const ch = C.holes, q = ch.pitch / 2, hr = holeDia(ch) / 2, on = ch.on.filter(Boolean).length;
      for (const [x, y] of [[-q, -q], [-q, q], [q, -q], [q, q]]) TV.cross([x, y, H / 2 + conH], hr);
      TV.dim("bottom", [q, q, H / 2 + conH], [-q, q, H / 2 + conH], F(ch.pitch));
      TV.dim("right", [-q, -q, H / 2 + conH], [-q, q, H / 2 + conH], F(ch.pitch));
      if (on) TV.note([-q - hr * 0.7, -q - hr * 0.7, H / 2 + conH], [`${on}× ${HN(ch)}, depth ${F(ch.depth)}`, `chamfer ${F(ch.chamfer)}×45°`, `vent pocket ${F(ch.vent)}`], "right");
    } else if (meta.conRec?.mode === "param" && C.upload) {
      const G = connectorGeometry(meta.conRec, C.upload), on = G.holes.filter((h) => h.on);
      for (const h of on) TV.cross([h.x, h.y, H / 2 + conH], h.r);
      const xs = [...new Set(on.map((h) => +h.x.toFixed(4)))].filter((x) => x < 0), ys = [...new Set(on.map((h) => +h.y.toFixed(4)))].filter((y) => y > 0);
      for (const x of xs) TV.dim("bottom", [0, conD / 2, H / 2 + conH], [x, conD / 2, H / 2 + conH], F(-x));
      for (const y of ys) TV.dim("right", [-conD / 2, 0, H / 2 + conH], [-conD / 2, y, H / 2 + conH], F(y));
      if (on.length) TV.note([on[0].x, on[0].y - on[0].r, H / 2 + conH], [`${on.length}× ${HN(C.upload.holes)}, depth ${F(C.upload.holes.depth)}`, "with vent pocket"], "right");
    }
    // left view (end face at +X)
    const E = P.endHoles, dE = holeDia(E), nE = E.on.filter(Boolean).length;
    for (const sz of [1, -1]) for (const sy of [-1, 1]) LV.cross([L / 2, sy * E.dy, D.zOut + sz * E.dz], dE / 2);
    LV.cross([L / 2, 0, D.zOut], dEndL / 2);
    LV.dim("bottom", [L / 2, -E.dy, D.zOut - E.dz], [L / 2, E.dy, D.zOut - E.dz], F(2 * E.dy));
    LV.dim("right", [L / 2, E.dy, D.zOut - E.dz], [L / 2, E.dy, D.zOut + E.dz], F(2 * E.dz));
    LV.dim("right", [L / 2, T / 2, -H / 2], [L / 2, 0, D.zOut], F(D.zOut + H / 2));
    if (nE) LV.note([L / 2, E.dy - dE * 0.35, D.zOut + E.dz + dE * 0.35], [`${nE}× ${HN(E)}`, `depth ${F(E.depth)}`, "both end faces", `vent pocket ${F(E.vent)}`], "top");
    LV.note([L / 2, -dEndL * 0.35, D.zOut - dEndL * 0.35], [`Ø${F(dEndL)}`, "capillary"], "bottom");
    // scale and arrangement: front view, top view below it, left view to its right (ISO 5456-2)
    let best = null;
    for (const [a, b] of SCALES) {
      const s = a / b;
      const rf = renderView(FV, s), rt = renderView(TV, s), rl = renderView(LV, s);
      const gap = 6;
      const lx = rf.box[2] + gap - rl.box[0]; // left view origin x (relative to the front view origin)
      const overlapX = rt.box[2] > lx + rl.box[0] && rt.box[0] < lx + rl.box[2];
      const ty = Math.max(rf.box[3], overlapX ? rl.box[3] : -Infinity) + gap - rt.box[1]; // top view origin y
      const o = placeRects([rf.box, shift(rt.box, 0, ty), shift(rl.box, lx, 0)]);
      if (o || (a === 1 && b === 10)) { best = { s, rf, rt, rl, lx, ty, o: o || [AREA.x0 - rf.box[0], AREA.y0 - rf.box[1]] }; break; }
    }
    const S = new Sheet("Views"), o = best.o;
    S.add(best.rf.items, o[0], o[1]); S.add(best.rt.items, o[0], o[1] + best.ty); S.add(best.rl.items, o[0] + best.lx, o[1]);
    frame(S, meta, 1, N, scaleTxt(best.s));
    sheets.push(S);
  }

  // fit helper: the first (largest) scale at which the arrangement fits; arrange(s) -> { parts: [[render, dx, dy]], ... } | null
  const fitScales = (arrange, list = SCALES) => {
    for (const [a, b] of list) { const s = a / b, lay = arrange(s); if (!lay) continue; const o = placeRects(lay.parts.map(([r, dx, dy]) => shift(r.box, dx, dy))); if (o) return { s, ...lay, o }; }
    return null;
  };
  const put = (S, lay) => lay.parts.forEach(([r, dx, dy]) => S.add(r.items, lay.o[0] + dx, lay.o[1] + dy));
  const withWave = (V, s) => { const r = renderView(V, s); if (V.wave) r.items.push({ t: "poly", pts: V.wave.map(([u, v]) => [s * u, -s * v]), w: LW.narrow, dash: CHAIN }); return r; };

  // ================= Sheet 2: section A–A =================
  let Zview = null, Yview = null;
  {
    log("section A–A");
    const halfA = clipped([-big, -big, -big], [big, EPS, big]);
    const AA = new View(CAM.front, "A–A");
    Object.assign(AA, project(R, halfA, CAM.front, null, true));
    AA.faces = sectionFaces(halfA, 1, EPS).map((fc) => fc.map((pl) => pl.map((p) => AA.uv(p))));
    AA.wave = D.wavePts(-L / 2, L / 2).map(([x, z]) => AA.uv([x, 0, z]));
    AA.centre([L / 2, 0, D.zm], [-L / 2, 0, D.zm]);
    AA.dim("right", [-L / 2, 0, -H / 2], [-L / 2, 0, D.zm], F(D.zm + H / 2));
    AA.dim("left", [L / 2, 0, -H / 2], [L / 2, 0, D.zOut], F(D.zOut + H / 2));
    const I = P.inlets, crests = inletCrests(P);
    AA.note([I.mainDia / 2, 0, H / 2 + conH * 0.5], [`Main inlet Ø${F(I.mainDia)}`, C.source === "default" ? `port cone Ø${F(I.mainDia)} to Ø${F(I.mainDia + C.portWiden)}, chamfer ${F(C.portChamfer)}` : C.source === "kf" ? "KF type connector port" : "port as uploaded"], "top");
    if (crests.length) {
      const zU = H / 2 - I.upperDepth, zL = (k) => D.crestZ(k) + I.lowerHeight;
      // positions: with a constant period the pairs are symmetric; otherwise both sides are dimensioned
      const sym = plain || (!D.cap.pVaries && P.capillary.profile !== "formula");
      const ks = [...new Set(crests)].filter((k) => k !== 0 && !(sym && I.mode === "pairs" && k < 0) && Number.isFinite(D.crestX(k)));
      // inlet positions: dimensioned to the axis of the vertical inlet leg, whose centre line is extended to the top
      // face (ISO 129-1: a centre line may serve as extension line) – no extension line runs through the channel
      for (const k of ks) {
        if (!I.path) AA.centre([D.crestX(k), 0, D.crestZ(k)], [D.crestX(k), 0, H / 2]);
        AA.dim("top", [0, 0, H / 2 + conH], [D.crestX(k), 0, H / 2], F(Math.abs(D.crestX(k))));
      }
      if (!I.path) {
        AA.dim("right", [-L / 2, 0, H / 2], [0, 0, zU], F(I.upperDepth));
        const k0 = -Math.max(...crests.map((k) => Math.abs(k)));
        const kk = crests.includes(k0) || I.mode === "pairs" ? k0 : -k0;
        if (Number.isFinite(D.crestX(kk))) AA.dim("right", [D.crestX(kk), 0, D.crestZ(kk)], [D.crestX(kk), 0, zL(kk)], F(I.lowerHeight));
      }
      const groups = [...new Set(crests.map((k) => (I.mode === "pairs" ? Math.abs(k) : k)))];
      for (const k of groups) {
        const xc = D.crestX(k), d = inletDiaFor(P, k);
        if (!Number.isFinite(xc)) continue;
        AA.note([xc - d / 2, 0, D.crestZ(k) + I.lowerHeight * 0.3], [`Inlet at crest ${I.mode === "pairs" && k ? "±" + k : k}: Ø${F(d)}`, `bend radius R${F(I.bendR)}${I.path ? ", uploaded routing" : ""}`], "bottom");
      }
    }
    // local wave values around the centre (detail Z)
    const p0 = plain || P.capillary.profile === "formula" ? c.p : D.cap.pAt(0), a0 = plain ? c.a : D.cap.aAt(0);
    const near = D.wavePts(-0.75 * p0, 0.75 * p0);
    const zNlo = Math.min(...near.map(([x, z]) => z - D.dAt(x) / 2)), zNhi = Math.max(...near.map(([x, z]) => z + D.dAt(x) / 2));
    const zNote = plain ? D.zm - c.a - c.d / 2 : Math.min(...D.wavePts(0, 0.6 * p0).map(([x, z]) => z - D.dAt(x) / 2));
    AA.note([p0 * 0.5, 0, zNote], plain ? [`Capillary Ø${F(c.d)}`, `wave p ${F(c.p)}, a ${F(c.a)} (detail Z)`] : [`Capillary: ${profileName(P)}`, `${D.cap.dVaries || D.cap.pVaries || D.cap.aVaries ? "d, p, a change along the length (sheet 5)" : `Ø${F(c.d)}, p ${F(c.p)}, a ${F(c.a)}`}`], "bottom");
    AA.detail([0, 0, (zNlo + zNhi) / 2], Math.max(0.8 * p0, (zNhi - zNlo) / 2 + 1.5), "Z");
    const lay = fitScales((s) => ({ parts: [[withWave(AA, s), 0, 0]] })) || { s: 0.1, parts: [[withWave(AA, 0.1), 0, 0]], o: [AREA.x0, AREA.y0] };
    const S = new Sheet("Section A–A");
    put(S, lay);
    frame(S, meta, 2, N, scaleTxt(lay.s));
    sheets.push(S);
    // detail Z (drawn on sheet 4)
    const wx = 0.75 * p0, zlo = zNlo - 1.5, zhi = zNhi + 1.5;
    log("detail Z");
    const detZ = clipped([-wx, -big, zlo], [wx, EPS, zhi]);
    const Z = new View(CAM.front);
    Object.assign(Z, project(R, detZ, CAM.front, [[-wx, zlo], [wx, zhi]], true));
    Z.faces = sectionFaces(detZ, 1, EPS).map((fc) => fc.map((pl) => pl.map((p) => Z.uv(p))));
    Z.wave = D.wavePts(-wx, wx).map(([x, z]) => Z.uv([x, 0, z]));
    Z.centre([wx, 0, D.zm], [-wx, 0, D.zm]);
    if (plain && c.a > 0) {
      Z.dim("top", [c.p / 2, 0, D.zm - c.a], [-c.p / 2, 0, D.zm - c.a], F(c.p));
      Z.dim("right", [-wx, 0, D.zm], [0, 0, zCap], F(c.a));
      const xr = Math.min(D.R * Math.cos(Math.PI / 2 - 0.35), 0.45 * c.p / 2);
      Z.note([-xr, 0, zCap - D.R + Math.sqrt(D.R * D.R - xr * xr)], [`R${F(D.R)} centre line`, "(tangent arcs)"], "bottom", "arrow");
    }
    if (!plain && P.capillary.profile !== "formula" && a0 > 0) {
      // local period between the neighbouring valleys and the local amplitude
      const xv1 = D.cap.crestX(0) + (D.cap.crestX(1) - D.cap.crestX(0)) / 2, xv0 = D.cap.crestX(0) - (D.cap.crestX(0) - D.cap.crestX(-1)) / 2;
      if (Math.abs(xv1 - xv0) < 2 * wx) Z.dim("top", [xv1, 0, D.zm - a0], [xv0, 0, D.zm - a0], F(xv1 - xv0));
      Z.dim("right", [-wx, 0, D.zm], [0, 0, zCap], F(zCap - D.zm));
      Z.note([0.45 * p0, 0, D.waveZ(0.45 * p0)], [profileName(P), "centre line"], "bottom", "arrow");
    }
    Z.dim("left", [0, 0, zCap - d0 / 2], [0, 0, zCap + d0 / 2], "Ø" + F(d0));
    Zview = Z;
  }

  // ================= Sheet 3: sections B–B and C–C =================
  {
    log("section B–B");
    const halfB = clipped([-big, -big, -big], [EPS, big, big]);
    const BB = new View(CAM.side, "B–B");
    Object.assign(BB, project(R, halfB, CAM.side, null, true));
    BB.faces = sectionFaces(halfB, 0, EPS).map((fc) => fc.map((pl) => pl.map((p) => BB.uv(p))));
    BB.dim("bottom", [0, -T / 2, -H / 2], [0, T / 2, -H / 2], F(T));
    BB.cross([0, 0, zCap], d0 / 2);
    if (Sn.enabled) {
      const zs = D.zs, fh = Sn.floorH / 2, tTB = Math.tan((Sn.draftTB * Math.PI) / 180);
      BB.dim("bottom", [0, D.yFloor, zs - fh], [0, T / 2, zs - fh - Sn.depth * tTB], F(Sn.depth));
      BB.dim("right", [0, D.yFloor, zs - fh], [0, D.yFloor, zs + fh], F(Sn.floorH));
      BB.ang([0, D.yFloor, zs + fh], 0, Sn.draftTB, A(Sn.draftTB), 10, [true, false]);
      BB.detail([0, D.yFloor / 2, zCap], d0 / 2 + (D.yFloor - d0 / 2) + 1.2, "Y");
    }
    let CC = null;
    if (Sn.enabled && f.sensorHoles.length) {
      log("section C–C");
      const Hs = Sn.holes, ang = Hs.angle, zC = D.zs + Hs.spacing / 2 + 0.002, SG = sensorHoleGeom(P, D), r = SG.r;
      const fx = SG.face[0];
      const xr = Math.min(L / 2, Math.max(fx + 2 * r + 3, Sn.floorW / 2 + Sn.depth * Math.tan((Sn.draftSide * Math.PI) / 180) + 4));
      const halfC = clipped([-xr, -T / 2 - 1, zC - 3], [xr, T / 2 + 1, zC]);
      CC = new View(CAM.top, "C–C");
      Object.assign(CC, project(R, halfC, CAM.top, [[-xr, -T / 2], [xr, T / 2]], true));
      CC.faces = sectionFaces(halfC, 2, zC).map((fc) => fc.map((pl) => pl.map((p) => CC.uv(p))));
      CC.centre([xr, 0, zC], [-xr, 0, zC]);
      for (const sx of [-1, 1]) CC.centre([sx * SG.E[0], SG.E[1], zC], [sx * fx, T / 2, zC]);
      CC.dim("bottom", [Sn.floorW / 2, D.yFloor, zC], [-Sn.floorW / 2, D.yFloor, zC], F(Sn.floorW));
      CC.ang([-SG.C[0], SG.C[1], zC], -ang, 0, A(ang), 14, [false, true]);
      CC.ang([-Sn.floorW / 2, D.yFloor, zC], -90, -90 + Sn.draftSide, A(Sn.draftSide), 12, [true, false]);
      const pos = [Hs.cornerOffset ? `hole axis ${F(Hs.cornerOffset)} beside the floor corner` : "hole axis through the floor corner", Hs.extraDepth ? `ends ${F(Hs.extraDepth)} beyond the corner` : "ends level with the corner"];
      CC.note([-fx + r * 0.6, T / 2 - r * 0.6 - 0.2, zC], [`${f.sensorHoles.length}× ${HN(Hs)}, depth ${F(SG.depth)}`, ...pos, `vertical spacing ${F(Hs.spacing)} (sheet 1)`], "bottom");
    }
    const arrange = (s) => {
      const rb = renderView(BB, s);
      if (!CC) return { parts: [[rb, 0, 0]] };
      const rc = renderView(CC, s);
      return { parts: [[rb, 0, 0], [rc, rb.box[2] + 14 - rc.box[0], rb.box[1] - rc.box[1]]] };
    };
    const arrangeStack = (s) => {
      const rb = renderView(BB, s);
      if (!CC) return null;
      const rc = renderView(CC, s);
      return { parts: [[rb, 0, 0], [rc, rb.box[0] - rc.box[0], rb.box[3] + 8 - rc.box[1]]] };
    };
    let lay = null;
    for (const sc of SCALES) { lay = fitScales(arrange, [sc]) || fitScales(arrangeStack, [sc]); if (lay) break; }
    lay = lay || { s: 0.1, ...arrange(0.1), o: [AREA.x0, AREA.y0] };
    const S = new Sheet(CC ? "Sections B–B, C–C" : "Section B–B");
    put(S, lay);
    frame(S, meta, 3, N, scaleTxt(lay.s));
    sheets.push(S);
    // detail Y (drawn on sheet 4)
    if (Sn.enabled) {
      log("detail Y");
      const y0 = -d0 / 2 - 1.2, y1 = D.yFloor + 1.6, z0 = zCap - d0 / 2 - 1.6, z1 = zCap + d0 / 2 + 1.6;
      const det = clipped([-big, y0, z0], [EPS, y1, z1]);
      const Y = new View(CAM.side);
      Object.assign(Y, project(R, det, CAM.side, [[y0, z0], [y1, z1]], true));
      Y.faces = sectionFaces(det, 0, EPS).map((fc) => fc.map((pl) => pl.map((p) => Y.uv(p))));
      Y.cross([0, 0, zCap], d0 / 2);
      Y.dim("left", [0, 0, zCap - d0 / 2], [0, 0, zCap + d0 / 2], "Ø" + F(d0));
      Y.dim("bottom", [0, d0 / 2, zCap], [0, D.yFloor, z0 + 0.3], F(D.yFloor - d0 / 2));
      Yview = Y;
    }
  }

  // ================= Sheet 4: details Z and Y, each at its own enlarged scale =================
  {
    const S = new Sheet(Yview ? "Details Z and Y" : "Detail Z");
    const big2 = SCALES.filter(([a]) => a >= 2);
    let best = null;
    for (const [a, b] of big2) for (const [a2, b2] of Yview ? big2 : [[1, 1]]) {
      const sZ = a / b, sY = a2 / b2;
      Zview.label = `Z (${scaleTxt(sZ)})`;
      const rz = withWave(Zview, sZ);
      let parts = [[rz, 0, 0]];
      if (Yview) {
        Yview.label = `Y (${scaleTxt(sY)})`;
        const ry = renderView(Yview, sY);
        parts = [[rz, 0, 0], [ry, rz.box[2] + 16 - ry.box[0], (rz.box[1] + rz.box[3]) / 2 - (ry.box[1] + ry.box[3]) / 2]];
        let o = placeRects(parts.map(([r, dx, dy]) => shift(r.box, dx, dy)));
        if (!o) { parts = [[rz, 0, 0], [ry, rz.box[0] - ry.box[0], rz.box[3] + 10 - ry.box[1]]]; o = placeRects(parts.map(([r, dx, dy]) => shift(r.box, dx, dy))); }
        if (!o) continue;
        const score = Math.min(sZ, sY) * 1000 + sZ * sY;
        if (!best || score > best.score) best = { score, parts, o, sZ, sY };
      } else {
        const o = placeRects([rz.box]);
        if (o && !best) best = { score: sZ, parts, o, sZ };
      }
    }
    if (!best) { Zview.label = "Z (2:1)"; const rz = withWave(Zview, 2); best = { parts: [[rz, 0, 0]], o: [AREA.x0 - rz.box[0], AREA.y0 - rz.box[1]], sZ: 2 }; }
    // the labels must match the scales that were finally chosen
    if (best.parts[0]) { Zview.label = `Z (${scaleTxt(best.sZ)})`; best.parts[0][0] = withWave(Zview, best.sZ); }
    if (Yview && best.sY) { Yview.label = `Y (${scaleTxt(best.sY)})`; best.parts[1][0] = renderView(Yview, best.sY); }
    put(S, best);
    frame(S, meta, 4, N, "see views");
    sheets.push(S);
  }

  // ================= Sheet 5: data, general notes, isometric view =================
  {
    log("isometric");
    const S = new Sheet("Parameters and general notes");
    const pc = new R.ProjectionCamera([0, 0, 0], [-0.62, 0.62, 0.48]);
    const pls = hlrPolylines(R, shape, pc);
    let bx0 = Infinity, bx1 = -Infinity, by0 = Infinity, by1 = -Infinity;
    for (const pl of pls) for (const [x, y] of pl) { bx0 = Math.min(bx0, x); bx1 = Math.max(bx1, x); by0 = Math.min(by0, y); by1 = Math.max(by1, y); }
    const isoW = 110, isoH = 48, ix0 = AREA.x1 - isoW, iy0 = AREA.y0 + 2;
    const si = Math.min(isoW / (bx1 - bx0), isoH / (by1 - by0));
    const ox = ix0 - si * bx0 + (isoW - si * (bx1 - bx0)) / 2, oy = iy0 + si * by1;
    for (const pl of pls) S.poly(pl.map(([x, y]) => [ox + si * x, oy - si * y]), LW.wide * 0.7);
    S.text([ix0 + isoW / 2, iy0 + isoH + 5], "Isometric view (ISO 5456-3), not to scale", TXT);
    // parameter table
    const rows = meta.paramRows, colW = [30, 52, 40], rowH = 3.9;
    let x = AREA.x0, y = AREA.y0 + 4, col = 0;
    const head = () => {
      ["Group", "Parameter", "Value"].forEach((h, i) => S.text([x + colW.slice(0, i).reduce((p, q) => p + q, 0) + 1, y], h, TXT, { anchor: "start", bold: true }));
      S.line([x, y + 1.4], [x + 122, y + 1.4], LW.narrow); y += 1.4;
    };
    S.text([x, y - 0.5], "Parameters", 3.5, { anchor: "start" }); y += 6;
    head();
    const yMax = PH - FRAME.b - TB.h - TB.strip - 3;
    for (const r of rows) {
      y += rowH;
      if (y > yMax && col === 0) { col = 1; x = AREA.x0 + 128; y = iy0 + isoH + 16; head(); y += rowH; }
      r.forEach((c2, i) => {
        const maxW = colW[i] - 2; let t = String(c2);
        while (textW(t, 2.2) > maxW && t.length > 4) t = t.slice(0, -2) + "…";
        S.text([x + colW.slice(0, i).reduce((p, q) => p + q, 0) + 1, y], t, 2.2, { anchor: "start" });
      });
    }
    // general notes (right column below the isometric view, or below the second table column)
    const gx = col ? AREA.x0 + 128 : ix0, gw = col ? 128 : isoW;
    let gy = col ? y + 8 : iy0 + isoH + 14;
    const notes = [
      `Dimensions in ${U === "in" ? "inch" : "mm"}. First-angle projection (ISO 5456-2).`,
      "Tolerancing ISO 8015 (independence principle); linear sizes ISO 14405-1. No tolerances specified: the drawing gives nominal geometry for additive manufacturing.",
      "Print from the STEP file (Formlabs PreForm, finest import quality); the STL is an approximation.",
      "Threaded holes are drawn as tap-drill bores: ISO 2306 (metric), ASME B1.1 (unified).",
      "Every blind screw hole has a vent pocket (virtual-leak vent).",
      `Engraving: "${D.label}", Open Sans ${F(P.engraving.size)}, depth ${F(P.engraving.depth)}.`,
      "Edges not specified: sharp, as modelled.",
      "Drawing to ISO 128-2/-3, 129-1, 3098, 5455, 5456-2/-3, 5457, 7200 (in Switzerland adopted as SN EN ISO).",
      ...(meta.notes || []),
    ];
    S.text([gx, gy], "General notes", 3.5, { anchor: "start" }); gy += 6;
    notes.forEach((n, i) => {
      const ls = wrap(n, gw - 7);
      ls.forEach((l, j) => { if (gy > yMax) return; S.text([gx + (j ? 5 : 0), gy], (j ? "" : `${i + 1}  `) + l, TXT, { anchor: "start" }); gy += TXT * 1.55; });
      gy += 0.6;
    });
    frame(S, meta, 5, N, "");
    sheets.push(S);
  }
  return sheets;
}

// ------------------------------------------------------------------ renderers
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export function sheetToSVG(S, { ink = "#111", paper = "#fff" } = {}) {
  const o = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PW} ${PH}" width="${PW}mm" height="${PH}mm"><rect width="${PW}" height="${PH}" fill="${paper}"/><g fill="none" stroke="${ink}" stroke-linecap="round" stroke-linejoin="round">`];
  const da = (d) => (d ? ` stroke-dasharray="${d.join(" ")}"` : "");
  const pts = (a) => a.map((p) => p[0].toFixed(2) + "," + p[1].toFixed(2)).join(" ");
  for (const it of S.items) {
    if (it.t === "line") o.push(`<line x1="${it.a[0].toFixed(2)}" y1="${it.a[1].toFixed(2)}" x2="${it.b[0].toFixed(2)}" y2="${it.b[1].toFixed(2)}" stroke-width="${it.w}"${da(it.dash)}/>`);
    else if (it.t === "poly") o.push(`<${it.closed ? "polygon" : "polyline"} points="${pts(it.pts)}" stroke-width="${it.w}"${da(it.dash)}/>`);
    else if (it.t === "fill" || it.t === "fillpoly") o.push(`<polygon points="${pts(it.pts)}" fill="${ink}" stroke="none"/>`);
    else if (it.t === "text") o.push(`<text x="${it.p[0].toFixed(2)}" y="${it.p[1].toFixed(2)}" font-family="Helvetica, Arial, sans-serif" font-size="${(it.h * 1.38).toFixed(2)}" text-anchor="${it.anchor}" fill="${ink}" stroke="none"${it.bold ? ' font-weight="bold"' : ""}${it.rot ? ` transform="rotate(${it.rot} ${it.p[0].toFixed(2)} ${it.p[1].toFixed(2)})"` : ""}>${esc(it.s)}</text>`);
  }
  o.push("</g></svg>");
  return o.join("");
}
// characters outside the PDF standard font encoding (WinAnsi) are replaced
const pdfText = (s) => s.replace(/\s*→\s*/g, " to ").replace(/≥/g, ">=").replace(/≤/g, "<=").replace(/−/g, "-").replace(/…/g, "...").replace(/[^\x20-\x7e\xa0-\xff–—‘’“”•…×·]/g, "?");
export function sheetsToPDF(jsPDF, sheets, meta) {
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4", compress: true });
  doc.setProperties({ title: `${meta.label} – drawing`, subject: "Capillary test body", creator: `Capillary Shaper ${meta.version}`, keywords: meta.label });
  doc.setLineCap(1); doc.setLineJoin(1);
  sheets.forEach((S, i) => {
    if (i) doc.addPage("a4", "landscape");
    for (const it of S.items) {
      if (it.t === "line" || it.t === "poly") {
        doc.setLineWidth(it.w);
        doc.setLineDashPattern(it.dash || [], 0);
        const pts = it.t === "line" ? [it.a, it.b] : it.pts;
        const segs = pts.slice(1).map((p, k) => [p[0] - pts[k][0], p[1] - pts[k][1]]);
        if (it.closed) segs.push([pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]]);
        doc.lines(segs, pts[0][0], pts[0][1], [1, 1], "S", false);
      } else if (it.t === "fill") {
        doc.setLineDashPattern([], 0);
        const p = it.pts; doc.triangle(p[0][0], p[0][1], p[1][0], p[1][1], p[2][0], p[2][1], "F");
      } else if (it.t === "fillpoly") {
        doc.setLineDashPattern([], 0);
        const p = it.pts, segs = p.slice(1).map((q, k) => [q[0] - p[k][0], q[1] - p[k][1]]);
        doc.lines(segs, p[0][0], p[0][1], [1, 1], "F", true);
      } else if (it.t === "text") {
        doc.setFont("helvetica", it.bold ? "bold" : "normal");
        doc.setFontSize(it.h * 1.38 * 2.835);
        const opt = { align: it.anchor === "middle" ? "center" : it.anchor === "end" ? "right" : "left" };
        if (it.rot) opt.angle = -it.rot;
        doc.text(pdfText(it.s), it.p[0], it.p[1], opt);
      }
    }
  });
  return doc;
}
