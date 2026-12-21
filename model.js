import { capillaryModel, capillaryChecks, isPlain, varyPath } from "./capillary.js";
// Capillary Shaper – parametric geometry core (replicad / OpenCASCADE)
// Internal unit: mm. Coordinates: body centre at origin, X = capillary axis,
// Y = thickness (sensor side = +Y), Z = height (connector on +Z).

export const INCH = 25.4;

// Metric coarse threads (ISO 261), tap drill per ISO 2306.
// Unified threads (ASME B1.1), tap drill for ~75 % thread (number/letter/fraction drills).
export const THREADS = {
  "M1.6": 1.25, "M2": 1.6, "M2.5": 2.05, "M3": 2.5, "M3.5": 2.9, "M4": 3.3,
  "M5": 4.2, "M6": 5.0, "M8": 6.8, "M10": 8.5,
  "#0-80 UNF": 1.191, "#1-64 UNC": 1.511, "#2-56 UNC": 1.778, "#3-48 UNC": 1.994,
  "#4-40 UNC": 2.261, "#4-48 UNF": 2.375, "#5-40 UNC": 2.578, "#6-32 UNC": 2.705,
  "#6-40 UNF": 2.870, "#8-32 UNC": 3.454, "#10-24 UNC": 3.797, "#10-32 UNF": 4.039,
  "1/4-20 UNC": 5.105, "1/4-28 UNF": 5.410,
};
// A failure inside the CAD kernel, with the parameters that shape the failing step.
export class BuildError extends Error {
  constructor(what, paths) {
    super(`The model could not be built: the CAD kernel failed while ${what}.`);
    this.name = "BuildError"; this.what = what; this.paths = paths;
  }
}

export const holeDia = (h) => (h.thread === "custom" ? h.dia : THREADS[h.thread]);

// ---------------------------------------------------------------- defaults = Base Model
export function defaults() {
  return {
    units: "mm",
    body: { length: 100, height: 30, wholePeriods: false, periods: 10 },
    capillary: { d: 2, p: 10, a: 0.5, centered: false, offset: -1.0, profile: "arcs", n: 2, formula: "0.5*cos(2*pi*(s - L/2)/10)" },
    // changes along the length (s from the left end, seen from the sensor side)
    vary: {
      mode: "const",
      transition: { start: 60, length: 20, d: 3, p: 10, a: 0.5 },
      segments: [{ from: 0, to: 40, d: 2, p: 10, a: 0.5 }, { from: 60, to: 100, d: 3, p: 10, a: 0.5 }],
      points: [{ s: 0, d: 2, p: 10, a: 0.5 }, { s: 50, d: 2.5, p: 10, a: 0.5 }, { s: 100, d: 2, p: 10, a: 0.5 }],
      formulas: { d: "2 + 0.01*s", p: "", a: "" },
    },
    sensor: {
      enabled: true, w: 0.5, depth: 6, floorW: 20.6, floorH: 15.6,
      draftSide: 5, draftTB: 5, centered: true, offset: 0,
      // axis through the inner floor corner of the cutout; the hole ends there (+ extra depth)
      holes: { thread: "M4", dia: 3.3, angle: 45, spacing: 8, cornerOffset: 0, extraDepth: 0, on: [true, true, true, true] },
    },
    endHoles: {
      thread: "M2", dia: 1.6, depth: 10, dy: 3.5, dz: 6, vent: 1.0,
      // order: [x-, x+] × [z+ y-, z+ y+, z- y-, z- y+]
      on: [true, true, true, true, true, true, true, true],
    },
    connector: {
      source: "default", dia: 16.6, height: 10, chamfer: 0.2, portWiden: 1.0, portChamfer: 0.2,
      holes: { thread: "M3", dia: 2.5, depth: 9, pitch: 8, chamfer: 0.2, vent: 1.0, on: [true, true, true, true] },
      upload: null, // edits of a recognised uploaded connector: { outer: [{dia, h}], bore: [{dia}], holes: {thread, dia, depth, on} | null }
    },
    inlets: {
      mainDia: 1.0, upperDepth: 3.0, lowerHeight: 6.7857, bendR: 2.0,
      mode: "pairs", // "pairs" | "single"
      list: [{ crest: 3, dia: 1.0 }], // pairs: crest k -> ±k. single: signed crest index
      path: null, // optional uploaded routing template (see inletTemplate)
    },
    engraving: { enabled: true, depth: 0.5, size: 3.833, baseline: 1.838 },
  };
}

// ---------------------------------------------------------------- derived quantities
const fmt = (v, dec) => {
  let s = v.toFixed(dec);
  if (s.includes(".")) s = s.replace(/0+$/, "").replace(/\.$/, "");
  return s === "-0" ? "0" : s;
};

export function derive(P) {
  const c = P.capillary, s = P.sensor, b = P.body;
  const plain = isPlain(P);
  const cap = capillaryModel(P);
  // thickness rule agreed in step 4, with the largest diameter under the sensor floor when d changes
  let dRef = c.d;
  if (!plain && cap.dVaries && !cap.broken) {
    const xr = s.enabled ? s.floorW / 2 + cap.dMax / 2 : b.length / 2; // under the cutout floor
    dRef = 0;
    for (let i = 0; i <= 200; i++) dRef = Math.max(dRef, cap.dAt(-xr + (2 * xr * i) / 200));
  }
  const T = dRef + 2 * s.w + 2 * s.depth;
  const zm = c.centered ? 0 : c.offset; // wave mean line
  const R = c.a > 0 ? ((c.p / 2) ** 2 + 4 * c.a ** 2) / (8 * c.a) : Infinity;
  const waveZ = (x) => {
    if (c.a <= 0) return zm;
    // crest at x = 0 (z = zm + a), trough at x = p/2
    let u = ((x % c.p) + c.p) % c.p;
    if (u > c.p / 2) u = c.p - u; // symmetric
    if (u <= c.p / 4) return zm + c.a - R + Math.sqrt(R * R - u * u);
    const v = c.p / 2 - u;
    return zm - c.a + R - Math.sqrt(R * R - v * v);
  };
  // centre line sampled along the arcs (correct also when the wave curls back, a > R)
  const wavePts = (x0, x1, per = 24) => {
    if (c.a <= 0) return [[x0, zm], [x1, zm]];
    const out = [], zc = zm + c.a, zt = zm - c.a;
    const k0 = Math.floor(x0 / c.p) - 1, k1 = Math.ceil(x1 / c.p) + 1;
    const arcs = (x) => {
      const c1 = zc - R, c2 = zt + R;
      return [[x, c1, Math.PI / 2, Math.atan2(zm - c1, c.p / 4), -1], [x + c.p / 2, c2, Math.atan2(zm - c2, -c.p / 4), -Math.PI / 2, 1],
        [x + c.p / 2, c2, -Math.PI / 2, Math.atan2(zm - c2, c.p / 4), 1], [x + c.p, c1, Math.atan2(zm - c1, -c.p / 4), Math.PI / 2, -1]];
    };
    for (let k = k0; k < k1; k++) for (const [cx, cz, s0, s1, dir] of arcs(k * c.p)) {
      let e = s1; if (dir > 0) while (e <= s0) e += 2 * Math.PI; else while (e >= s0) e -= 2 * Math.PI;
      for (let i = 0; i < per; i++) { const t = s0 + ((e - s0) * i) / per, x = cx + R * Math.cos(t); if (x >= x0 - 1e-9 && x <= x1 + 1e-9) out.push([x, cz + R * Math.sin(t)]); }
    }
    return out;
  };
  // does an end face cut the capillary where the wave curls back?
  let curlAtEnd = false;
  if (plain && c.a > R) { let u = (((b.length / 2) % c.p) + c.p) % c.p; if (u > c.p / 2) u = c.p - u; const v = c.p / 2 - u; curlAtEnd = (u > c.p / 4 && u < R) || (v > c.p / 4 && v < R); }
  const zs = s.centered ? 0 : s.offset;
  const label = makeLabel(P);
  const D = { T, zm, R: plain ? R : NaN, waveZ, wavePts, curlAtEnd, zs, yFloor: dRef / 2 + s.w, dRef, label, fileBase: label.replace(/ /g, "_"), plain, cap };
  if (plain) {
    D.crestX = (k) => k * c.p; D.crestZ = () => zm + c.a; D.dAt = () => c.d;
  } else {
    D.waveZ = cap.zAt;
    D.wavePts = (x0, x1) => cap.samples().filter((p) => p[0] >= x0 - 1e-9 && p[0] <= x1 + 1e-9);
    D.crestX = cap.crestX; D.crestZ = cap.crestZ; D.dAt = cap.dAt;
  }
  D.zOutAt = (sx) => D.waveZ((sx * b.length) / 2); // outlet centre height at the end face x = sx·L/2
  D.zOut = D.zOutAt(1);
  return D;
}

