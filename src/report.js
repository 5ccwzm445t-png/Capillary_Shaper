// Capillary Shaper – parameter table, notes and the check report (English)
import { defaults, holeDia, inletCrests, inletDiaFor, INCH } from "./model.js";
import { fmtLen } from "./blueprint.js";

export const VERSION = "1.3";
export const STL_SETTINGS = { tolerance: 0.001, angularTolerance: 0.05 };

const flat = (o, pre = "") => Object.entries(o).flatMap(([k, v]) =>
  v && typeof v === "object" && !Array.isArray(v) ? flat(v, pre + k + ".") : [[pre + k, v]]);

export function paramRows(P, D) {
  const U = P.units, F = (v) => fmtLen(v, U) + (U === "in" ? " in" : " mm");
  const A = (v) => `${+v.toFixed(3)}°`;
  const on = (arr) => `${arr.filter(Boolean).length} of ${arr.length}`;
  const r = [
    ["Body", "Length", F(P.body.length)], ["Body", "Height", F(P.body.height)], ["Body", "Thickness (= d + 2w + 2·depth)", F(D.T)],
    ["Capillary", "Diameter d", F(P.capillary.d)], ["Capillary", "Period p", F(P.capillary.p)], ["Capillary", "Amplitude a", F(P.capillary.a)],
    ["Capillary", "Arc radius (derived)", isFinite(D.R) ? F(D.R) : "straight"],
    ["Capillary", "Mean line vs. body centre", P.capillary.centered ? "centred" : F(P.capillary.offset)],
    ["Sensor cutout", "Enabled", P.sensor.enabled ? "yes" : "no"],
  ];
  if (P.sensor.enabled) r.push(
    ["Sensor cutout", "Wall w", F(P.sensor.w)], ["Sensor cutout", "Depth", F(P.sensor.depth)],
    ["Sensor cutout", "Floor width × height", `${fmtLen(P.sensor.floorW, U)} × ${fmtLen(P.sensor.floorH, U)}`],
    ["Sensor cutout", "Draft sides / top-bottom", `${A(P.sensor.draftSide)} / ${A(P.sensor.draftTB)}`],
    ["Sensor cutout", "Position vs. body centre", P.sensor.centered ? "centred" : F(P.sensor.offset)],
    ["Sensor holes", "Thread, holes on", `${P.sensor.holes.thread} (Ø${fmtLen(holeDia(P.sensor.holes), U)}), ${on(P.sensor.holes.on)}`],
    ["Sensor holes", "Angle, axis offset, spacing", `${A(P.sensor.holes.angle)}, ${fmtLen(P.sensor.holes.axisX, U)}, ${fmtLen(P.sensor.holes.spacing, U)}`],
    ["Sensor holes", "Depth along axis", F(P.sensor.holes.depth)],
  );
  const E = P.endHoles;
  r.push(["End-face holes", "Thread, holes on", `${E.thread} (Ø${fmtLen(holeDia(E), U)}), ${on(E.on)}`],
    ["End-face holes", "Depth, vent pocket", `${fmtLen(E.depth, U)}, ${fmtLen(E.vent, U)}`],
    ["End-face holes", "Offset from outlet y / z", `±${fmtLen(E.dy, U)} / ±${fmtLen(E.dz, U)}`]);
  const C = P.connector;
  if (C.source === "default") r.push(["Connector", "Diameter × height", `${fmtLen(C.dia, U)} × ${fmtLen(C.height, U)}`],
    ["Connector", "Port cone (bottom → top)", `Ø${fmtLen(P.inlets.mainDia, U)} → Ø${fmtLen(P.inlets.mainDia + C.portWiden, U)}`],
    ["Connector holes", "Thread, holes on", `${C.holes.thread} (Ø${fmtLen(holeDia(C.holes), U)}), ${on(C.holes.on)}`],
    ["Connector holes", "Depth, pitch", `${fmtLen(C.holes.depth, U)}, ${fmtLen(C.holes.pitch, U)}`]);
  else r.push(["Connector", "Source", "uploaded STEP"]);
  const I = P.inlets;
  r.push(["Gas inlets", "Main inlet Ø", F(I.mainDia)], ["Gas inlets", "Mode", I.mode === "pairs" ? "symmetric pairs" : "single"],
    ["Gas inlets", "Crests (Ø)", inletCrests(P).map((k) => `${k} (${fmtLen(inletDiaFor(P, k), U)})`).join(", ") || "none"],
    ["Gas inlets", "Routing", I.path ? "uploaded template" : `upper bend ${fmtLen(I.upperDepth, U)}, lower ${fmtLen(I.lowerHeight, U)}`],
    ["Gas inlets", "Bend radius", F(I.bendR)]);
  r.push(["Engraving", "Text", P.engraving.enabled ? D.label : "off"]);
  return r;
}

export function changedFromUrmodell(P) {
  const d = new Map(flat(defaults())), out = [];
  for (const [k, v] of flat(P)) {
    if (k === "units") continue;
    const o = d.get(k);
    if (JSON.stringify(o) !== JSON.stringify(v)) out.push(`${k}: ${JSON.stringify(o)} → ${JSON.stringify(v)}`);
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
  line(`  Capillary outlet height above bottom: ${F(D.zOut + P.body.height / 2)}`);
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
  for (const [g, n, v] of paramRows(P, D)) line(`  ${(g + " – " + n).padEnd(52)} ${v}`);
  line("");
  const ch = changedFromUrmodell(P);
  line(`CHANGES FROM THE BASE MODEL (${ch.length})`);
  if (!ch.length) line("  none – geometry equals the Base Model (except sensor holes: M4 ISO tap drill Ø3.3 instead of Ø3.5)");
  for (const c of ch) line(`  ${c}`);
  return L.join("\n");
}

export function blueprintNotes(P, D, ctx) {
  const n = [
    "Use the STEP file for Formlabs PreForm (exact geometry).",
    `Thickness rule: T = d + 2·w + 2·depth = ${fmtLen(D.T, P.units)}.`,
    `Capillary passes through both end faces; wave of tangent arcs.`,
    `Every blind screw hole has a vent pocket (virtual-leak vent).`,
    `Thread holes: ISO 2306 tap drill (metric) / ASME B1.1 tap drill (unified).`,
    `No tolerances specified.`,
    `Volume ${ctx.volume.toFixed(2)} mm³.`,
  ];
  const worst = [...ctx.checks].sort((a, b) => a.d - b.d)[0];
  if (worst) n.push(`Thinnest internal wall: ${fmtLen(worst.d, P.units)} (${worst.name}).`);
  for (const e of ctx.validation.errors) n.push("ERROR: " + e.msg);
  for (const w of ctx.validation.warnings) n.push("Warning: " + w.msg);
  return n;
}
