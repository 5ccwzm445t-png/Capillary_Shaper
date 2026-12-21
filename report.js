// Capillary Shaper – parameter table, notes and the check report (English)
import { defaults, holeDia, inletCrests, inletDiaFor, INCH, sensorHoleGeom } from "./model.js";
import { fmtLen } from "./blueprint.js";

export const VERSION = "1.8";
export const STL_SETTINGS = { tolerance: 0.001, angularTolerance: 0.05 };

const holeDiaOf = (h) => holeDia(h);
// a hole size as text: thread with its tap drill, or a free diameter
export const sizeTxt = (h, U) => (h.thread === "custom" ? `free Ø${fmtLen(h.dia, U)}` : `${h.thread} (tap drill Ø${fmtLen(holeDia(h), U)})`);
const flatAll = (o, pre = "") => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" ? flatAll(v, pre + k + ".") : [[pre + k, v]]));
const flat = (o, pre = "") => Object.entries(o).flatMap(([k, v]) =>
  v && typeof v === "object" && !Array.isArray(v) ? flat(v, pre + k + ".") : [[pre + k, v]]);

export const profileTxt = (P) => {
  const c = P.capillary;
  return ({ arcs: "tangent arcs", sine: "sine", power: `sine power, exponent n = ${+(+c.n).toFixed(4)}`, formula: `formula z(s) = ${c.formula}` })[c.profile || "arcs"];
};
export function paramRows(P, D, con = null) {
  const U = P.units, F = (v) => fmtLen(v, U) + (U === "in" ? " in" : " mm");
  const A = (v) => `${+v.toFixed(3)}°`;
  const on = (arr) => `${arr.filter(Boolean).length} of ${arr.length}`;
  const r = [
    ["Body", "Length", F(P.body.length) + (P.body.wholePeriods ? ` (${P.body.periods} whole periods, ends ${P.body.periods % 2 ? "in valleys" : "on crests"})` : "")], ["Body", "Height", F(P.body.height)], ["Body", "Thickness (= d + 2w + 2·depth)", F(D.T)],
    ["Capillary", "Diameter d", F(P.capillary.d)], ["Capillary", "Period p", F(P.capillary.p)], ["Capillary", "Amplitude a", F(P.capillary.a)],
    ["Capillary", "Centre-line profile", profileTxt(P)],
    ["Capillary", "Arc radius (derived)", isFinite(D.R) ? F(D.R) : D.plain ? "straight" : "not constant"],
    ["Capillary", "Mean line vs. body centre", P.capillary.centered ? "centred" : F(P.capillary.offset)],
    ["Sensor cutout", "Enabled", P.sensor.enabled ? "yes" : "no"],
  ];
  // changes along the length (s from the left end, seen from the sensor side)
  const V = P.vary || { mode: "const" }, L = P.body.length;
  if (V.mode !== "const") {
    const G = "Along the length", f = (v) => fmtLen(v, U), lab = { transition: "smooth transition", segments: "segments", points: "values at points", formulas: "formulas" }[V.mode];
    r.splice(6, 0, [G, "Change of d, p, a", `${lab} (s from the left end, sensor side)`]);
    const add = [];
    if (V.mode === "transition") { const t = V.transition; add.push([G, `Transition s ${f(t.start)} to ${f(t.start + t.length)}`, `to d ${f(t.d)}, p ${f(t.p)}, a ${f(t.a)}`]); }
    if (V.mode === "segments") V.segments.forEach((g, i) => add.push([G, `Segment ${i + 1}: s ${f(g.from)} to ${f(g.to)}`, `d ${f(g.d)}, p ${f(g.p)}, a ${f(g.a)}`]));
    if (V.mode === "points") V.points.forEach((g) => add.push([G, `At s ${f(g.s)}`, `d ${f(g.d)}, p ${f(g.p)}, a ${f(g.a)}`]));
    if (V.mode === "formulas") for (const q of ["d", "p", "a"]) add.push([G, `${q}(s)`, V.formulas[q] ? V.formulas[q] : "constant"]);
    if (!D.cap.broken) for (const fr of [0, 0.25, 0.5, 0.75, 1]) {
      const x = L / 2 - fr * L;
      const pv = P.capillary.profile === "formula" ? "–" : f(D.cap.pAt(x));
      add.push([G, `Resulting at s ${f(fr * L)}`, `d ${f(D.cap.dAt(x))}, p ${pv}, a ${P.capillary.profile === "formula" ? "–" : f(D.cap.aAt(x))}`]);
    }
    r.splice(7, 0, ...add);
  }
  if (P.sensor.enabled) r.push(
    ["Sensor cutout", "Wall w", F(P.sensor.w)], ["Sensor cutout", "Depth", F(P.sensor.depth)],
    ["Sensor cutout", "Floor width × height", `${fmtLen(P.sensor.floorW, U)} × ${fmtLen(P.sensor.floorH, U)}`],
    ["Sensor cutout", "Draft sides / top-bottom", `${A(P.sensor.draftSide)} / ${A(P.sensor.draftTB)}`],
    ["Sensor cutout", "Position vs. body centre", P.sensor.centered ? "centred" : F(P.sensor.offset)],
    ["Sensor holes", "Size, holes on", `${sizeTxt(P.sensor.holes, U)}, ${on(P.sensor.holes.on)}`],
    ["Sensor holes", "Angle, vertical spacing", `${A(P.sensor.holes.angle)}, ${fmtLen(P.sensor.holes.spacing, U)}`],
    ["Sensor holes", "Axis offset from floor corner, extra depth", `${F(P.sensor.holes.cornerOffset)}, ${F(P.sensor.holes.extraDepth)}`],
    ["Sensor holes", "Depth along axis (derived)", F(sensorHoleGeom(P, D).depth)],
  );
  const E = P.endHoles;
  r.push(["End-face holes", "Thread, holes on", `${sizeTxt(E, U)}, ${on(E.on)}`],
    ["End-face holes", "Depth, vent pocket", `${fmtLen(E.depth, U)}, ${fmtLen(E.vent, U)}`],
    ["End-face holes", "Offset from outlet y / z", `±${fmtLen(E.dy, U)} / ±${fmtLen(E.dz, U)}`]);
  const C = P.connector;
  if (C.source === "default") r.push(["Connector", "Type", "LNF type (Base Model)"], ["Connector", "Diameter × height", `${fmtLen(C.dia, U)} × ${fmtLen(C.height, U)}`],
    ["Connector", "Port cone (bottom → top)", `Ø${fmtLen(P.inlets.mainDia, U)} → Ø${fmtLen(P.inlets.mainDia + C.portWiden, U)}`],
    ["Connector holes", "Thread, holes on", `${sizeTxt(C.holes, U)}, ${on(C.holes.on)}`],
    ["Connector holes", "Depth, pitch", `${fmtLen(C.holes.depth, U)}, ${fmtLen(C.holes.pitch, U)}`]);
  else {
    r.push(["Connector", "Type", C.source === "kf" ? "KF type (built-in model)" : `own STEP file${con?.name ? " (" + con.name + ")" : ""}`]);
    const up = C.upload, rec = con?.rec;
    if (up && rec?.mode === "param") {
      up.outer.forEach((v, k) => r.push(["Connector", up.outer.length > 1 ? `Outer section ${k + 1}: Ø × straight height` : "Outer Ø × straight height", `${fmtLen(v.dia, U)} × ${fmtLen(v.h, U)}`]));
      up.bore.forEach((v, k) => r.push(["Connector", up.bore.length > 1 ? `Bore ${k + 1} (from top) Ø` : "Bore Ø", F(v.dia)]));
      if (up.holes) r.push(["Connector holes", "Thread, holes on, depth", `${sizeTxt(up.holes, U)}, ${on(up.holes.on)}, ${fmtLen(up.holes.depth, U)}`]);
      else r.push(["Connector holes", "Screw holes", "none in the uploaded connector"]);
    } else if (rec) r.push(["Connector", "Shape", `used as uploaded (${rec.reason || "not editable"})`]);
  }
  const I = P.inlets;
  r.push(["Gas inlets", "Main inlet Ø", F(I.mainDia)], ["Gas inlets", "Mode", I.mode === "pairs" ? "symmetric pairs" : "single"],
    ["Gas inlets", "Crests (Ø)", inletCrests(P).map((k) => `${k} (${fmtLen(inletDiaFor(P, k), U)})`).join(", ") || "none"],
    ["Gas inlets", "Routing", I.path ? "uploaded template" : `upper bend ${fmtLen(I.upperDepth, U)}, lower ${fmtLen(I.lowerHeight, U)}`],
    ["Gas inlets", "Bend radius", F(I.bendR)]);
  r.push(["Engraving", "Text", P.engraving.enabled ? D.label : "off"]);
  return r;
}

