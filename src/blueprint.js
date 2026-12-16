// Capillary Shaper – multi-sheet A4 blueprint (ISO 5457 sheet, ISO 7200 title block,
// ISO 128 lines, ISO 129-1 dimensioning, first-angle projection ISO 5456-2).
// Produces paper-space primitives (mm, y down) that render to SVG and to PDF.
import { drawingToPolylines } from "./draw2d.js";
import { holeDia, inletCrests, inletDiaFor, INCH, connectorGeometry } from "./model.js";

const PW = 297, PH = 210; // A4 landscape
const LW = { thick: 0.5, thin: 0.25, frame: 0.7 };
const TXT = 2.5; // dimension text height
const SCALES = [[5, 1], [2, 1], [1, 1], [1, 2], [1, 5], [1, 10]];

// ------------------------------------------------------------------ sheet primitives
class Sheet {
  constructor(title) { this.title = title; this.items = []; }
  line(a, b, w = LW.thin, dash = null) { this.items.push({ t: "line", a, b, w, dash }); }
  poly(pts, w = LW.thick, dash = null, closed = false) { this.items.push({ t: "poly", pts, w, dash, closed }); }
  text(p, s, h = TXT, { anchor = "middle", rot = 0, bold = false } = {}) { this.items.push({ t: "text", p, s: String(s), h, anchor, rot, bold }); }
  arrow(tip, dir, len = 2.5) { // filled arrowhead, 15° half angle approx (ISO 129 closed filled)
    const [dx, dy] = dir, n = Math.hypot(dx, dy), ux = dx / n, uy = dy / n, w = len * 0.18;
    const b = [tip[0] - ux * len, tip[1] - uy * len];
    this.items.push({ t: "fill", pts: [tip, [b[0] - uy * w, b[1] + ux * w], [b[0] + uy * w, b[1] - ux * w]] });
  }
  rect(x, y, w, h, lw = LW.thin) { this.poly([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], lw, null, true); }
}

// ------------------------------------------------------------------ dimension helpers (paper space)
function dimLinear(S, p1, p2, off, label, { vertical = false, textSide = 1 } = {}) {
  // p1, p2: feature points; dimension line is offset by `off` (paper mm) perpendicular to measure axis
  const gap = 1, ext = 2;
  if (!vertical) {
    const y = p1[1] + off, sgn = Math.sign(off) || 1;
    S.line([p1[0], p1[1] + sgn * gap], [p1[0], y + sgn * ext]);
    S.line([p2[0], p2[1] + Math.sign(y - p2[1]) * gap], [p2[0], y + Math.sign(y - p2[1]) * ext]);
    const inside = Math.abs(p2[0] - p1[0]) > 9;
    if (inside) { S.line([p1[0], y], [p2[0], y]); S.arrow([p1[0], y], [p1[0] - p2[0], 0]); S.arrow([p2[0], y], [p2[0] - p1[0], 0]); }
    else {
      const l = Math.min(p1[0], p2[0]), r = Math.max(p1[0], p2[0]);
      S.line([l - 6, y], [r + 6, y]); S.arrow([l, y], [1, 0]); S.arrow([r, y], [-1, 0]);
    }
    S.text([(p1[0] + p2[0]) / 2 + (inside ? 0 : 0), y - 0.8 * textSide - (textSide < 0 ? TXT : 0)], label);
  } else {
    const x = p1[0] + off, sgn = Math.sign(off) || 1;
    S.line([p1[0] + sgn * gap, p1[1]], [x + sgn * ext, p1[1]]);
    S.line([p2[0] + Math.sign(x - p2[0]) * gap, p2[1]], [x + Math.sign(x - p2[0]) * ext, p2[1]]);
    const inside = Math.abs(p2[1] - p1[1]) > 9;
    if (inside) { S.line([x, p1[1]], [x, p2[1]]); S.arrow([x, p1[1]], [0, p1[1] - p2[1]]); S.arrow([x, p2[1]], [0, p2[1] - p1[1]]); }
    else {
      const t = Math.min(p1[1], p2[1]), b = Math.max(p1[1], p2[1]);
      S.line([x, t - 6], [x, b + 6]); S.arrow([x, t], [0, 1]); S.arrow([x, b], [0, -1]);
    }
    S.text([x - 0.8, (p1[1] + p2[1]) / 2], label, TXT, { rot: -90 });
  }
}
function leader(S, tip, elbow, label, right = true) {
  const lines = Array.isArray(label) ? label : [label];
  S.line(tip, elbow); S.arrow(tip, [tip[0] - elbow[0], tip[1] - elbow[1]]);
  const w = Math.max(...lines.map((l) => l.length)) * TXT * 0.56 + 1.5;
  const end = [elbow[0] + (right ? w : -w), elbow[1]];
  S.line(elbow, end);
  const x0 = right ? elbow[0] + 0.8 : end[0] + 0.8;
  lines.forEach((l, i) => S.text([x0, elbow[1] - 0.9 + i * (TXT * 1.45) + (i ? 1.2 : 0)], l, TXT, { anchor: "start" }));
}
function balloon(S, tip, pos, n) {
  const r = 3, d = [tip[0] - pos[0], tip[1] - pos[1]], L = Math.hypot(...d);
  S.line([pos[0] + (d[0] / L) * r, pos[1] + (d[1] / L) * r], tip);
  S.items.push({ t: "fill", pts: [[tip[0] - 0.5, tip[1] - 0.5], [tip[0] + 0.5, tip[1] - 0.5], [tip[0], tip[1] + 0.6]] });
  const c = []; for (let i = 0; i <= 32; i++) c.push([pos[0] + r * Math.cos((i * Math.PI) / 16), pos[1] + r * Math.sin((i * Math.PI) / 16)]);
  S.poly(c, LW.thin);
  S.text([pos[0], pos[1] + 1.25], String(n), 3);
}
function centreCross(S, c, r) {
  const e = r + 1.5, dash = [6, 1, 0.5, 1];
  S.line([c[0] - e, c[1]], [c[0] + e, c[1]], LW.thin * 0.8, dash);
  S.line([c[0], c[1] - e], [c[0], c[1] + e], LW.thin * 0.8, dash);
}
function centreLine(S, a, b) { S.line(a, b, LW.thin * 0.8, [8, 1.5, 0.6, 1.5]); }
function angleDim(S, c, r, a0, a1, label) { // angles in degrees, paper coordinates (y down)
  const pts = []; const n = 16;
  for (let i = 0; i <= n; i++) { const a = ((a0 + ((a1 - a0) * i) / n) * Math.PI) / 180; pts.push([c[0] + r * Math.cos(a), c[1] - r * Math.sin(a)]); }
  S.poly(pts, LW.thin);
  const tan = (a, s) => { const q = (a * Math.PI) / 180; return [-Math.sin(q) * s, -Math.cos(q) * s]; };
  S.arrow(pts[0], tan(a0, 1)); S.arrow(pts[n], tan(a1, -1));
  const am = (((a0 + a1) / 2) * Math.PI) / 180;
  S.text([c[0] + (r + 3) * Math.cos(am), c[1] - (r + 3) * Math.sin(am) + 1], label);
}