export function makeLabel(P) {
  const c = P.capillary, imp = P.units === "in";
  const f = (v) => (imp ? fmt(v / INCH, 4) : fmt(v, 3));
  const prof = c.profile || "arcs", mode = P.vary?.mode || "const";
  let t = prof === "formula" ? `fx d${f(c.d)}` : `p${f(c.p)} d${f(c.d)} a${f(c.a)}`;
  if (prof === "sine") t += " sin";
  if (prof === "power") t += ` sq${fmt(c.n, 2)}`;
  if (mode !== "const") t += " var";
  if (P.sensor.enabled) t += ` w${f(P.sensor.w)}`;
  if (imp) t += " in";
  return t;
}

// ---------------------------------------------------------------- validation
// Each message names the parameters that can fix it (paths as in params.js; "$inlets" = inlet list, "$thickness" = T).
// the rule without the current numbers: names a limit independent of the value being varied
export const ruleKey = (rule) => rule.replace(/\s*\([^)]*\d[^)]*\)/g, "").replace(/\s*=\s*-?[\d.]+\s*(mm|in)\b/g, "").replace(/\s+/g, " ").trim();

// Every error has a short rule (the condition it breaks, with the current values of the other
// parameters) and the parameters that can fix it. errorRanges() turns this into allowed ranges.
// numeric checks of a non-standard centre line (profiles, changes along the length)
function checkCapillaryModel(P, D, err, warn, U) {
  const M = D.cap, c = P.capillary, b = P.body, L = b.length, H = b.height;
  const qp = (q) => varyPath(P.vary?.mode, q);
  const paths = [...new Set([qp("d"), qp("p"), qp("a"), "capillary.profile", ...(c.profile === "power" ? ["capillary.n"] : []), ...(c.profile === "formula" ? ["capillary.formula"] : [])])];
  for (const e of M.errors) err(e.rule, e.msg, [e.path]);
  if (M.broken || M.errors.length) return;
  const sOf = (x) => +Math.min(L, Math.max(0, L / 2 - x)).toFixed(2);
  const C = capillaryChecks(M, L, H, D.T);
  if (C.tooFine) { err("centre line can be modelled", "The capillary centre line is too finely structured to be modelled (more than 40 000 points): increase the period.", paths); return; }
  if (C.bend) err("centre-line bend radius > local capillary radius", `At s = ${sOf(C.bend.x)} mm the centre line bends with a radius of ${U(C.bend.rho)}, less than the local capillary radius ${U(C.bend.r)}: the capillary would fold into itself.`, paths);
  else if (C.minBend && C.minBend.rho - C.minBend.r < 0.3) warn(`At s = ${sOf(C.minBend.x)} mm the inner wall of a bend is only ${U(Math.max(0, C.minBend.rho - C.minBend.r))} thick.`, ...paths);
  if (C.overlap) err("neighbouring loops apart", `The capillary touches itself between s = ${sOf(C.overlap.x)} mm and s = ${sOf(C.overlap.x2)} mm: two loops come ${U(-C.overlap.gap)} too close.`, paths);
  if (C.height) err(`capillary inside the body height H/2 = ${U(H / 2)}`, `At s = ${sOf(C.height.x)} mm the capillary reaches ${U(C.height.reach)} from the centre, but half the body height is only ${U(H / 2)}.`, ["body.height", c.centered ? "capillary.centered" : "capillary.offset", ...paths]);
  if (C.thick) err(`capillary inside the body thickness T/2 = ${U(D.T / 2)}`, `The largest capillary radius ${U(C.thick)} does not fit into half the body thickness ${U(D.T / 2)}.`, ["$thickness", ...paths]);
  else if (D.T / 2 - C.rMax < 0.3) warn(`Where the capillary is widest, the side walls are only ${U(D.T / 2 - C.rMax)} thick.`, "$thickness", qp("d"));
  if (b.wholePeriods && M.pVaries) warn("Whole number of periods works with a constant period only; the length is not adapted while the period changes along the length.", "body.wholePeriods", qp("p"));
  if (c.profile === "formula" && M.pVaries) warn("With a centre-line formula the period and amplitude settings along the length are not used – write them into the formula.", "capillary.formula");
}