export function changedFromUrmodell(P, con = null) {
  const d = new Map(flat(defaults())), out = [];
  for (const [k, v] of flat(P)) {
    if (k === "units" || k.startsWith("connector.upload") || k === "connector.source") continue;
    // settings that are not in use
    const vm = P.vary?.mode || "const";
    if (k.startsWith("vary.") && k !== "vary.mode" && !k.startsWith(`vary.${vm === "transition" ? "transition" : vm}`)) continue;
    if ((k === "capillary.n" && P.capillary.profile !== "power") || (k === "capillary.formula" && P.capillary.profile !== "formula")) continue;
    const o = d.get(k);
    if (JSON.stringify(o) !== JSON.stringify(v)) out.push(`${k}: ${JSON.stringify(o)} → ${JSON.stringify(v)}`);
  }
  if (P.connector.source !== "default") {
    out.push(`connector: Base Model connector (LNF type) → ${P.connector.source === "kf" ? "KF type" : con?.name || "own STEP file"}${con?.rec?.mode === "param" ? " (recognised, editable)" : " (used as uploaded)"}`);
    // edits against the values read from the uploaded file
    const up = P.connector.upload, rec = con?.rec;
    if (up && rec?.mode === "param") {
      const fileVals = new Map(flatAll({ outer: rec.outer.map((s) => ({ dia: 2 * s.r, h: s.z1 - s.z0 })), bore: rec.bore.map((s) => ({ dia: 2 * s.r })) }));
      for (const [k, v] of flatAll({ outer: up.outer, bore: up.bore })) {
        const o = fileVals.get(k);
        if (typeof v === "number" && Math.abs(v - o) > 1e-6) out.push(`connector.upload.${k}: ${+o.toFixed(6)} (file) → ${v}`);
      }
      const h0 = rec.holes[0];
      if (up.holes && h0) {
        if (up.holes.thread !== h0.thread) out.push(`connector.upload.holes.thread: ${h0.thread} (file) → ${up.holes.thread}`);
        if (Math.abs(up.holes.depth - h0.depth) > 1e-6) out.push(`connector.upload.holes.depth: ${+h0.depth.toFixed(6)} (file) → ${up.holes.depth}`);
        up.holes.on.forEach((v, i) => { if (!v) out.push(`connector.upload.holes: ${rec.holes[i].label} switched off (filled)`); });
      }
    }
  }
  return out;
}

