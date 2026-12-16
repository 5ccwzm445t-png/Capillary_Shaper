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
export const holeDia = (h) => (h.thread === "custom" ? h.dia : THREADS[h.thread]);

// ---------------------------------------------------------------- defaults = Base Model
export function defaults() {
  return {
    units: "mm",
    body: { length: 100, height: 30 },
    capillary: { d: 2, p: 10, a: 0.5, centered: false, offset: -1.0 },
    sensor: {
      enabled: true, w: 0.5, depth: 6, floorW: 20.6, floorH: 15.6,
      draftSide: 5, draftTB: 5, centered: true, offset: 0,
      holes: { thread: "M4", dia: 3.3, axisX: 8.3, angle: 45, spacing: 8, depth: 8.1317, on: [true, true, true, true] },
    },
    endHoles: {
      thread: "M2", dia: 1.6, depth: 10, dy: 3.5, dz: 6, vent: 1.0,
      // order: [x-, x+] × [z+ y-, z+ y+, z- y-, z- y+]
      on: [true, true, true, true, true, true, true, true],
    },
    connector: {
      source: "default", dia: 16.6, height: 10, chamfer: 0.2, portWiden: 1.0, portChamfer: 0.2,
      holes: { thread: "M3", dia: 2.5, depth: 9, pitch: 8, chamfer: 0.2, vent: 1.0, on: [true, true, true, true] },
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
  const T = c.d + 2 * s.w + 2 * s.depth; // thickness rule agreed in step 4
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
  const zOut = waveZ(b.length / 2);
  const zs = s.centered ? 0 : s.offset;
  const label = makeLabel(P);
  return { T, zm, R, waveZ, zOut, zs, yFloor: c.d / 2 + s.w, label, fileBase: label.replace(/ /g, "_") };
}

export function makeLabel(P) {
  const c = P.capillary, imp = P.units === "in";
  const f = (v) => (imp ? fmt(v / INCH, 4) : fmt(v, 3));
  let t = `p${f(c.p)} d${f(c.d)} a${f(c.a)}`;
  if (P.sensor.enabled) t += ` w${f(P.sensor.w)}`;
  if (imp) t += " in";
  return t;
}

// ---------------------------------------------------------------- validation
// Each message names the parameters that can fix it (paths as in params.js; "$inlets" = inlet list, "$thickness" = T).
export function validate(P, D) {
  const E = [], W = [];
  const err = (msg, ...paths) => E.push({ msg, paths }), warn = (msg, ...paths) => W.push({ msg, paths });
  const c = P.capillary, b = P.body, s = P.sensor, L = b.length, H = b.height;
  const pos = (v, n, p) => { if (!(v > 0)) err(`${n} must be greater than 0.`, p); };
  pos(L, "Body length", "body.length"); pos(H, "Body height", "body.height"); pos(c.d, "Capillary diameter", "capillary.d"); pos(c.p, "Period", "capillary.p");
  if (c.a < 0) err("Amplitude cannot be negative.", "capillary.a");
  if (s.depth < 0) err("Sensor cutout depth cannot be negative: the thickness is too small for d + 2·w.", "$thickness", "sensor.depth");
  if (s.w <= 0) err("Wall thickness w must be greater than 0.", "sensor.w");
  if (c.a > 0 && D.R <= c.d / 2) err(`Wave bend radius ${fmt(D.R, 3)} mm is smaller than the capillary radius: the capillary would intersect itself. Increase the period or reduce the amplitude.`, "capillary.a", "capillary.p", "capillary.d");
  if (Math.abs(D.zm) + c.a + c.d / 2 >= H / 2) err("The capillary does not fit inside the body height.", "body.height", c.centered ? "capillary.centered" : "capillary.offset", "capillary.a");
  if (s.enabled) {
    const open = (v, dr) => v / 2 + s.depth * Math.tan((dr * Math.PI) / 180);
    if (open(s.floorW, s.draftSide) >= L / 2) err("Sensor cutout is wider than the body.", "sensor.floorW", "sensor.draftSide", "body.length");
    if (Math.abs(D.zs) + open(s.floorH, s.draftTB) >= H / 2) err("Sensor cutout does not fit inside the body height.", "sensor.floorH", "sensor.draftTB", s.centered ? "sensor.centered" : "sensor.offset", "body.height");
  }
  const crests = inletCrests(P);
  for (const k of crests) {
    const xc = k * c.p;
    if (Math.abs(xc) + P.inlets.bendR >= L / 2) err(`Gas inlet at crest ${k} lies outside the body (x = ${fmt(xc, 3)} mm).`, "$inlets", "body.length", "capillary.p");
  }
  const zU = H / 2 - P.inlets.upperDepth, zL = D.zm + c.a + P.inlets.lowerHeight;
  if (crests.length && !P.inlets.path && zL >= zU) err("Gas inlet lower bend is above the upper bend. Reduce the lower bend height or the upper bend depth.", "inlets.lowerHeight", "inlets.upperDepth");
  if (crests.length && P.inlets.lowerHeight <= P.inlets.bendR) warn("Gas inlet lower bend is very close to the capillary.", "inlets.lowerHeight", "inlets.bendR");
  if (P.inlets.upperDepth <= P.inlets.bendR * 0.5) warn("Gas inlet upper bend is very close to the top face.", "inlets.upperDepth", "inlets.bendR");
  if (P.inlets.mainDia <= 0) err("Main inlet diameter must be greater than 0.", "inlets.mainDia");
  for (const it of P.inlets.list) if (!(it.dia > 0)) err(`Gas inlet at crest ${it.crest} needs a diameter greater than 0.`, "$inlets");
  const dEnd = holeDia(P.endHoles);
  if (Math.abs(D.zOut) + P.endHoles.dz + dEnd / 2 >= H / 2) err("End-face holes do not fit inside the body height.", "endHoles.dz", "endHoles.thread", "body.height");
  if (P.endHoles.dy + dEnd / 2 >= D.T / 2) err("End-face holes do not fit inside the body thickness.", "endHoles.dy", "endHoles.thread", "$thickness");
  if (P.endHoles.depth >= L / 2) err("End-face hole depth exceeds half the body length.", "endHoles.depth", "body.length");
  if (c.d < 0.5) warn("Capillary diameter below 0.5 mm: below the minimum hole size Formlabs recommends for Form 4.", "capillary.d");
  if (s.enabled && s.w < 0.3) warn("Wall thickness w is below 0.3 mm: risk of breakthrough during printing.", "sensor.w");
  return { errors: E, warnings: W };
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
  const xc = k * c.p, zCap = D.zm + c.a;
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

  function wavePath(P, D) {
    const c = P.capillary, half = P.body.length / 2 + 2;
    if (c.a <= 0) return null;
    const n = Math.ceil(half / c.p);
    const x0 = -n * c.p, R0 = D.R;
    const zc = D.zm + c.a, zt = D.zm - c.a;
    let pen = draw([x0, zc]);
    const arcPt = (cx, cz, ang) => [cx + R0 * Math.cos(ang), cz + R0 * Math.sin(ang)];
    for (let i = 0; i < 2 * n; i++) {
      const x = x0 + i * c.p;
      // crest -> inflection (circle below crest)
      const c1 = [x, zc - R0];
      const aI = Math.atan2(D.zm - c1[1], c.p / 4);
      pen = pen.threePointsArcTo([x + c.p / 4, D.zm], arcPt(c1[0], c1[1], (Math.PI / 2 + aI) / 2));
      // inflection -> trough (circle above trough)
      const c2 = [x + c.p / 2, zt + R0];
      const aI2 = Math.atan2(D.zm - c2[1], -c.p / 4);
      pen = pen.threePointsArcTo([x + c.p / 2, zt], arcPt(c2[0], c2[1], (-Math.PI / 2 + aI2) / 2));
      // trough -> inflection
      const aI3 = Math.atan2(D.zm - c2[1], c.p / 4);
      pen = pen.threePointsArcTo([x + (3 * c.p) / 4, D.zm], arcPt(c2[0], c2[1], (-Math.PI / 2 + aI3) / 2));
      // inflection -> crest
      const c3 = [x + c.p, zc - R0];
      const aI4 = Math.atan2(D.zm - c3[1], -c.p / 4);
      pen = pen.threePointsArcTo([x + c.p, zc], arcPt(c3[0], c3[1], (Math.PI / 2 + aI4) / 2));
    }
    return pen.done();
  }

  function capillarySolid(P, D) {
    const c = P.capillary, half = P.body.length / 2 + 2;
    if (c.a <= 0) return cyl(c.d / 2, 2 * half, [-half, 0, D.zm], [1, 0, 0]);
    return sweepCircle(wavePath(P, D), c.d / 2);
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
    const r = holeDia(H) / 2, ang = (H.angle * Math.PI) / 180;
    const zz = [D.zs + H.spacing / 2, D.zs - H.spacing / 2];
    let i = 0;
    for (const sx of [-1, 1]) for (const z of zz) {
      if (H.on[i++]) {
        const dir = [sx * Math.cos(ang), Math.sin(ang), 0];
        const face = [sx * (H.axisX + (D.T / 2) / Math.tan(ang)), D.T / 2, z];
        const start = [face[0] - dir[0] * H.depth, face[1] - dir[1] * H.depth, z];
        out.push(cyl(r, H.depth + 2 * r + 1, start, dir));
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
      const z = D.zOut + sz * E.dz, y = sy * E.dy;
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

  // features: named solids, used for explanation animations and the viewer
  function features(P, opts = {}) {
    const D = derive(P), L = P.body.length, Hh = P.body.height;
    const f = {};
    f.body = box(-L / 2, -D.T / 2, -Hh / 2, L / 2, D.T / 2, Hh / 2);
    if (opts.connector) { f.connector = opts.connector.solid; f.connectorVoids = opts.connector.voids || []; }
    else { const c = defaultConnector(P); f.connector = c.solid; f.connectorVoids = c.voids; }
    f.capillary = capillarySolid(P, D);
    f.inlets = inletSolids(P, D, { uploadedConnector: !!opts.connector });
    f.cutout = P.sensor.enabled ? sensorCutout(P, D) : null;
    f.sensorHoles = sensorHoles(P, D);
    f.endHoles = endHoles(P, D);
    f.engraving = engraving(P, D, opts.fontReady, opts.labelOverride);
    return { D, f };
  }

  function build(P, opts = {}) {
    const { D, f } = features(P, opts);
    let s = f.body.fuse(f.connector);
    if (opts.clip) s = s.intersect(R.makeBox(opts.clip[0], opts.clip[1])); // sections: clip before cutting voids (robust)
    const cuts = [f.capillary, ...f.inlets, f.cutout, ...f.sensorHoles, ...f.endHoles, ...f.connectorVoids, ...(opts.deferEngraving ? [] : f.engraving)].filter(Boolean);
    for (const v of cuts) s = s.cut(v);
    return { shape: s, D, f };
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
      f.sensorHoles.forEach((h, j) => add(`Gas inlet (crest ${crests[i]}) to ${sh(j)}`, s, h, ["$inlets", "sensor.holes.axisX"]));
      f.endHoles.forEach((h, j) => add(`Gas inlet (crest ${crests[i]}) to ${eh(j)}`, s, h, ["$inlets", "endHoles.depth"]));
    });
    add("Capillary to sensor cutout (w)", f.capillary, f.cutout, ["sensor.w"]);
    f.sensorHoles.forEach((h, j) => add(`Capillary to ${sh(j)}`, f.capillary, h, ["sensor.holes.axisX", "sensor.holes.depth"]));
    f.endHoles.forEach((h, j) => add(`Capillary to ${eh(j)}`, f.capillary, h, ["endHoles.dz", "endHoles.dy"]));
    f.engraving.forEach((e) => add("Engraving to sensor cutout", e, f.cutout, ["engraving.baseline", "engraving.size"]));
    return out;
  }

  return { build, features, checks, defaultConnector, capillarySolid, inletSolids, sensorCutout, wavePath };
}