export function validate(P, D, ctx = {}) {
  const E = [], W = [];
  const err = (rule, msg, paths, extra = {}) => E.push({ rule, key: ruleKey(rule), msg, paths, ...extra }), warn = (msg, ...paths) => W.push({ msg, paths });
  const c = P.capillary, b = P.body, s = P.sensor, L = b.length, H = b.height;
  const f3 = (v) => (P.units === "in" ? fmt(v / INCH, 4) : fmt(v, 3)); // a length as a number in the chosen unit
  const U = (v) => (P.units === "in" ? `${fmt(v / INCH, 4)} in` : `${fmt(v, 3)} mm`);
  const pos = (v, n, p) => { if (!(v > 0)) err(`${n} > 0`, `${n} is ${U(v)} – it must be greater than 0.`, [p]); };
  pos(L, "Body length L", "body.length");
  if (b.wholePeriods && !(b.periods >= 1)) err("at least one period", `The number of whole periods is ${b.periods} – it must be at least 1.`, ["body.periods"]); pos(H, "Body height H", "body.height"); pos(c.d, "Capillary diameter d", "capillary.d"); pos(c.p, "Period p", "capillary.p");
  if (c.a < 0) err("amplitude a ≥ 0", `Amplitude a is ${U(c.a)} – it cannot be negative.`, ["capillary.a"]);
  if (s.depth < 0) err(`thickness T ≥ d + 2·w = ${U(D.dRef + 2 * s.w)}`, `Thickness T = ${U(D.T)} is smaller than d + 2·w = ${U(D.dRef + 2 * s.w)}, so the sensor cutout depth would be ${U(s.depth)}.`, ["$thickness", "sensor.depth"]);
  if (s.w <= 0) err("wall w > 0", `Wall thickness w is ${U(s.w)} – it must be greater than 0.`, ["sensor.w"]);
  if (D.plain && c.a > 0 && D.R <= c.d / 2) err(`wave arc radius R > capillary radius d/2 (R from p and a) = ${U(c.d / 2)}`, `The wave arc radius R = ${U(D.R)} is not larger than the capillary radius d/2 = ${U(c.d / 2)}, so the capillary would fold into itself at every bend.`, ["capillary.a", "capillary.p", "capillary.d"]);
  if (D.plain && c.a > 0 && c.a > D.R && D.R > c.d / 2) {
    // arcs pass the vertical: neighbouring loops come within p - 2R (centre lines)
    const gap = c.p - 2 * D.R;
    if (gap < c.d) err(`neighbouring loops apart: p − 2R ≥ d (R = ${U(D.R)})`, `The capillary loops overlap: neighbouring bends are only ${U(Math.max(gap, 0))} apart (centre lines, p − 2R), less than the diameter d = ${U(c.d)}.`, ["capillary.a", "capillary.p", "capillary.d"]);
    else if (gap - c.d < 0.3) warn(`The wall between neighbouring capillary loops is only ${U(gap - c.d)}.`, "capillary.a", "capillary.p", "capillary.d");
  }
  if (D.curlAtEnd) warn("The end faces cut the capillary where the wave curls back, so the outlet is not one round opening. Change the body length or the period.", "body.length", "capillary.p");
  if (!D.plain) checkCapillaryModel(P, D, err, warn, U);
  const capTop = Math.abs(D.zm) + c.a + c.d / 2;
  if (D.plain && capTop >= H / 2) err(`capillary inside the body height: |mean line| + a + d/2 < H/2 = ${U(H / 2)}`, `The capillary does not fit into the body height: it reaches ${U(capTop)} from the centre (|mean line| ${f3(Math.abs(D.zm))} + a ${f3(c.a)} + d/2 ${f3(c.d / 2)}), but half the height is only ${U(H / 2)}.`, ["body.height", c.centered ? "capillary.centered" : "capillary.offset", "capillary.a", "capillary.d"]);
  if (s.enabled) {
    const open = (v, dr) => v / 2 + s.depth * Math.tan((dr * Math.PI) / 180);
    const ow = 2 * open(s.floorW, s.draftSide), oh = open(s.floorH, s.draftTB);
    if (ow >= L) err(`cutout opening narrower than the body length L = ${U(L)}`, `The sensor cutout opening is ${U(ow)} wide (floor ${f3(s.floorW)} + 2 × depth ${f3(s.depth)} × tan ${fmt(s.draftSide, 3)}°), but the body is only ${U(L)} long.`, ["sensor.floorW", "sensor.draftSide", "body.length"]);
    if (Math.abs(D.zs) + oh >= H / 2) err(`cutout opening inside the body height H = ${U(H)}`, `The sensor cutout opening reaches ${U(Math.abs(D.zs) + oh)} from the centre (offset ${f3(Math.abs(D.zs))} + half opening ${f3(oh)}), but half the body height is only ${U(H / 2)}.`, ["sensor.floorH", "sensor.draftTB", s.centered ? "sensor.centered" : "sensor.offset", "body.height"]);
  }
  if (s.enabled && s.holes.on.some(Boolean)) {
    const Hs = s.holes, ang = Hs.angle;
    if (!(ang > 0 && ang < 180)) err("hole angle between 0° and 180°", `The sensor hole angle is ${fmt(ang, 3)}° – it must lie between 0° and 180°.`, ["sensor.holes.angle"]);
    else {
      const G = sensorHoleGeom(P, D);
      if (!(G.depth > 0)) err("hole end below the sensor face", `The sensor holes would end ${U(-G.depth)} outside the sensor face: the extra depth or the corner offset is too large in the outward direction.`, ["sensor.holes.extraDepth", "sensor.holes.cornerOffset", "sensor.holes.angle"]);
      const xOut = Math.abs(G.face[0]) + G.r / Math.sin((ang * Math.PI) / 180);
      if (xOut >= L / 2) err(`sensor holes start on the sensor face, inside the body length L/2 = ${U(L / 2)}`, `The sensor holes start ${U(xOut)} from the centre on the sensor face (floor corner ${U(s.floorW / 2)}, angle ${fmt(ang, 3)}°), beyond the end of the body at ${U(L / 2)}.`, ["sensor.holes.angle", "sensor.floorW", "sensor.holes.cornerOffset", "sensor.holes.extraDepth", "body.length"]);
      if (Math.abs(D.zs) + Hs.spacing / 2 + G.r >= H / 2) err(`sensor holes inside the body height H/2 = ${U(H / 2)}`, `The upper and lower sensor holes reach ${U(Math.abs(D.zs) + Hs.spacing / 2 + G.r)} from the centre, but half the body height is only ${U(H / 2)}.`, ["sensor.holes.spacing", "sensor.holes.thread", "body.height"]);
    }
  }
  const crests = inletCrests(P);
  const listIndex = (k) => P.inlets.list.findIndex((it) => (P.inlets.mode === "pairs" ? Math.abs(it.crest) === Math.abs(k) : it.crest === k));
  for (const k of crests) {
    const xc = D.crestX(k);
    if (!Number.isFinite(xc)) { err("gas inlet on an existing crest", `There is no crest number ${k} on the capillary centre line.`, ["$inlets"], { inlet: listIndex(k), about: "crest" }); continue; }
    if (Math.abs(xc) + P.inlets.bendR >= L / 2) err(`gas inlet inside the body: |crest position| + bend radius < L/2 = ${U(L / 2)}`, `The gas inlet at crest ${k} lies at x = ${U(xc)}; with its bend radius ${U(P.inlets.bendR)} it reaches past the end face (L/2 = ${U(L / 2)}).`, ["$inlets", "body.length", "capillary.p", "inlets.bendR"], { inlet: listIndex(k), about: "crest" });
  }
  const zU = H / 2 - P.inlets.upperDepth, zL = Math.max(D.zm + c.a, ...crests.map((k) => D.crestZ(k)).filter(Number.isFinite)) + P.inlets.lowerHeight;
  if (crests.length && !P.inlets.path && zL >= zU) err(`lower bend below the upper bend (upper bend ${U(zU + H / 2)} above the bottom)`, `The lower bend of the gas inlets (${U(zL + H / 2)} above the bottom) is not below the upper bend (${U(zU + H / 2)} above the bottom).`, ["inlets.lowerHeight", "inlets.upperDepth", "body.height"]);
  const rIn = Math.max(0, ...crests.map((k) => inletDiaFor(P, k) / 2));
  if (crests.length && P.inlets.bendR <= rIn) {
    const wide = P.inlets.list.map((it, i) => (it.dia / 2 >= P.inlets.bendR ? i : -1)).filter((i) => i >= 0);
    err(`bend radius > inlet radius (bend radius ${U(P.inlets.bendR)}, largest inlet radius ${U(rIn)})`, `The gas-inlet bend radius (${U(P.inlets.bendR)}) is not larger than the largest inlet radius (${U(rIn)}), so the bends would fold into themselves.`, ["inlets.bendR", "$inlets"], { inlets: wide, about: "dia" });
  } else if (crests.length && !P.inlets.path) {
    // where the lower bend ends (tangent point on the drop) compared with the top of the capillary
    for (const k of new Set(crests.filter((q) => q !== 0))) {
      const pl = inletPolyline(P, D, k), [p1, p2, p3] = [pl[1], pl[2], pl[3]];
      const v1 = [p1[0] - p2[0], p1[1] - p2[1]], v2 = [p3[0] - p2[0], p3[1] - p2[1]];
      const cos = (v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(...v1) * Math.hypot(...v2));
      const half = Math.acos(Math.max(-1, Math.min(1, cos))) / 2;
      const zEnd = p2[1] - P.inlets.bendR / Math.tan(half), gap = zEnd - (p3[1] + D.dAt(p3[0]) / 2);
      if (gap < 0.2) { warn(`The lower bend of the gas inlet at crest ${k} ends ${gap < 0 ? "inside" : "only " + U(gap) + " above"} the capillary. This can give a faulty model: increase the lower bend height or reduce the bend radius.`, "inlets.lowerHeight", "inlets.bendR"); break; }
    }
  }
  if (P.inlets.upperDepth <= P.inlets.bendR * 0.5) warn("Gas inlet upper bend is very close to the top face.", "inlets.upperDepth", "inlets.bendR");
  if (!(P.inlets.mainDia > 0)) err("main inlet Ø > 0", `The main inlet diameter is ${U(P.inlets.mainDia)} – it must be greater than 0.`, ["inlets.mainDia"]);
  P.inlets.list.forEach((it, i) => { if (!(it.dia > 0)) err("inlet Ø > 0", `The gas inlet at crest ${it.crest} has diameter ${U(it.dia)} – it must be greater than 0.`, ["$inlets"], { inlet: i, about: "dia" }); });
  for (const it of P.inlets.list) if (it.dia > c.d) warn(`Gas inlet at crest ${it.crest} (Ø${U(it.dia)}) is wider than the capillary (d = ${U(c.d)}).`, "$inlets", "capillary.d");
  const dEnd = holeDia(P.endHoles);
  const ehTop = Math.max(Math.abs(D.zOutAt(1)), Math.abs(D.zOutAt(-1))) + P.endHoles.dz + dEnd / 2;
  if (ehTop >= H / 2) err(`end-face holes inside the body height: |outlet| + offset + Ø/2 < H/2 = ${U(H / 2)}`, `The end-face holes reach ${U(ehTop)} from the centre (outlet ${f3(Math.abs(D.zOut))} + vertical offset ${f3(P.endHoles.dz)} + hole radius ${f3(dEnd / 2)}), but half the body height is only ${U(H / 2)}.`, ["endHoles.dz", "endHoles.thread", "body.height"]);
  if (P.endHoles.dy + dEnd / 2 >= D.T / 2) err(`end-face holes inside the thickness: offset + Ø/2 < T/2 = ${U(D.T / 2)}`, `The end-face holes reach ${U(P.endHoles.dy + dEnd / 2)} sideways (offset ${f3(P.endHoles.dy)} + hole radius ${f3(dEnd / 2)}), but half the body thickness is only ${U(D.T / 2)}.`, ["endHoles.dy", "endHoles.thread", "$thickness"]);
  if (P.endHoles.depth >= L / 2) err(`end-face hole depth < L/2 = ${U(L / 2)}`, `The end-face holes are ${U(P.endHoles.depth)} deep, but half the body length is only ${U(L / 2)} – holes from both ends would meet.`, ["endHoles.depth", "body.length"]);
  if (P.connector.source !== "default" && P.connector.upload && ctx.conRec) validateConnectorEdits(ctx.conRec, P.connector.upload, err, warn);
  if (c.d < 0.5) warn(`Capillary diameter below ${U(0.5)}: below the minimum hole size Formlabs recommends for Form 4.`, "capillary.d");
  if (s.enabled && s.w < 0.3) warn(`Wall thickness w is below ${U(0.3)}: risk of breakthrough during printing.`, "sensor.w");
  return { errors: E, warnings: W };
}