// ------------------------------------------------------------------ geometry → paper
function viewMap(cam, scale, origin) {
  // cam: {x:[..], y:[..]} model axes for paper right / up
  const dot = (p, a) => p[0] * a[0] + p[1] * a[1] + p[2] * a[2];
  return {
    scale, origin, cam,
    p3: (p) => [origin[0] + scale * dot(p, cam.x), origin[1] - scale * dot(p, cam.y)],
    p2: (q) => [origin[0] + scale * q[0], origin[1] - scale * q[1]],
  };
}
function addProjection(S, R, shape, cam, V, withHidden = false) {
  if (globalThis.__bplog) globalThis.__bplog('projection ' + cam.dir);
  const pc = new R.ProjectionCamera([0, 0, 0], cam.dir, cam.x);
  const { visible, hidden } = R.drawProjection(shape, pc);
  for (const pl of drawingToPolylines(visible)) S.poly(pl.map(V.p2), LW.thick);
  if (withHidden) for (const pl of drawingToPolylines(hidden)) S.poly(pl.map(V.p2), LW.thin * 0.8, [2, 1]);
}
function sectionFaces(R, half, axis, value) {
  const faces = [];
  for (const f of half.faces) {
    const polys = [];
    if (f.geomType !== "PLANE") continue;
    const nrm = f.normalAt(); const nv = [nrm.x, nrm.y, nrm.z];
    if (Math.abs(Math.abs(nv[axis]) - 1) > 1e-6) continue;
    const cm = f.center; const cv = [cm.x, cm.y, cm.z];
    if (Math.abs(cv[axis] - value) > 1e-3) continue;
    const wires = f.wires;
    for (const w of wires) {
      // sample each edge, then chain the pieces end-to-start (edges may run in either direction)
      const pieces = w.edges.map((e) => {
        const n = e.geomType === "LINE" ? 1 : 32, pts = [];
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
function hatch(S, polys2d, spacing = 2.2, angle = 45) {
  if (!polys2d.length) return;
  const a = (angle * Math.PI) / 180, d = [Math.cos(a), -Math.sin(a)], n = [-d[1], d[0]];
  const proj = (p, v) => p[0] * v[0] + p[1] * v[1];
  let lo = Infinity, hi = -Infinity;
  for (const pl of polys2d) for (const p of pl) { const t = proj(p, n); lo = Math.min(lo, t); hi = Math.max(hi, t); }
  for (let t = Math.ceil(lo / spacing) * spacing; t <= hi; t += spacing) {
    const xs = [];
    for (const pl of polys2d) for (let i = 0; i < pl.length; i++) {
      const p = pl[i], q = pl[(i + 1) % pl.length];
      const tp = proj(p, n) - t, tq = proj(q, n) - t;
      if ((tp < 0) !== (tq < 0)) { const k = tp / (tp - tq); xs.push(proj([p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k], d)); }
    }
    xs.sort((u, v) => u - v);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const P = (s) => [n[0] * t + d[0] * s, n[1] * t + d[1] * s];
      S.line(P(xs[i]), P(xs[i + 1]), LW.thin * 0.7);
    }
  }
}
function cutMarker(S, a, b, letter, viewDir) {
  // ISO 128: thin chain line, thick at ends and changes, arrows show the viewing direction
  S.line(a, b, LW.thin * 0.8, [8, 1.5, 0.6, 1.5]);
  const u = [b[0] - a[0], b[1] - a[1]], L = Math.hypot(...u); u[0] /= L; u[1] /= L;
  for (const [p, s] of [[a, 1], [b, -1]]) {
    const q = [p[0] + u[0] * 5 * s, p[1] + u[1] * 5 * s];
    S.line(p, q, LW.thick * 1.4);
    const tail = [p[0] - viewDir[0] * 6, p[1] - viewDir[1] * 6];
    S.line(tail, p, LW.thin); S.arrow([p[0] + viewDir[0] * 0.01, p[1] + viewDir[1] * 0.01], viewDir);
    S.text([tail[0] - viewDir[0] * 2.5, tail[1] - viewDir[1] * 2.5 + 1.2], letter, 3.5, { bold: true });
  }
}

// ------------------------------------------------------------------ frame + title block
function frame(S, meta, sheetNo, nSheets, scaleTxt) {
  S.rect(20, 10, PW - 30, PH - 20, LW.frame);
  for (const [x, y, x2, y2] of [[PW / 2, 0, PW / 2, 10], [PW / 2, PH - 10, PW / 2, PH], [10, PH / 2, 20, PH / 2], [PW - 10, PH / 2, PW, PH / 2]]) S.line([x, y], [x2, y2], LW.frame);
  // title block, 180 mm wide, bottom right (ISO 7200 layout simplified)
  const x0 = PW - 10 - 180, y0 = PH - 10 - 28, w = 180;
  S.rect(x0, y0, w, 28, LW.frame);
  S.line([x0, y0 + 9], [x0 + w, y0 + 9]); S.line([x0, y0 + 18], [x0 + w, y0 + 18]);
  for (const x of [60, 100, 130, 155]) S.line([x0 + x, y0], [x0 + x, y0 + 28]);
  const cell = (cx, cy, k, v, big = false) => {
    S.text([x0 + cx + 1.5, y0 + cy + 2.4], k, 1.8, { anchor: "start" });
    S.text([x0 + cx + 1.5, y0 + cy + 7.4], v, big ? 3.5 : 2.6, { anchor: "start", bold: big });
  };
  cell(0, 0, "Title", "Capillary test body");
  cell(0, 9, "Part label (identification)", meta.label, true);
  cell(0, 18, "Created with", `Capillary Shaper ${meta.version}`);
  cell(60, 0, "Date of issue", meta.date);
  cell(60, 9, "Document type", "Detail drawing");
  cell(60, 18, "Sheet content", S.title);
  cell(100, 0, "Scale", scaleTxt || "—");
  cell(100, 9, "Units", meta.units === "in" ? "inch" : "mm");
  cell(100, 18, "Size", "A4");
  cell(130, 0, "Projection", "");
  projSymbol(S, [x0 + 135, y0 + 5.5]);
  cell(130, 9, "Sheet", `${sheetNo} / ${nSheets}`);
  cell(130, 18, "Language", "EN");
  cell(155, 0, "Volume", meta.volumeTxt);
  cell(155, 9, "Revision", "A");
  cell(155, 18, "Source", "STEP AP242");
}
function projSymbol(S, [x, y]) { // first angle (ISO 5456-2): truncated cone left, circles right
  S.poly([[x, y - 1.2], [x + 6, y - 2.4], [x + 6, y + 2.4], [x, y + 1.2]], LW.thin, null, true);
  S.line([x - 1, y], [x + 7, y], LW.thin * 0.6, [2, 0.5, 0.4, 0.5]);
  const circ = (r) => { const p = []; for (let i = 0; i <= 24; i++) p.push([x + 13 + r * Math.cos((i * Math.PI) / 12), y + r * Math.sin((i * Math.PI) / 12)]); S.poly(p, LW.thin); };
  circ(2.4); circ(1.2);
}

// ------------------------------------------------------------------ helpers
const chooseScale = (needW, needH, availW, availH) => {
  for (const [a, b] of SCALES) { const s = a / b; if (needW * s <= availW && needH * s <= availH) return { s, txt: `${a}:${b}` }; }
  const [a, b] = SCALES[SCALES.length - 1]; return { s: a / b, txt: `${a}:${b}` };
};
export function fmtLen(v, units) {
  if (units === "in") { let s = (v / INCH).toFixed(4); s = s.replace(/0+$/, "").replace(/\.$/, ""); return s; }
  let s = v.toFixed(3); s = s.replace(/0+$/, "").replace(/\.$/, ""); return s === "-0" ? "0" : s;
}

// ------------------------------------------------------------------ main
export function makeBlueprint(R, B, built, P, meta, buildOpts = {}) {
  const { shape, D, f } = built;
  const log = meta.log || (() => {});
  const clipped = (min, max) => { log("section"); return B.build(P, { ...buildOpts, clip: [min, max] }).shape; };
  const U = P.units, F = (v) => fmtLen(v, U);
  const L = P.body.length, H = P.body.height, T = D.T, C = P.connector, c = P.capillary;
  const conH = meta.connectorHeight ?? C.height, conD = meta.connectorDia ?? C.dia;
  const totH = H + conH, sheets = [], N = 4;
  const CAM = {
    front: { dir: [0, 1, 0], x: [-1, 0, 0], y: [0, 0, 1] },
    top: { dir: [0, 0, 1], x: [-1, 0, 0], y: [0, -1, 0] },
    side: { dir: [1, 0, 0], x: [0, 1, 0], y: [0, 0, 1] },
  };
  const Wmax = Math.max(T, conD), EPS = 0.003, big = 4 * Math.max(L, totH, T, 50);
  const AW = PW - 30, AH = PH - 20 - 28 - 10; // usable area above the title block

  // ================= Sheet 1: views =================
  {
    const S = new Sheet("Views");
    const sc = chooseScale(L + Wmax + 30, totH + Wmax + 25, AW - 75, AH - 40);
    const s = sc.s;
    const fx = 20 + 30 + (s * L) / 2, fy = 10 + 22 + s * (H / 2 + conH);
    const VF = viewMap(CAM.front, s, [fx, fy]);
    const VT = viewMap(CAM.top, s, [fx, fy + s * (H / 2) + 24 + s * (Wmax / 2)]);
    const VS = viewMap(CAM.side, s, [fx + s * (L / 2) + 26 + s * (Wmax / 2), fy]);
    addProjection(S, R, shape, CAM.front, VF);
    addProjection(S, R, shape, CAM.top, VT);
    addProjection(S, R, shape, CAM.side, VS);
    centreLine(S, VF.p3([0, 0, -H / 2 - 3]), VF.p3([0, 0, H / 2 + conH + 3]));
    centreLine(S, VT.p3([L / 2 + 3, 0, 0]), VT.p3([-L / 2 - 3, 0, 0]));
    centreLine(S, VT.p3([0, -Wmax / 2 - 3, 0]), VT.p3([0, Wmax / 2 + 3, 0]));
    centreLine(S, VS.p3([0, 0, -H / 2 - 3]), VS.p3([0, 0, H / 2 + conH + 3]));
    // front view
    dimLinear(S, VF.p3([L / 2, 0, H / 2]), VF.p3([-L / 2, 0, H / 2]), -(s * conH) - 8, F(L));
    dimLinear(S, VF.p3([L / 2, 0, -H / 2]), VF.p3([L / 2, 0, H / 2]), -8, F(H), { vertical: true });
    dimLinear(S, VF.p3([conD / 2, 0, H / 2]), VF.p3([conD / 2, 0, H / 2 + conH]), -7, F(conH), { vertical: true });
    const notes = [];
    const wrap = (t, n = 62) => { const out = []; let cur = ""; for (const w of t.split(" ")) { if ((cur + " " + w).trim().length > n) { out.push(cur.trim()); cur = w; } else cur += " " + w; } if (cur.trim()) out.push(cur.trim()); return out; };
    const note = (tip, pos, lines) => { notes.push(lines.flatMap((l) => wrap(l))); balloon(S, tip, pos, notes.length); };
    const bodyTop = VF.p3([0, 0, H / 2])[1], bodyBot = VF.p3([0, 0, -H / 2])[1];
    if (P.sensor.enabled) {
      const s2 = P.sensor, zs = D.zs, hw = s2.floorW / 2, hh = s2.floorH / 2;
      const tS = Math.tan((s2.draftSide * Math.PI) / 180) * s2.depth, tB = Math.tan((s2.draftTB * Math.PI) / 180) * s2.depth;
      const corner = VF.p3([hw + tS * 0.5, 0, zs + hh + tB * 0.5]);
      note(corner, [VF.p3([L / 4 + conD / 4, 0, 0])[0], bodyTop - 6], [`Sensor cutout: floor ${F(s2.floorW)} × ${F(s2.floorH)}, depth ${F(s2.depth)},`, `opening ${F(s2.floorW + 2 * tS)} × ${F(s2.floorH + 2 * tB)}, draft ${F(s2.draftSide)}° sides / ${F(s2.draftTB)}° top-bottom`]);
      if (!P.sensor.centered) dimLinear(S, VF.p3([-L / 2, 0, 0]), VF.p3([-L / 2, 0, zs]), 8, F(zs), { vertical: true });
      const Hs = P.sensor.holes;
      if (f.sensorHoles.length) note(VF.p3([-(Hs.axisX + T / 2), 0, D.zs + Hs.spacing / 2]), [VF.p3([-L / 4 - conD / 4, 0, 0])[0], bodyTop - 6], [`${f.sensorHoles.length}× ${Hs.thread} at ${F(Hs.angle)}°, depth ${F(Hs.depth)} along axis (see C–C)`]);
    }
    if (P.engraving.enabled) note(VF.p3([-P.engraving.size * 1.2, 0, -H / 2 + P.engraving.baseline + 0.8]), [VF.p3([-L / 2 + 8, 0, 0])[0], bodyBot + 6], [`Engraving "${D.label}", Open Sans ${F(P.engraving.size)}, depth ${F(P.engraving.depth)}`]);
    // top view
    dimLinear(S, VT.p3([-L / 2, -T / 2, 0]), VT.p3([-L / 2, T / 2, 0]), 8, F(T), { vertical: true });
    const ce = VT.p3([conD / 2 * 0.7071, conD / 2 * 0.7071, 0]);
    leader(S, ce, [ce[0] - 10, VT.p3([0, Wmax / 2, 0])[1] + 6], [`Ø${F(conD)}`], false);
    if (C.source === "default") {
      const ch = C.holes, q = ch.pitch / 2, hd = holeDia(ch);
      for (const [x, y] of [[-q, -q], [-q, q], [q, -q], [q, q]]) centreCross(S, VT.p3([x, y, 0]), (s * hd) / 2);
      dimLinear(S, VT.p3([q, -q, 0]), VT.p3([-q, -q, 0]), -(s * (Wmax / 2 - q)) - 6, F(ch.pitch));
      const nOn = ch.on.filter(Boolean).length;
      if (nOn) note(VT.p3([-q - hd / 2 * 0.7, -q - hd / 2 * 0.7, 0]), [VT.p3([-conD / 2, 0, 0])[0] + 10, VT.p3([0, -Wmax / 2, 0])[1] - 8], [`Connector: ${nOn}× ${ch.thread} depth ${F(ch.depth)}, chamfer ${F(ch.chamfer)}×45°, vent pocket ${F(ch.vent)}`]);
      note(VT.p3([-(P.inlets.mainDia + C.portWiden) / 2 * 0.7, (P.inlets.mainDia + C.portWiden) / 2 * 0.7, 0]), [VT.p3([-conD / 2, 0, 0])[0] + 10, VT.p3([0, Wmax / 2, 0])[1] + 7], [`Port: cone Ø${F(P.inlets.mainDia + C.portWiden)} → Ø${F(P.inlets.mainDia)} over ${F(C.height)}, chamfer ${F(C.portChamfer)}`]);
    } else {
      const rec = meta.conRec, up = C.upload;
      if (rec?.mode === "param" && up) {
        const G = connectorGeometry(rec, up), on = G.holes.filter((h) => h.on);
        for (const h of on) centreCross(S, VT.p3([h.x, h.y, 0]), s * h.r);
        if (on.length) note(VT.p3([on[0].x - on[0].r * 0.7, on[0].y - on[0].r * 0.7, 0]), [VT.p3([-conD / 2, 0, 0])[0] + 10, VT.p3([0, -Wmax / 2, 0])[1] - 8], [`Connector: ${on.length}× ${up.holes.thread === "custom" ? "Ø" + F(2 * on[0].r) : up.holes.thread} depth ${F(up.holes.depth)}, positions as uploaded, vent pocket at each hole`]);
        note(VT.p3([0, conD / 2 * 0.7, 0]), [VT.p3([-conD / 2, 0, 0])[0] + 10, VT.p3([0, Wmax / 2, 0])[1] + 7], [`Connector rebuilt from uploaded STEP profile (${up.outer.map((v) => "Ø" + F(v.dia)).join(", ")})`]);
      } else note(VT.p3([0, conD / 2 * 0.7, 0]), [VT.p3([-conD / 2, 0, 0])[0] + 10, VT.p3([0, Wmax / 2, 0])[1] + 7], ["Connector taken from uploaded STEP model"]);
    }
    // side view
    const E = P.endHoles, dE = holeDia(E);
    for (const sz of [1, -1]) for (const sy of [-1, 1]) centreCross(S, VS.p3([0, sy * E.dy, D.zOut + sz * E.dz]), (s * dE) / 2);
    centreCross(S, VS.p3([0, 0, D.zOut]), (s * c.d) / 2);
    dimLinear(S, VS.p3([0, -E.dy, D.zOut - E.dz]), VS.p3([0, E.dy, D.zOut - E.dz]), s * (H / 2 + D.zOut - E.dz) + 7, F(2 * E.dy));
    dimLinear(S, VS.p3([0, E.dy, D.zOut - E.dz]), VS.p3([0, E.dy, D.zOut + E.dz]), s * (Wmax / 2 - E.dy) + 7, F(2 * E.dz), { vertical: true });
    dimLinear(S, VS.p3([0, E.dy, -H / 2]), VS.p3([0, E.dy, D.zOut]), s * (Wmax / 2 - E.dy) + 17, F(D.zOut + H / 2), { vertical: true });
    const nE = E.on.filter(Boolean).length;
    note(VS.p3([E.dy + dE * 0.36, 0, D.zOut + E.dz + dE * 0.36]), [VS.p3([Wmax / 2, 0, 0])[0] + 30, VS.p3([0, 0, H / 2])[1] - 4], [`End faces (both): ${nE}× ${E.thread} depth ${F(E.depth)}, vent pocket ${F(E.vent)} to top/bottom face`]);
    note(VS.p3([-c.d * 0.36, 0, D.zOut - c.d * 0.36]), [VS.p3([Wmax / 2, 0, 0])[0] + 30, VS.p3([0, 0, -H / 2])[1] + 4], [`Capillary outlet Ø${F(c.d)} (both end faces)`]);
    // notes list
    let ny = Math.max(VT.p3([0, -Wmax / 2, 0])[1], VT.p3([0, Wmax / 2, 0])[1]) + 7; // below the top view, whatever the connector width
    S.text([24, ny], "Notes", 3.5, { anchor: "start", bold: true });
    notes.forEach((ls, i) => { ls.forEach((l, j) => { ny += 4; S.text([24 + (j ? 6 : 0), ny], (j ? "" : `${i + 1}  `) + l, 2.4, { anchor: "start" }); }); });
    S.text([24, PH - 10 - 4], "First-angle projection (ISO 5456-2). Front view = sensor side.", 2.2, { anchor: "start" });
    frame(S, meta, 1, N, sc.txt);
    sheets.push(S);
  }

  // ================= Sheet 2: section A–A =================
  {
    const S = new Sheet("Section A–A");
    const sc = chooseScale(L + 60, totH + 55, AW, AH);
    const s = sc.s;
    const ax = 20 + AW / 2, ay = 10 + 30 + s * (H / 2 + conH);
    const VA = viewMap(CAM.front, s, [ax, ay]);
    const halfA = clipped([-big, -big, -big], [big, EPS, big]);
    addProjection(S, R, halfA, CAM.front, VA);
    for (const face of sectionFaces(R, halfA, 1, EPS)) hatch(S, face.map((pl) => pl.map(VA.p3)));
    S.text([20 + 12, 10 + 12], `A–A (${sc.txt})`, 5, { bold: true, anchor: "start" });
    // wave centre line
    const wl = D.wavePts(-L / 2, L / 2).map(([x, z]) => VA.p3([x, 0, z]));
    S.poly(wl, LW.thin * 0.7, [8, 1.5, 0.6, 1.5]);
    dimLinear(S, VA.p3([L / 2, 0, -H / 2]), VA.p3([L / 2, 0, D.zm]), -8, `mean line ${F(D.zm + H / 2)}`, { vertical: true });
    dimLinear(S, VA.p3([-L / 2, 0, -H / 2]), VA.p3([-L / 2, 0, D.zOut]), 8, `outlet ${F(D.zOut + H / 2)}`, { vertical: true });
    const I = P.inlets, crests = inletCrests(P);
    if (crests.length) {
      const zU = H / 2 - I.upperDepth, zCap = D.zm + c.a;
      if (!I.path) dimLinear(S, VA.p3([0, 0, H / 2]), VA.p3([0, 0, zU]), 9, F(I.upperDepth), { vertical: true });
      let row = 0; const done = new Set();
      for (const k of [...crests].sort((a, b) => Math.abs(b) - Math.abs(a))) {
        const xc = k * c.p;
        if (k === 0 || (I.mode === "pairs" && k < 0)) continue;
        dimLinear(S, VA.p3([0, 0, H / 2]), VA.p3([xc, 0, H / 2]), -(s * conH) - 8 - 7 * row++, F(Math.abs(xc)));
        if (!I.path && !done.has("low")) { dimLinear(S, VA.p3([xc, 0, zCap]), VA.p3([xc, 0, zCap + I.lowerHeight]), (k > 0 ? -1 : 1) * 7, F(I.lowerHeight), { vertical: true }); done.add("low"); }
      }
      const ks = [...new Set(crests.map((k) => (I.mode === "pairs" ? Math.abs(k) : k)))];
      ks.forEach((k, i) => {
        const xc = k * c.p, zd = zCap + I.lowerHeight * 0.45, tip = VA.p3([xc + inletDiaFor(P, k) / 2, 0, zd]);
        leader(S, tip, [tip[0] + (k > 0 ? 12 : -12), VA.p3([0, 0, -H / 2])[1] + 8 + 9 * i],
          [`inlet crest ${I.mode === "pairs" && k ? "±" + k : k}: Ø${F(inletDiaFor(P, k))}`, `bends R${F(I.bendR)}${I.path ? ", uploaded routing" : ""}`], k < 0);
      });
      const tm = VA.p3([I.mainDia / 2, 0, H / 2 - 0.4]);
      leader(S, tm, [tm[0] - 16, VA.p3([0, 0, H / 2 + conH])[1] - 4], [`main inlet Ø${F(I.mainDia)}`], false);
    }
    // markers for B–B and C–C, detail Z
    cutMarker(S, VA.p3([0, 0, H / 2 + conH + 6]), VA.p3([0, 0, -H / 2 - 6]), "B", [-1, 0]);
    if (P.sensor.enabled && f.sensorHoles.length) {
      const zC = D.zs + P.sensor.holes.spacing / 2;
      cutMarker(S, VA.p3([L / 2 + 6, 0, zC]), VA.p3([-L / 2 - 6, 0, zC]), "C", [0, 1]);
    }
    const zc0 = VA.p3([c.p * 0.6, 0, D.zm]), rr = s * Math.max(c.p * 0.9, 4);
    const circ = []; for (let i = 0; i <= 48; i++) circ.push([zc0[0] + rr * Math.cos((i * Math.PI) / 24), zc0[1] + rr * 0.55 * Math.sin((i * Math.PI) / 24)]);
    S.poly(circ, LW.thin);
    S.text([zc0[0] - rr - 3, zc0[1] - rr * 0.55], "Z", 3.5, { bold: true });
    // detail Z: capillary wave, 5:1 (or 10:1 for small periods)
    {
      const sz = c.p < 6 ? 10 : 5, wx = 1.15 * c.p, zlo = D.zm - c.a - c.d / 2 - 2.5, zhi = D.zm + c.a + c.d / 2 + 2.5;
      const ox = 20 + 22 + (sz * wx), oy = Math.max(ay + s * (H / 2) + 34, 112) + sz * (zhi - D.zm);
      const VZ = viewMap(CAM.front, sz, [ox, oy]);
      const det = clipped([-wx, -big, zlo], [wx, EPS, zhi]);
      addProjection(S, R, det, CAM.front, VZ);
      for (const face of sectionFaces(R, det, 1, EPS)) hatch(S, face.map((pl) => pl.map(VZ.p3)), 2.2);
      const wl = D.wavePts(-wx, wx).map(([x, z]) => VZ.p3([x, 0, z]));
      S.poly(wl, LW.thin * 0.7, [8, 1.5, 0.6, 1.5]);
      S.text([ox - sz * wx, oy - sz * (zhi - D.zm) - 14], `Detail Z (${sz}:1)`, 5, { bold: true, anchor: "start" });
      if (c.a > 0) {
        dimLinear(S, VZ.p3([c.p / 2, 0, D.zm + c.a]), VZ.p3([-c.p / 2, 0, D.zm + c.a]), 0, "p " + F(c.p));
        S.items.pop(); // replace text position: put period dim above the part
        const yTop = VZ.p3([0, 0, zhi])[1] - 7;
        dimLinear(S, VZ.p3([c.p / 2, 0, zhi]), VZ.p3([-c.p / 2, 0, zhi]), yTop - VZ.p3([0, 0, zhi])[1], "p " + F(c.p));
        dimLinear(S, VZ.p3([-c.p / 2, 0, D.zm - c.a]), VZ.p3([-c.p / 2, 0, D.zm + c.a]), sz * (wx - c.p / 2) + 8, "2a " + F(2 * c.a), { vertical: true });
        const ang = Math.PI / 2 + Math.atan2(D.zm - (D.zm + c.a - D.R), c.p / 4) / 2 + Math.PI / 4;
        const rp = [D.R * Math.cos(Math.PI / 2 - 0.25), 0, D.zm + c.a - D.R + D.R * Math.sin(Math.PI / 2 - 0.25)];
        const tipR = VZ.p3([-rp[0], 0, rp[2]]);
        leader(S, tipR, [ox + sz * wx + 6, VZ.p3([0, 0, zlo])[1] + 4], [`centre-line arcs R${F(D.R)}`, "(tangent arcs)"]);
      }
      const dt = VZ.p3([0, 0, D.zm + c.a + c.d / 2]), db = VZ.p3([0, 0, D.zm + c.a - c.d / 2]);
      dimLinear(S, VZ.p3([0, 0, D.zm + c.a - c.d / 2]), VZ.p3([0, 0, D.zm + c.a + c.d / 2]), -(sz * wx) - 8 + sz * wx * 0, "Ø" + F(c.d), { vertical: true });
      void dt; void db;
    }
    frame(S, meta, 2, N, sc.txt);
    sheets.push(S);
  }

  // ================= Sheet 3: section B–B, detail Z, section C–C =================
  {
    const S = new Sheet("Sections B–B, C–C");
    const sc = chooseScale(Wmax + 40, totH + 22, 125, AH);
    const s = sc.s;
    const bx = 20 + 25 + (s * Wmax) / 2, by = 10 + 26 + s * (H / 2 + conH);
    const VB = viewMap(CAM.side, s, [bx, by]);
    const halfB = clipped([-big, -big, -big], [EPS, big, big]);
    addProjection(S, R, halfB, CAM.side, VB);
    for (const face of sectionFaces(R, halfB, 0, EPS)) hatch(S, face.map((pl) => pl.map(VB.p3)));
    S.text([20 + 8, 10 + 12], `B–B (${sc.txt})`, 5, { bold: true, anchor: "start" });
    dimLinear(S, VB.p3([-T / 2, 0, -H / 2]), VB.p3([T / 2, 0, -H / 2]), 8, F(T));
    const zz = D.waveZ(0);
    centreCross(S, VB.p3([0, 0, zz]), (s * c.d) / 2);
    if (P.sensor.enabled) {
      const zb = D.zs - P.sensor.floorH / 2 - 1;
      dimLinear(S, VB.p3([0, D.yFloor, -H / 2]), VB.p3([0, T / 2, -H / 2]), 18, "depth " + F(P.sensor.depth));
      // detail Y circle on B–B
      const yc = VB.p3([0, (D.yFloor - c.d / 2) / 2, zz]), ry = s * (c.d / 2 + P.sensor.w + 1.2);
      const cy2 = []; for (let i = 0; i <= 40; i++) cy2.push([yc[0] + ry * Math.cos((i * Math.PI) / 20), yc[1] + ry * Math.sin((i * Math.PI) / 20)]);
      S.poly(cy2, LW.thin); S.text([yc[0] - ry - 2, yc[1] - ry], "Y", 3.5, { bold: true });
      const tz = D.zs + P.sensor.floorH / 2 + Math.tan((P.sensor.draftTB * Math.PI) / 180) * P.sensor.depth;
      const tip = VB.p3([T / 2 - 0.3, 0, tz - 0.1]);
      leader(S, tip, [tip[0] + 10, tip[1] - 14], [`draft ${F(P.sensor.draftTB)}°`]);
    }
    // C–C: horizontal plane through the upper sensor holes, looking from +Z
    if (P.sensor.enabled && f.sensorHoles.length) {
      const zC = D.zs + P.sensor.holes.spacing / 2 + 0.002;
      const Hs = P.sensor.holes, ang = Hs.angle;
      const xr = Math.min(L / 2, Hs.axisX + T / 2 / Math.tan((ang * Math.PI) / 180) + holeDia(Hs) + 4);
      const s3 = chooseScale(2 * xr + 16, T + 12, 140, 70).s;
      const cxp = 20 + 140 + s3 * xr + 4, cyp = 10 + 40 + (s3 * T) / 2;
      const VC = viewMap(CAM.top, s3, [cxp, cyp]);
      const halfC = clipped([-xr, -T / 2 - 1, zC - 3], [xr, T / 2 + 1, zC]);
      addProjection(S, R, halfC, CAM.top, VC);
      for (const face of sectionFaces(R, halfC, 2, zC)) hatch(S, face.map((pl) => pl.map(VC.p3)));
      S.text([cxp - s3 * xr, cyp - (s3 * T) / 2 - 10], `C–C (${s3 >= 1 ? s3 + ":1" : "1:" + 1 / s3})`, 5, { bold: true, anchor: "start" });
      const fx0 = Hs.axisX + T / 2 / Math.tan((ang * Math.PI) / 180);
      angleDim(S, VC.p3([-Hs.axisX, 0, zC]), 5 + s3 * 3, 0, ang, F(ang) + "°");
      dimLinear(S, VC.p3([0, 0, zC]), VC.p3([-Hs.axisX, 0, zC]), -(s3 * T) / 2 - 5, F(Hs.axisX));
      const tip = VC.p3([-fx0 - holeDia(Hs) / 2, T / 2, zC]);
      leader(S, tip, [tip[0] - 4, cyp + (s3 * T) / 2 + 8], [`${Hs.on.filter(Boolean).length}× ${Hs.thread} depth ${F(Hs.depth)} along axis`, `vertical spacing ${F(Hs.spacing)}`], false);
    }
    // detail Y (10:1): capillary, wall w, cutout floor
    if (P.sensor.enabled) {
      const sy = 10, zz = D.waveZ(0), y0 = -c.d / 2 - 1.2, y1 = D.yFloor + 1.6, z0 = zz - c.d / 2 - 1.6, z1 = zz + c.d / 2 + 1.6;
      const oxY = 20 + 112 - sy * y0, oyY = PH - 10 - 28 - 14 - sy * (z1 - zz) - 4;
      const VY = viewMap(CAM.side, sy, [oxY, oyY]);
      const det = clipped([-big, y0, z0], [EPS, y1, z1]);
      addProjection(S, R, det, CAM.side, VY);
      for (const face of sectionFaces(R, det, 0, EPS)) hatch(S, face.map((pl) => pl.map(VY.p3)), 2.2);
      S.text([VY.p3([0, y0, 0])[0], VY.p3([0, 0, z1])[1] - 15], "Detail Y (10:1)", 5, { bold: true, anchor: "start" });
      dimLinear(S, VY.p3([0, -c.d / 2, z1]), VY.p3([0, c.d / 2, z1]), -6 + 0, "Ø" + F(c.d));
      dimLinear(S, VY.p3([0, c.d / 2, z0]), VY.p3([0, D.yFloor, z0]), 7, "w " + F(P.sensor.w));
      centreCross(S, VY.p3([0, 0, zz]), (sy * c.d) / 2);
    }
    frame(S, meta, 3, N, sc.txt);
    sheets.push(S);
  }

  // ================= Sheet 4: data =================
  {
    const S = new Sheet("Data");
    const pc = new R.ProjectionCamera([0, 0, 0], [-0.62, 0.62, 0.48]);
    const pls = drawingToPolylines(R.drawProjection(shape, pc).visible);
    let bx0 = Infinity, bx1 = -Infinity, by0 = Infinity, by1 = -Infinity;
    for (const pl of pls) for (const [x, y] of pl) { bx0 = Math.min(bx0, x); bx1 = Math.max(bx1, x); by0 = Math.min(by0, y); by1 = Math.max(by1, y); }
    const si = Math.min(95 / (bx1 - bx0), 62 / (by1 - by0));
    const ox = PW - 10 - 100 - si * bx0 + (95 - si * (bx1 - bx0)) / 2, oy = 14 + si * by1;
    for (const pl of pls) S.poly(pl.map(([x, y]) => [ox + si * x, oy - si * y]), LW.thin * 1.3);
    S.text([PW - 10 - 52, 14 + 66], "Isometric view (not to scale)", 2.2);
    const rows = meta.paramRows, colW = [26, 48, 32];
    let x = 24, y = 18, col = 0;
    const head = () => { ["Group", "Parameter", "Value"].forEach((c2, i) => S.text([x + colW.slice(0, i).reduce((a, b) => a + b, 0) + 1, y], c2, 2.2, { anchor: "start", bold: true })); y += 1.5; S.line([x, y], [x + 106, y]); };
    S.text([x, y - 4], "Parameters", 3.5, { anchor: "start", bold: true });
    head();
    for (const r of rows) {
      y += 3.6;
      if (y > PH - 10 - 4 && col === 0) { col = 1; x = 24 + 110; y = 14 + 74; head(); y += 3.6; }
      r.forEach((c2, i) => S.text([x + colW.slice(0, i).reduce((a, b) => a + b, 0) + 1, y], c2, 2.1, { anchor: "start" }));
    }
    let ny = col ? y + 8 : 14 + 76;
    const nx = col ? 24 + 110 : PW - 10 - 100;
    S.text([nx, ny], "Notes and checks", 3.5, { anchor: "start", bold: true });
    for (const n of meta.notes) { ny += 3.7; S.text([nx, ny], n, 2.1, { anchor: "start" }); }
    frame(S, meta, 4, N, "—");
    sheets.push(S);
  }
  return sheets;
}

// ------------------------------------------------------------------ renderers
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export function sheetToSVG(S, { ink = "#111", paper = "#fff" } = {}) {
  const o = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PW} ${PH}" width="${PW}mm" height="${PH}mm"><rect width="${PW}" height="${PH}" fill="${paper}"/><g fill="none" stroke="${ink}" stroke-linecap="round" stroke-linejoin="round">`];
  const da = (d) => (d ? ` stroke-dasharray="${d.join(" ")}"` : "");
  for (const it of S.items) {
    if (it.t === "line") o.push(`<line x1="${it.a[0].toFixed(2)}" y1="${it.a[1].toFixed(2)}" x2="${it.b[0].toFixed(2)}" y2="${it.b[1].toFixed(2)}" stroke-width="${it.w}"${da(it.dash)}/>`);
    else if (it.t === "poly") o.push(`<${it.closed ? "polygon" : "polyline"} points="${it.pts.map((p) => p[0].toFixed(2) + "," + p[1].toFixed(2)).join(" ")}" stroke-width="${it.w}"${da(it.dash)}/>`);
    else if (it.t === "fill") o.push(`<polygon points="${it.pts.map((p) => p[0].toFixed(2) + "," + p[1].toFixed(2)).join(" ")}" fill="${ink}" stroke="none"/>`);
    else if (it.t === "text") o.push(`<text x="${it.p[0].toFixed(2)}" y="${it.p[1].toFixed(2)}" font-family="Helvetica, Arial, sans-serif" font-size="${(it.h * 1.38).toFixed(2)}" text-anchor="${it.anchor}" fill="${ink}" stroke="none"${it.bold ? ' font-weight="bold"' : ""}${it.rot ? ` transform="rotate(${it.rot} ${it.p[0].toFixed(2)} ${it.p[1].toFixed(2)})"` : ""}>${esc(it.s)}</text>`);
  }
  o.push("</g></svg>");
  return o.join("");
}
export function sheetsToPDF(jsPDF, sheets, meta) {
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4", compress: true });
  doc.setProperties({ title: `${meta.label} – blueprint`, subject: "Capillary test body", creator: `Capillary Shaper ${meta.version}`, keywords: meta.label });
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
      } else if (it.t === "text") {
        doc.setFont("helvetica", it.bold ? "bold" : "normal");
        doc.setFontSize(it.h * 1.38 * 2.835);
        const opt = { align: it.anchor === "middle" ? "center" : it.anchor === "end" ? "right" : "left" };
        if (it.rot) opt.angle = -it.rot;
        doc.text(it.s, it.p[0], it.p[1], opt);
      }
    }
  });
  return doc;
}
