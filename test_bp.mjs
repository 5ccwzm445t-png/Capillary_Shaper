import opencascade from "../node_modules/replicad-opencascadejs/dist/replicad_single.js";
import * as R from "replicad";
import fs from "fs";
import { jsPDF } from "jspdf";
import { defaults, makeBuilder, validate } from "../src/model.js";
import { makeBlueprint, sheetToSVG, sheetsToPDF } from "../src/blueprint.js";
import { paramRows, blueprintNotes, makeReport, VERSION } from "../src/report.js";
const OC = await opencascade({ wasmBinary: fs.readFileSync("node_modules/replicad-opencascadejs/dist/replicad_single.wasm") });
R.setOC(OC);
const fb = fs.readFileSync("node_modules/@fontsource/open-sans/files/open-sans-latin-400-normal.woff");
await R.loadFont(fb.buffer.slice(fb.byteOffset, fb.byteOffset + fb.byteLength));
const B = makeBuilder(R);
const P = defaults(); if (process.argv[2] === "in") P.units = "in";
if (process.argv[2] === "user") { P.body.length = 70; P.body.height = 25; Object.assign(P.capillary, { d: 5, p: 7, a: 0.5 }); Object.assign(P.sensor, { w: 1, depth: 8.5, floorW: 25, floorH: 15, draftSide: 20, draftTB: 20 }); P.sensor.holes.thread = "M5"; P.sensor.holes.on = [false, false, true, true]; P.endHoles.thread = "M3"; P.inlets.mainDia = 3; P.inlets.lowerHeight = 4; P.inlets.mode = "single"; P.inlets.list = [{ crest: -3, dia: 1 }, { crest: 4, dia: 2 }, { crest: -2, dia: 1.5 }]; P.engraving.size = 2; }
if (process.argv[2] === "nosensor") { P.sensor.enabled = false; P.body.length = 60; P.capillary.p = 6; P.capillary.a = 1.5; P.capillary.d = 1; }
if (process.argv[2] === "var") { P.body.length = 140; P.inlets.list = [{crest:2,dia:0.8},{crest:5,dia:1.2}]; P.sensor.centered=false; P.sensor.offset=1.5; }
const built = B.build(P, { fontReady: true });
const D = built.D, checks = B.checks(P, built), validation = validate(P, D);
const vol = R.measureVolume(built.shape), bb = built.shape.boundingBox;
const ctx = { date: "2026-12-15", volume: vol, bbox: [bb.width, bb.height, bb.depth], checks, validation, files: [D.fileBase + ".step", D.fileBase + ".stl", D.fileBase + "_blueprint.pdf", D.fileBase + "_report.txt"] };
globalThis.__bplog = (m) => console.log('>>', m);
const meta = { log: (m) => console.log('>>', m), label: D.label, date: ctx.date, version: VERSION, units: P.units, volumeTxt: vol.toFixed(1) + " mm³", paramRows: paramRows(P, D), notes: blueprintNotes(P, D, ctx) };
const t = Date.now();
const sheets = makeBlueprint(R, B, built, P, meta, { fontReady: true });
console.log("blueprint ms", Date.now() - t);
sheets.forEach((S, i) => fs.writeFileSync(`/tmp/sheet${i + 1}.svg`, sheetToSVG(S)));
const doc = sheetsToPDF(jsPDF, sheets, meta);
fs.writeFileSync(process.argv[3] || "/tmp/blueprint.pdf", Buffer.from(doc.output("arraybuffer")));
fs.writeFileSync("/tmp/report.txt", makeReport(P, D, ctx));
console.log("done");