// ---------------------------------------------------------------- uploaded connector (recognised, editable)
// rec (from upload.js): profile edges in (r, z) with z = 0 at the body top, outer sections, bores, holes.
export function initialConnectorEdits(rec) {
  if (!rec || rec.mode !== "param") return null;
  const h0 = rec.holes[0];
  return {
    outer: rec.outer.map((s) => ({ dia: +(2 * s.r).toFixed(6), h: +(s.z1 - s.z0).toFixed(6) })),
    bore: rec.bore.map((s) => ({ dia: +(2 * s.r).toFixed(6) })),
    holes: h0 ? { thread: h0.thread, dia: +(2 * h0.r).toFixed(6), depth: +h0.depth.toFixed(6), on: rec.holes.map(() => true) } : null,
  };
}
const uDia = (H) => (H.thread === "custom" ? H.dia : THREADS[H.thread]);

// edited profile edges and hole placements
export function connectorGeometry(rec, up) {
  const E = rec.edges.map((e) => ({ a: [...e.a], b: [...e.b], m: e.m ? [...e.m] : null }));
  const n = E.length;
  const vR = new Array(n).fill(0), mR = new Array(n).fill(0);
  const radial = (list, vals) => list.forEach((s, k) => {
    const v = vals?.[k]; if (!v || !s.editR) return;
    const d = v.dia / 2 - s.r;
    for (const i of s.verts) vR[i] += d;
    for (const i of s.mids) mR[i] += d;
  });
  radial(rec.outer, up?.outer); radial(rec.bore, up?.bore);
  const planes = [];
  rec.outer.forEach((s, k) => { const v = up?.outer?.[k]; if (v && s.editH) planes.push([s.z1, v.h - (s.z1 - s.z0)]); });
  const zMap = (z) => z + planes.reduce((acc, [z1, dz]) => acc + (z >= z1 - 1e-6 ? dz : 0), 0);
  E.forEach((e, i) => {
    e.a = [e.a[0] + vR[i], zMap(e.a[1])];
    if (e.m) e.m = [e.m[0] + mR[i], zMap(e.m[1])];
  });
  E.forEach((e, i) => { e.b = [...E[(i + 1) % n].a]; });
  const Hh = up?.holes;
  const holes = rec.holes.map((h, i) => {
    const r = Hh ? uDia(Hh) / 2 : h.r, depth = Hh ? Hh.depth : h.depth;
    return { ...h, r, depth, tipH: h.tipH * (r / h.r), zTop: zMap(h.zTop), on: Hh ? Hh.on[i] !== false : true };
  });
  return { edges: E, holes, zMap };
}