export function makeReport(P, D, ctx) {
  const U = P.units, F = (v) => fmtLen(v, U) + (U === "in" ? " in" : " mm");
  const L = [];
  const line = (s = "") => L.push(s);
  line(`CAPILLARY SHAPER – CHECK REPORT`);
  line(`Part label: ${D.label}`);
  line(`Date: ${ctx.date}   Tool version: ${VERSION}   Units shown: ${U === "in" ? "inch" : "mm"}`);
  line("");
  line("IMPORTANT FOR PRINTING");
  line("  Use the STEP file for Formlabs PreForm, not the STL.");
  line("  The STEP file carries the exact geometry. In PreForm, open the .step file and set the import");
  line("  quality to the finest setting. The STL is a triangle approximation for other software.");
  line("");
  line("FILES");
  for (const f of ctx.files) line(`  ${f}`);
  line("");
  line("GEOMETRY");
  line(`  Volume: ${ctx.volume.toFixed(3)} mm³   Bounding box: ${ctx.bbox.map((v) => v.toFixed(3)).join(" × ")} mm`);
  line(`  Body thickness T = d + 2·w + 2·depth = ${F(D.T)}`);
  if (Math.abs(D.zOutAt(1) - D.zOutAt(-1)) < 1e-6) line(`  Capillary outlet height above bottom: ${F(D.zOut + P.body.height / 2)}`);
  else line(`  Capillary outlet height above bottom: left end (s = 0) ${F(D.zOutAt(1) + P.body.height / 2)}, right end ${F(D.zOutAt(-1) + P.body.height / 2)}`);
  if (ctx.stl) line(`  STL: ${ctx.stl.tris.toLocaleString("en")} triangles, max. chordal deviation ${STL_SETTINGS.tolerance} mm, angular ${STL_SETTINGS.angularTolerance} rad, coordinates in mm`);
  line("");
  line("VALIDATION");
  if (!ctx.validation.errors.length && !ctx.validation.warnings.length) line("  No errors, no warnings.");
  for (const e of ctx.validation.errors) line(`  ERROR: ${e.msg}`);
  for (const w of ctx.validation.warnings) line(`  WARNING: ${w.msg}`);
  line("");
  line("MINIMUM WALLS BETWEEN INTERNAL FEATURES (smallest first)");
  for (const c of [...ctx.checks].sort((a, b) => a.d - b.d).slice(0, 12))
    line(`  ${c.level === "ok" ? "ok  " : c.level.toUpperCase()}  ${F(c.d).padStart(10)}  ${c.name}`);
  line("");
  line("PARAMETERS");
  for (const [g, n, v] of paramRows(P, D, ctx.connector)) line(`  ${(g + " – " + n).padEnd(52)} ${v}`);
  line("");
  const ch = changedFromUrmodell(P, ctx.connector);
  line(`CHANGES FROM THE BASE MODEL (${ch.length})`);
  if (!ch.length) line("  none – geometry equals the Base Model (except sensor holes: M4 ISO tap drill Ø3.3 instead of Ø3.5, axis exactly through the floor corner)");
  for (const c of ch) line(`  ${c}`);
  return L.join("\n");
}

export function blueprintNotes(P, D, ctx) {
  const n = [`Volume ${ctx.volume.toFixed(2)} mm³. Thickness rule: T = d + 2·w + 2·depth = ${fmtLen(D.T, P.units)}.`];
  const worst = [...ctx.checks].sort((a, b) => a.d - b.d)[0];
  if (worst) n.push(`Thinnest internal wall: ${fmtLen(worst.d, P.units)} (${worst.name}).`);
  for (const e of ctx.validation.errors) n.push("ERROR: " + e.msg);
  for (const w of ctx.validation.warnings) n.push("Warning: " + w.msg);
  return n;
}