function profilePolyline(edges) {
  const pts = [];
  for (const e of edges) {
    pts.push(e.a);
    if (e.m) {
      // circle through a, m, b: sample
      const [ax, ay] = e.a, [bx, by] = e.m, [cx, cy] = e.b;
      const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
      if (Math.abs(d) < 1e-12) { pts.push(e.m); continue; }
      const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d;
      const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d;
      const ang = (p) => Math.atan2(p[1] - uy, p[0] - ux), rr = Math.hypot(ax - ux, ay - uy);
      let a0 = ang(e.a), am = ang(e.m), a1 = ang(e.b);
      const norm = (t) => { while (t < a0) t += 2 * Math.PI; while (t >= a0 + 2 * Math.PI) t -= 2 * Math.PI; return t; };
      am = norm(am); a1 = norm(a1);
      if (am > a1) a1 -= 2 * Math.PI; // go the other way round
      for (let k = 1; k < 8; k++) { const t = a0 + ((a1 - a0) * k) / 8; pts.push([ux + rr * Math.cos(t), uy + rr * Math.sin(t)]); }
    }
  }
  return pts;
}
function segsCross(p, q, r, s) {
  const o = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const d1 = o(r, s, p), d2 = o(r, s, q), d3 = o(p, q, r), d4 = o(p, q, s);
  return ((d1 > 1e-9 && d2 < -1e-9) || (d1 < -1e-9 && d2 > 1e-9)) && ((d3 > 1e-9 && d4 < -1e-9) || (d3 < -1e-9 && d4 > 1e-9));
}
// material intervals [r0, r1] of the profile at height z
function materialAt(poly, z) {
  const xs = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    if ((a[1] <= z && b[1] > z) || (b[1] <= z && a[1] > z)) xs.push(a[0] + ((z - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
  }
  xs.sort((p, q) => p - q);
  const out = []; for (let i = 0; i + 1 < xs.length; i += 2) out.push([xs[i], xs[i + 1]]);
  return out;
}
function validateConnectorEdits(rec, up, err, warn) {
  const all = [...(up.outer || []).flatMap((_, k) => [`connector.upload.outer.${k}.dia`, `connector.upload.outer.${k}.h`]), ...(up.bore || []).map((_, k) => `connector.upload.bore.${k}.dia`)];
  (up.outer || []).forEach((v, k) => {
    if (!(v.dia > 0)) err("connector diameter > 0", `Connector section ${k + 1}: the diameter is ${fmt(v.dia, 3)} mm – it must be greater than 0.`, [`connector.upload.outer.${k}.dia`]);
    if (!(v.h > 0)) err("connector height > 0", `Connector section ${k + 1}: the straight height is ${fmt(v.h, 3)} mm – it must be greater than 0.`, [`connector.upload.outer.${k}.h`]);
  });
  (up.bore || []).forEach((v, k) => { if (!(v.dia > 0)) err("bore diameter > 0", `Connector bore ${k + 1}: the diameter is ${fmt(v.dia, 3)} mm – it must be greater than 0.`, [`connector.upload.bore.${k}.dia`]); });
  const G = connectorGeometry(rec, up), poly = profilePolyline(G.edges);
  if (poly.some((p) => p[0] < -1e-6)) return err("connector profile stays on its side of the axis", "The connector profile crosses its own axis: a diameter is too small for the chamfers or cones next to it.", all);
  let bad = false;
  for (let i = 0; i < poly.length && !bad; i++) for (let j = i + 2; j < poly.length && !bad; j++) {
    if (i === 0 && j === poly.length - 1) continue;
    if (segsCross(poly[i], poly[(i + 1) % poly.length], poly[j], poly[(j + 1) % poly.length])) bad = true;
  }
  if (bad) return err("connector profile without overlaps (outer walls outside the bores, sections apart)", "The connector profile overlaps itself: an outer diameter is now smaller than a bore, or a section runs into its neighbour.", all);
  if (up.holes) {
    if (!(up.holes.depth > 0)) err("hole depth > 0", `Connector screw hole depth is ${fmt(up.holes.depth, 3)} mm – it must be greater than 0.`, ["connector.upload.holes.depth"]);
    const below = [], through = [];
    for (const h of G.holes) {
      if (!h.on) continue;
      const rho = Math.hypot(h.x, h.y), zb = h.zTop - h.depth;
      if (zb < 0) { below.push(h.label); continue; }
      for (let k = 0; k <= 8; k++) {
        const z = zb + ((h.zTop - 0.02 - zb) * k) / 8;
        const ok = materialAt(poly, z).some(([r0, r1]) => rho - h.r >= r0 - 1e-6 && rho + h.r <= r1 + 1e-6);
        if (!ok) { through.push(h.label); break; }
      }
    }
    if (below.length) warn(`Connector screw hole${below.length > 1 ? "s" : ""} ${below.join(", ")} reach${below.length > 1 ? "" : "es"} below the connector into the body.`, "connector.upload.holes.depth");
    if (through.length) warn(`Connector screw hole${through.length > 1 ? "s" : ""} ${through.join(", ")} break${through.length > 1 ? "" : "s"} through a connector wall.`, "connector.upload.holes.thread", ...all);
  }
}

// Sensor screw hole (right side, sx = +1; mirror x for the left side), in the XY plane:
// the axis passes the inner floor corner C of the cutout at the distance cornerOffset (positive: away from
// the cutout, into the material), the hole ends level with C plus extraDepth, it is drilled from the sensor face.
export function sensorHoleGeom(P, D) {
  const s = P.sensor, H = s.holes, ang = (H.angle * Math.PI) / 180;
  const out = [Math.cos(ang), Math.sin(ang)]; // from the end towards the sensor face
  const n = [Math.sin(ang), -Math.cos(ang)]; // perpendicular, away from the cutout
  const C = [s.floorW / 2, D.yFloor];
  const A0 = [C[0] + H.cornerOffset * n[0], C[1] + H.cornerOffset * n[1]];
  const E = [A0[0] - H.extraDepth * out[0], A0[1] - H.extraDepth * out[1]];
  const depth = (D.T / 2 - E[1]) / out[1]; // along the axis, from the sensor face to the end
  const face = [E[0] + depth * out[0], D.T / 2];
  return { C, E, face, depth, dir: out, r: holeDia(H) / 2 };
}

export function inletCrests(P) {
  const out = [];
  for (const it of P.inlets.list) {
    if (P.inlets.mode === "pairs") {
      if (it.crest === 0) out.push(0); else out.push(-Math.abs(it.crest), Math.abs(it.crest));
    } else out.push(it.crest);
  }
  return out;
}
export function inletDiaFor(P, k) {
  for (const it of P.inlets.list) {
    if (P.inlets.mode === "pairs" ? Math.abs(it.crest) === Math.abs(k) : it.crest === k) return it.dia;
  }
  return P.inlets.mainDia;
}

// ---------------------------------------------------------------- inlet centre-line (2D, XZ)
// Returns corner polyline [[x,z],...] from main inlet to the capillary crest at crest index k.
export function inletPolyline(P, D, k) {
  const H = P.body.height, c = P.capillary, I = P.inlets;
  const xc = D.crestX ? D.crestX(k) : k * c.p, zCap = D.crestZ ? D.crestZ(k) : D.zm + c.a;
  const zU = H / 2 - I.upperDepth, zL = zCap + I.lowerHeight;
  if (I.path && I.path.length >= 2) {
    // uploaded template: normalised corner points (u along x to crest, v between top and crest)
    const pts = I.path.map(([u, v]) => [u * xc, H / 2 + v * (zCap - H / 2)]);
    return [[0, H / 2], ...pts.filter((p) => p[1] < H / 2 - 1e-6 && p[1] > zCap + 1e-6), [xc, zCap]];
  }
  return [[0, H / 2], [0, zU], [xc, zL], [xc, zCap]];
}

// tangent-point height where a branch leaves the vertical main inlet
function filletTangentZ(poly, r) {
  const [p0, p1, p2] = poly;
  const v1 = [p0[0] - p1[0], p0[1] - p1[1]], v2 = [p2[0] - p1[0], p2[1] - p1[1]];
  const n1 = Math.hypot(...v1), n2 = Math.hypot(...v2);
  const cos = (v1[0] * v2[0] + v1[1] * v2[1]) / (n1 * n2);
  const half = Math.acos(Math.max(-1, Math.min(1, cos))) / 2;
  return p1[1] + r / Math.tan(half);
}

// ---------------------------------------------------------------- builder
export function makeBuilder(R) {
  const { makeBox, makeCylinder, draw, drawCircle, drawRectangle, drawText, Plane } = R;
  const box = (x0, y0, z0, x1, y1, z1) =>
    makeBox([Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1)], [Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1)]);
  const cyl = (r, h, at, dir) => makeCylinder(r, h, at, dir);
  const sweepCircle = (drawing, r) =>
    drawing.sketchOnPlane("XZ").sweepSketch((plane, origin) => drawCircle(r).sketchOnPlane(plane, origin));

  // wave centre line: one circular arc per crest and per trough, from inflection to inflection.
  // No seam at a crest (where the gas inlets meet the capillary), and correct for any a/R.
  function wavePath(P, D) {
    const c = P.capillary, half = P.body.length / 2 + 2 + c.d;
    if (c.a <= 0) return null;
    const n = Math.ceil(half / c.p);
    const zc = D.zm + c.a, zt = D.zm - c.a;
    let pen = draw([-n * c.p - c.p / 4, D.zm]);
    for (let k = -n; k <= n; k++) {
      const x = k * c.p;
      pen = pen.threePointsArcTo([x + c.p / 4, D.zm], [x, zc]); // over the crest
      if (k < n) pen = pen.threePointsArcTo([x + (3 * c.p) / 4, D.zm], [x + c.p / 2, zt]); // through the trough
    }
    return pen.done();
  }

  function capillarySolid(P, D) {
    const c = P.capillary, half = P.body.length / 2 + 2 + c.d;
    if (!D.plain) return capillaryGeneral(P, D);
    if (c.a <= 0) return cyl(c.d / 2, 2 * half, [-half, 0, D.zm], [1, 0, 0]);
    return sweepCircle(wavePath(P, D), c.d / 2);
  }
  // profiles and changes along the length: exact arcs where possible, otherwise a B-spline centre line
  // through the samples; a changing diameter is a sweep with a radius law (section always perpendicular)
  function capillaryGeneral(P, D) {
    const M = D.cap, c = P.capillary;
    // the centre line as lines and circular arcs: exact arcs for the arc profile, a fitted chain of tangent arcs otherwise
    const segs = M.arcs ? M.arcs() : M.arcChain();
    let pen = draw(segs[0].a), len = 0, want = 0;
    for (const g of segs) {
      pen = g.m ? pen.threePointsArcTo(g.b, g.m) : pen.lineTo(g.b);
      // length of this piece and ∫ π r² ds along it (for the self-check)
      let l;
      if (g.m) {
        const ax = g.a[0], ay = g.a[1], bx = g.m[0], by = g.m[1], cx = g.b[0], cy = g.b[1];
        const A = Math.hypot(bx - ax, by - ay), B = Math.hypot(cx - bx, cy - by), C = Math.hypot(cx - ax, cy - ay);
        const cr = Math.abs((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)), R = (A * B * C) / (2 * cr);
        const th = 2 * Math.asin(Math.min(1, A / (2 * R))) + 2 * Math.asin(Math.min(1, B / (2 * R)));
        l = cr < 1e-14 ? C : R * th;
      } else l = Math.hypot(g.b[0] - g.a[0], g.b[1] - g.a[1]);
      const r = M.rAt((g.a[0] + g.b[0]) / 2);
      len += l; want += Math.PI * r * r * l;
    }
    const drw = pen.done();
    const checked = (solid) => {
      const got = R.measureVolume(solid);
      if (!(Math.abs(got - want) <= 0.003 * want)) throw new Error(`swept capillary volume ${got.toFixed(2)} mm³ differs from the expected ${want.toFixed(2)} mm³`);
      return solid;
    };
    if (!M.dVaries) return checked(sweepCircle(drw, c.d / 2));
    // radius law: the pipe maps the law's range onto the centre line by arc length (measured), and on
    // lines and arcs the edge parameter runs with the arc length, so the law is given over the length fraction
    const OC = R.getOC(), n = Math.min(1500, Math.max(200, Math.ceil(len / 0.1)));
    const xs = [], S = [0];
    // positions along the chain (end and middle points of the pieces; the polygon length is close to the arc length)
    const pts = [];
    for (const g of segs) {
      if (!pts.length) pts.push(g.a);
      if (g.m) pts.push(g.m);
      pts.push(g.b);
    }
    for (let i = 1; i < pts.length; i++) S.push(S[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const tot = S.at(-1), arr = new OC.NCollection_Array1_gp_Pnt2d(1, n);
    let k = 0;
    for (let i = 0; i < n; i++) {
      const s = (tot * i) / (n - 1);
      while (k < pts.length - 2 && S[k + 1] < s) k++;
      const t = (s - S[k]) / (S[k + 1] - S[k] || 1), x = pts[k][0] + (pts[k + 1][0] - pts[k][0]) * t;
      const g = new OC.gp_Pnt2d(i / (n - 1), M.rAt(x)); arr.SetValue(i + 1, g); g.delete();
      xs.push(x);
    }
    const law = new OC.Law_Interpol();
    law.Set_1 ? law.Set_1(arr, false) : law.Set(arr, false);
    return checked(drw.sketchOnPlane("XZ").sweepSketch((plane, origin) => drawCircle(1).sketchOnPlane(plane, origin), { law }));
  }
  // a cut that is checked: the result must be valid and lose between 0 and the tool's volume.
  // Arc-chain capillaries and inlets can meet in ways the plain cut gets wrong; then a fuzzy cut is tried.
  function checkedCut(s, v) {
    const OC = R.getOC();
    const v0 = R.measureVolume(s), vt = R.measureVolume(v);
    const good = (r) => {
      if (!r || !new OC.BRepCheck_Analyzer(r.wrapped, true, false, false).IsValid()) return false;
      const lost = v0 - R.measureVolume(r);
      return lost >= -1e-6 && lost <= vt + 1e-3;
    };
    let r = null;
    try { r = s.cut(v, { simplify: false }); } catch (e) { r = null; }
    if (good(r)) return r;
    for (const fuzz of [1e-5, 1e-4, 1e-3]) {
      try {
        const op = new OC.BRepAlgoAPI_Cut(), a = new OC.NCollection_List_TopoDS_Shape(), t = new OC.NCollection_List_TopoDS_Shape();
        a.Append(s.wrapped); t.Append(v.wrapped);
        op.SetArguments(a); op.SetTools(t); op.SetFuzzyValue(fuzz); op.Build();
        r = op.IsDone() ? R.cast(op.Shape()) : null;
        [op, a, t].forEach((o) => o.delete());
      } catch (e) { r = null; }
      if (good(r)) return r;
    }
    throw new Error("the cut gives no valid solid");
  }


  function inletSolids(P, D, opts = {}) {
    const I = P.inlets, H = P.body.height, crests = inletCrests(P);
    if (!crests.length) return [];
    const polys = crests.map((k) => ({ k, poly: inletPolyline(P, D, k), r: inletDiaFor(P, k) / 2 }));
    // main inlet: vertical from top down to the highest branch tangent point
    let zMain = -Infinity;
    for (const b of polys) zMain = Math.max(zMain, b.poly[2][0] === 0 ? b.poly[2][1] : filletTangentZ(b.poly, I.bendR));
    const zStart = zMain + 0.3;
    const top = H / 2 + (opts.uploadedConnector ? 0.01 : 1);
    const out = [cyl(I.mainDia / 2, top - zStart, [0, 0, zStart], [0, 0, 1])];
    for (const b of polys) {
      const pts = [[0, zStart], ...b.poly.slice(1)];
      let pen = draw(pts[0]).lineTo(pts[1]);
      for (let i = 2; i < pts.length; i++) pen = pen.customCorner(I.bendR).lineTo(pts[i]);
      out.push(sweepCircle(pen.done(), b.r));
    }
    return out;
  }

  function sensorCutout(P, D) {
    const s = P.sensor, e = 1;
    const y0 = D.yFloor, y1 = D.T / 2 + e, h = y1 - y0;
    const t1 = Math.tan((s.draftSide * Math.PI) / 180), t2 = Math.tan((s.draftTB * Math.PI) / 180);
    const pl = (y) => new Plane([0, y, D.zs], [1, 0, 0], [0, 1, 0]);
    const a = drawRectangle(s.floorW, s.floorH).sketchOnPlane(pl(y0));
    const b = drawRectangle(s.floorW + 2 * h * t1, s.floorH + 2 * h * t2).sketchOnPlane(pl(y1));
    return a.loftWith(b, { ruled: true });
  }

  function sensorHoles(P, D) {
    const s = P.sensor, H = s.holes, out = [];
    if (!s.enabled) return out;
    const G = sensorHoleGeom(P, D), r = G.r;
    const zz = [D.zs + H.spacing / 2, D.zs - H.spacing / 2];
    let i = 0;
    for (const sx of [-1, 1]) for (const z of zz) {
      if (H.on[i++]) {
        const dir = [sx * G.dir[0], G.dir[1], 0];
        out.push(cyl(r, G.depth + 2 * r + 1, [sx * G.E[0], G.E[1], z], dir));
      }
    }
    return out;
  }

  function endHoles(P, D) {
    const E = P.endHoles, L = P.body.length, Hh = P.body.height, out = [];
    const r = holeDia(E) / 2;
    let i = 0;
    for (const sx of [-1, 1]) for (const sz of [1, -1]) for (const sy of [-1, 1]) {
      if (!E.on[i++]) continue;
      const z = D.zOutAt(sx) + sz * E.dz, y = sy * E.dy;
      out.push(cyl(r, E.depth + 1, [sx * (L / 2 + 1), y, z], [-sx, 0, 0]));
      // vent pocket at the hole bottom, to the nearest top/bottom face
      const xb = sx * (L / 2 - E.depth);
      out.push(box(xb, y - r, z, xb + sx * E.vent, y + r, sz * (Hh / 2 + 1)));
    }
    return out;
  }

  function engraving(P, D, fontReady, text) {
    const g = P.engraving;
    if (!g.enabled || !fontReady) return [];
    const txt = drawText(text || D.label, { fontSize: g.size });
    const bb = txt.boundingBox;
    const dx = -(bb.bounds[0][0] + bb.bounds[1][0]) / 2;
    const pl = new Plane([0, D.T / 2 - g.depth, -P.body.height / 2 + g.baseline], [-1, 0, 0], [0, 1, 0]);
    return [txt.translate(dx, 0).sketchOnPlane(pl).extrude(g.depth + 1)];
  }

  function defaultConnector(P) {
    const C = P.connector, H = P.body.height / 2, r = C.dia / 2, h = C.height, ch = C.chamfer;
    const prof = draw([0, 0]).lineTo([r, 0]).lineTo([r, h - ch]).lineTo([r - ch, h]).lineTo([0, h]).close();
    const solid = prof.sketchOnPlane("XZ").revolve([0, 0, 1]).translate([0, 0, H]);
    // port: cone from main inlet dia (bottom) to main dia + widening (top) with edge chamfer
    const rb = P.inlets.mainDia / 2, rt = (P.inlets.mainDia + C.portWiden) / 2, pc = C.portChamfer;
    const rAt = (z) => rb + ((rt - rb) * z) / h;
    const port = draw([0, -0.5]).lineTo([rb, -0.5]).lineTo([rb, 0]).lineTo([rAt(h - pc), h - pc])
      .lineTo([rt + pc, h]).lineTo([rt + pc, h + 1]).lineTo([0, h + 1]).close()
      .sketchOnPlane("XZ").revolve([0, 0, 1]).translate([0, 0, H]);
    const voids = [port];
    const Hh = C.holes, hr = holeDia(Hh) / 2, q = Hh.pitch / 2;
    let i = 0;
    for (const [x, y] of [[-q, -q], [-q, q], [q, -q], [q, q]]) {
      if (!Hh.on[i++]) continue;
      const zb = H + h - Hh.depth;
      const hp = draw([0, 0]).lineTo([hr, 0]).lineTo([hr, Hh.depth - Hh.chamfer]).lineTo([hr + Hh.chamfer, Hh.depth])
        .lineTo([hr + Hh.chamfer, Hh.depth + 1]).lineTo([0, Hh.depth + 1]).close()
        .sketchOnPlane("XZ").revolve([0, 0, 1]).translate([x, y, zb]);
      voids.push(hp);
      voids.push(box(x, y - Hh.vent / 2, zb, Math.sign(x) * (r + 1), y + Hh.vent / 2, zb + Hh.vent));
    }
    return { solid, voids };
  }

  // revolved solid from a closed (r, z) profile of lines and three-point arcs
  function profileSolid(edges) {
    let pen = draw(edges[0].a);
    edges.forEach((e, i) => {
      const end = i === edges.length - 1 ? edges[0].a : e.b;
      pen = e.m ? pen.threePointsArcTo(end, e.m) : pen.lineTo(end);
    });
    return pen.close().sketchOnPlane("XZ").revolve([0, 0, 1]);
  }
  // blind hole from a top level zTop downwards: optional drill tip, entry chamfer and vent pocket
  function holeVoid(h, rOut) {
    const { r, depth, chamfer = 0, tipH = 0 } = h;
    let pen = tipH > 1e-6 ? draw([0, -tipH]).lineTo([r, 0]) : draw([0, 0]).lineTo([r, 0]);
    pen = chamfer > 1e-6 ? pen.lineTo([r, depth - chamfer]).lineTo([r + chamfer, depth]).lineTo([r + chamfer, depth + 1]) : pen.lineTo([r, depth + 1]);
    const zb = h.zTop - depth;
    const out = [pen.lineTo([0, depth + 1]).close().sketchOnPlane("XZ").revolve([0, 0, 1]).translate([h.x, h.y, zb])];
    const v = h.vent;
    if (v) {
      const len = rOut + 1 + Math.hypot(h.x, h.y);
      const ang = (Math.atan2(v.d[1], v.d[0]) * 180) / Math.PI;
      out.push(makeBox([0, -v.w / 2, 0], [len, v.w / 2, v.h]).rotate(ang, [0, 0, 0], [0, 0, 1]).translate([h.x, h.y, zb]));
    }
    return out;
  }
  // recognised uploaded connector with the edits in P.connector.upload; extra = voids taken from the file (port funnel)
  function uploadedConnector(P, rec, extraVoids = []) {
    const top = P.body.height / 2, G = connectorGeometry(rec, P.connector.upload);
    const solid = profileSolid(G.edges).translate([0, 0, top]);
    const rOut = Math.max(...G.edges.map((e) => e.a[0]));
    const voids = [...extraVoids];
    for (const h of G.holes) if (h.on) voids.push(...holeVoid({ ...h, zTop: h.zTop + top }, rOut));
    const zMax = Math.max(...G.edges.map((e) => e.a[1]));
    return { solid, voids, info: { height: zMax, width: 2 * rOut, depth: 2 * rOut } };
  }

  const tidy = (shape) => { try { return shape.simplify(); } catch (e) { return shape; } };
  // a kernel failure is reported with the parameters that shape the failing feature
  const guard = (what, paths, fn) => {
    try { return fn(); } catch (e) { if (e instanceof BuildError) throw e; if (globalThis.__debugBuild) console.log("guard:", what, e); throw new BuildError(what, paths); }
  };
  const CON_PATHS = (P) => (P.connector.source !== "default" ? ["$connector"] : ["connector.dia", "connector.height", "connector.portWiden"]);
  const CAP_PATHS = ["capillary.a", "capillary.p", "capillary.d"];
  const INLET_PATHS = ["$inlets", "inlets.bendR", "inlets.lowerHeight", "inlets.upperDepth", "inlets.mainDia"];
  const CUT_PATHS = ["sensor.floorW", "sensor.floorH", "sensor.draftSide", "sensor.draftTB", "sensor.depth"];
  const SH_PATHS = ["sensor.holes.thread", "sensor.holes.angle", "sensor.holes.cornerOffset", "sensor.holes.extraDepth"];
  const EH_PATHS = ["endHoles.thread", "endHoles.depth", "endHoles.dz", "endHoles.dy", "endHoles.vent"];
  const ENG_PATHS = ["engraving.size", "engraving.depth", "engraving.baseline"];

  // features: named solids, used for explanation animations and the viewer
  function features(P, opts = {}) {
    const D = derive(P), L = P.body.length, Hh = P.body.height;
    const f = {}, meta = new Map();
    f.body = guard("making the body block", ["body.length", "body.height", "$thickness"], () => box(-L / 2, -D.T / 2, -Hh / 2, L / 2, D.T / 2, Hh / 2));
    const conPaths = P.connector.source !== "default" ? ["$connector"] : ["connector.dia", "connector.height", "connector.portWiden", "connector.holes.thread", "connector.holes.pitch", "connector.holes.depth"];
    if (opts.connector) { f.connector = opts.connector.solid; f.connectorVoids = opts.connector.voids || []; }
    else { const c = guard("making the connector", conPaths, () => defaultConnector(P)); f.connector = c.solid; f.connectorVoids = c.voids; }
    f.capillary = guard("making the capillary", CAP_PATHS, () => capillarySolid(P, D));
    f.inlets = guard("making the gas inlets", INLET_PATHS, () => inletSolids(P, D, { uploadedConnector: !!opts.connector }));
    f.cutout = P.sensor.enabled ? guard("making the sensor cutout", CUT_PATHS, () => sensorCutout(P, D)) : null;
    f.sensorHoles = guard("making the sensor screw holes", SH_PATHS, () => sensorHoles(P, D));
    f.endHoles = guard("making the end-face screw holes", EH_PATHS, () => endHoles(P, D));
    f.engraving = guard("making the engraving", ENG_PATHS, () => engraving(P, D, opts.fontReady, opts.labelOverride));
    // what each solid is, for error messages during the boolean steps
    meta.set(f.capillary, ["the capillary", CAP_PATHS]);
    f.inlets.forEach((v, i) => meta.set(v, [i ? "a gas inlet" : "the main inlet", i ? INLET_PATHS : ["inlets.mainDia", "inlets.upperDepth"]]));
    if (f.cutout) meta.set(f.cutout, ["the sensor cutout", CUT_PATHS]);
    f.sensorHoles.forEach((v) => meta.set(v, ["a sensor screw hole", SH_PATHS]));
    f.endHoles.forEach((v) => meta.set(v, ["an end-face screw hole or its vent pocket", EH_PATHS]));
    f.connectorVoids.forEach((v) => meta.set(v, ["the connector port or a connector screw hole", P.connector.source !== "default" ? ["$connector", "inlets.mainDia"] : ["connector.portWiden", "inlets.mainDia", "connector.holes.thread", "connector.holes.depth", "connector.holes.pitch"]]));
    f.engraving.forEach((v) => meta.set(v, ["the engraving", ENG_PATHS]));
    return { D, f, meta };
  }

  function build(P, opts = {}) {
    const { D, f, meta } = features(P, opts);
    let s = guard("joining the connector to the body", CON_PATHS(P), () => f.body.fuse(f.connector));
    if (opts.clip) s = s.intersect(R.makeBox(opts.clip[0], opts.clip[1])); // sections: clip before cutting voids (robust)
    const others = [f.cutout, ...f.sensorHoles, ...f.endHoles, ...f.connectorVoids, ...(opts.deferEngraving ? [] : f.engraving)];
    // a B-spline capillary makes every later cut slower: cut the simple features first, the capillary and inlets last.
    // The inlet branches share their vertical start with the main inlet (coincident faces): joined into one tool first.
    let inletTool = f.inlets;
    if (!D.plain && f.inlets.length > 1) {
      const u = guard("joining the gas inlets", INLET_PATHS, () => f.inlets.slice(1).reduce((acc, t) => acc.fuse(t), f.inlets[0]));
      meta.set(u, meta.get(f.inlets[1]) || ["a gas inlet", INLET_PATHS]);
      inletTool = [u];
    }
    const cuts = (D.plain ? [f.capillary, ...f.inlets, ...others] : [...others, f.capillary, ...inletTool]).filter(Boolean);
    // cut without merging faces after every step, merge once at the end: faster, and it avoids
    // invalid faces that the per-step merge can create where a gas inlet meets the capillary
    for (const v of cuts) {
      const [what, paths] = meta.get(v) || ["a feature", []];
      const checkIt = !D.plain && (v === f.capillary || inletTool.includes(v));
      s = guard(`cutting ${what} into the body`, paths, () => (checkIt ? checkedCut(s, v) : s.cut(v, { simplify: false })));
    }
    s = tidy(s);
    const cutEngraving = (shape) => {
      if (!f.engraving.length) return shape;
      for (const e of f.engraving) shape = guard("cutting the engraving into the body", ENG_PATHS, () => shape.cut(e, { simplify: false }));
      return tidy(shape);
    };
    return { shape: s, D, f, meta, cutEngraving };
  }

  // wall-thickness / interference checks between internal features (mm)
  function checks(P, built, minWall = 0.3) {
    const { f, D } = built, dist = R.measureDistanceBetween, out = [];
    const add = (name, a, b, paths) => {
      if (!a || !b) return;
      const d = dist(a, b);
      out.push({ name, d, level: d < 0.005 ? "error" : d < minWall ? "warn" : "ok", paths });
    };
    const crests = inletCrests(P);
    const SH = ["right upper", "right lower", "left upper", "left lower"].filter((_, i) => P.sensor.holes.on[i]);
    const EH = ["right top back", "right top front", "right bottom back", "right bottom front", "left top back", "left top front", "left bottom back", "left bottom front"].filter((_, i) => P.endHoles.on[i]);
    const sh = (j) => `sensor hole ${SH[j] || j + 1}`;
    const eh = (j) => `end-face ${j % 2 ? "vent pocket" : "hole"} ${EH[j >> 1] || (j >> 1) + 1}`;
    // inlets[0] is the main inlet; inlets[i+1] belongs to crests[i]
    f.inlets.slice(1).forEach((s, i) => {
      add(`Gas inlet (crest ${crests[i]}) to sensor cutout`, s, f.cutout, ["$inlets", "sensor.floorW"]);
      f.sensorHoles.forEach((h, j) => add(`Gas inlet (crest ${crests[i]}) to ${sh(j)}`, s, h, ["$inlets", "sensor.holes.angle", "sensor.floorW"]));
      f.endHoles.forEach((h, j) => add(`Gas inlet (crest ${crests[i]}) to ${eh(j)}`, s, h, ["$inlets", "endHoles.depth"]));
    });
    add("Capillary to sensor cutout (w)", f.capillary, f.cutout, ["sensor.w"]);
    f.sensorHoles.forEach((h, j) => add(`Capillary to ${sh(j)}`, f.capillary, h, ["sensor.holes.extraDepth", "sensor.holes.cornerOffset", "sensor.holes.angle"]));
    f.endHoles.forEach((h, j) => add(`Capillary to ${eh(j)}`, f.capillary, h, ["endHoles.dz", "endHoles.dy"]));
    f.engraving.forEach((e) => add("Engraving to sensor cutout", e, f.cutout, ["engraving.baseline", "engraving.size"]));
    return out;
  }

  return { build, features, checks, defaultConnector, uploadedConnector, profileSolid, holeVoid, capillarySolid, inletSolids, sensorCutout, wavePath };
}

// ---------------------------------------------------------------- allowed ranges for an error
// For every parameter named by an error: the range it can take, the other parameters held as they
// are, so that no error involving this parameter remains. Each limit names the rule that sets it.
const SIGNED = new Set(["capillary.offset", "sensor.offset", "sensor.holes.cornerOffset", "sensor.holes.extraDepth"]);
const ANGLES = { "sensor.draftSide": [0, 89.9], "sensor.draftTB": [0, 89.9], "sensor.holes.angle": [0.05, 179.95] };
const ZERO_OK = new Set(["capillary.a", "sensor.draftSide", "sensor.draftTB", "vary.transition.a", "vary.transition.start"]);
const getAt = (Q, path) => path.split(".").reduce((o, k) => o?.[k], Q);
function setAt(Q, path, v) {
  if (path === "$thickness") { Q.sensor.depth = (v - Q.capillary.d - 2 * Q.sensor.w) / 2; return; }
  const ks = path.split("."), last = ks.pop();
  ks.reduce((o, k) => o[k], Q)[last] = v;
}
function blockersFor(Q, ctx, path, inlet, about) {
  try {
    return validate(Q, derive(Q), ctx).errors.filter((e) => e.paths.includes(path) && (inlet === undefined || ((e.inlet === inlet || e.inlets?.includes(inlet)) && e.about === about)));
  } catch (e) { return [{ rule: "a valid value" }]; }
}
function scan(test, v0, dom, seen = new Set()) {
  // dom: { min, max, signed, linear }
  const pts = new Set([v0]);
  const nl = dom.coarse ? 72 : 360, ng = dom.coarse ? 70 : 240;
  if (dom.linear) { for (let k = 0; k <= nl; k++) pts.add(dom.min + ((dom.max - dom.min) * k) / nl); }
  else {
    const top = Math.max(2000, 50 * Math.abs(v0));
    for (let k = 0; k <= ng; k++) { const v = 1e-3 * Math.pow(top / 1e-3, k / ng); pts.add(v); if (dom.signed) pts.add(-v); }
    if (dom.signed || dom.zero) pts.add(0);
  }
  const xs = [...pts].filter((v) => Number.isFinite(v) && v >= dom.min && v <= dom.max).sort((a, b) => a - b);
  const ok = xs.map((v) => { const b = test(v); for (const e of b) seen.add(e.key || e.rule); return b.length === 0; });
  const ivs = [];
  for (let i = 0; i < xs.length; i++) if (ok[i]) { if (!ivs.length || !ok[i - 1]) ivs.push([i, i]); else ivs[ivs.length - 1][1] = i; }
  if (!ivs.length) return null;
  const dist = ([a, b]) => (v0 < xs[a] ? xs[a] - v0 : v0 > xs[b] ? v0 - xs[b] : 0);
  const [ia, ib] = ivs.reduce((best, iv) => (dist(iv) < dist(best) ? iv : best));
  const edge = (bad, good) => { let x0 = bad, x1 = good; for (let k = 0; k < (dom.coarse ? 22 : 50); k++) { const m = (x0 + x1) / 2; if (test(m).length) x0 = m; else x1 = m; } return [x1, x0]; };
  const r = { lo: xs[ia], hi: xs[ib], loRule: null, hiRule: null, loOpen: false, others: ivs.length > 1 };
  if (ia > 0) { const [g, b] = edge(xs[ia - 1], xs[ia]); r.lo = g; r.loRule = test(b)[0]?.key; }
  else { r.lo = dom.min; r.loOpen = !dom.zero && !dom.linear && !dom.signed; if (dom.signed) r.lo = -Infinity; }
  if (ib < xs.length - 1) { const [g, b] = edge(xs[ib + 1], xs[ib]); r.hi = g; r.hiRule = test(b)[0]?.key; }
  else r.hi = dom.linear ? dom.max : Infinity;
  return r;
}

export function errorRanges(P, ctx, error) {
  const out = [], coarse = !isPlain(P); // the numeric centre-line checks are slower: fewer trial values
  for (const path of error.paths || []) {
    if (path === "$connector" || path === "sensor.depth") continue;
    const Q = JSON.parse(JSON.stringify(P));
    if (path === "$inlets") {
      const idxs = error.inlets || (error.inlet !== undefined ? [error.inlet] : []);
      for (const i of idxs) {
        if (i < 0 || !Q.inlets.list[i]) continue;
        const it0 = { ...Q.inlets.list[i] }, res = { path, kind: "inlet", inlet: i, crest0: it0.crest, dia0: it0.dia };
        if (error.about === "crest") {
          const okK = [];
          for (let k = -60; k <= 60; k++) {
            if (Q.inlets.mode === "pairs" && k < 0) continue;
            Q.inlets.list[i] = { ...it0, crest: k };
            if (!blockersFor(Q, ctx, path, i, "crest").length) okK.push(k);
          }
          res.crest = okK.length ? { lo: Math.min(...okK), hi: Math.max(...okK) } : null;
          if (res.crest) { Q.inlets.list[i] = { ...it0, crest: res.crest.hi + 1 }; res.crest.rule = blockersFor(Q, ctx, path, i, "crest")[0]?.key; }
        } else {
          res.dia = scan((v) => { Q.inlets.list[i] = { ...it0, dia: v }; return blockersFor(Q, ctx, path, i, "dia"); }, it0.dia, { min: 0, max: Infinity, coarse });
        }
        Q.inlets.list[i] = { ...it0 };
        out.push(res);
      }
      continue;
    }
    const v0 = path === "$thickness" ? derive(Q).T : getAt(Q, path);
    if (path.endsWith(".thread") && v0 === "custom") {
      // free diameter: a numeric range for the diameter
      const dp = path.replace(/thread$/, "dia"), d0 = getAt(Q, dp);
      const r = scan((v) => { setAt(Q, dp, v); return blockersFor(Q, ctx, path); }, d0, { min: 0, max: Infinity, coarse });
      setAt(Q, dp, d0);
      out.push(r ? { path, kind: "len", cur: d0, sub: "diameter", ...r } : { path, kind: "none", cur: d0, rules: [] });
      continue;
    }
    if (path.endsWith(".thread")) {
      const allowed = [];
      for (const k of Object.keys(THREADS)) { setAt(Q, path, k); setAt(Q, path.replace(/thread$/, "dia"), THREADS[k]); if (!blockersFor(Q, ctx, path).length) allowed.push(k); }
      out.push({ path, kind: "thread", allowed, cur: v0 });
      continue;
    }
    if (typeof v0 === "boolean") {
      setAt(Q, path, !v0);
      const rest = blockersFor(Q, ctx, path);
      out.push({ path, kind: "bool", cur: v0, fixes: !rest.length, rule: rest[0]?.key });
      continue;
    }
    if (typeof v0 !== "number") continue;
    const ang = ANGLES[path];
    const dom = { ...(ang ? { min: ang[0], max: ang[1], linear: true } : SIGNED.has(path) ? { min: -Infinity, max: Infinity, signed: true } : { min: 0, max: Infinity, zero: ZERO_OK.has(path) }), coarse };
    const seen = new Set();
    const r = scan((v) => { setAt(Q, path, v); return blockersFor(Q, ctx, path); }, v0, dom, seen);
    setAt(Q, path, v0);
    if (!r) {
      // no single value satisfies all rules: show what each rule needs on its own
      const parts = [];
      for (const key of seen) {
        const q = scan((v) => { setAt(Q, path, v); return blockersFor(Q, ctx, path).filter((e) => (e.key || e.rule) === key); }, v0, dom);
        if (q) parts.push({ rule: key, ...q });
      }
      setAt(Q, path, v0);
      out.push({ path, kind: "none", cur: v0, rules: [...seen], parts });
    }
    else out.push({ path, kind: ang ? "angle" : "len", cur: v0, ...r });
  }
  return out;
}
