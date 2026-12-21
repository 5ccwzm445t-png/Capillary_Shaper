import opencascade from "../node_modules/replicad-opencascadejs/dist/replicad_single.js";
import * as R from "replicad";
import fs from "fs";
import { defaults, makeBuilder, derive, validate } from "../src/model.js";
const OC = await opencascade({ wasmBinary: fs.readFileSync("node_modules/replicad-opencascadejs/dist/replicad_single.wasm") });
R.setOC(OC);
const fb = fs.readFileSync("node_modules/@fontsource/open-sans/files/open-sans-latin-400-normal.woff");
await R.loadFont(fb.buffer.slice(fb.byteOffset, fb.byteOffset + fb.byteLength));
const B = makeBuilder(R);
const V = {
  straight: (P) => { P.capillary.a = 0; },
  tightWave: (P) => { P.capillary.p = 7; P.capillary.a = 1; P.capillary.d = 1; },
  longTwoPairs: (P) => { P.body.length = 140; P.inlets.list = [{ crest: 2, dia: 0.8 }, { crest: 5, dia: 1.2 }]; },
  singleInlets: (P) => { P.inlets.mode = "single"; P.inlets.list = [{ crest: -1, dia: 1 }, { crest: 4, dia: 1.3 }]; },
  noSensor: (P) => { P.sensor.enabled = false; P.sensor.depth = 8; },
  centeredOffsetSensor: (P) => { P.capillary.centered = true; P.sensor.centered = false; P.sensor.offset = 1.5; P.sensor.w = 1.0; },
  bigD: (P) => { P.capillary.d = 3; P.endHoles.thread = "M2.5"; P.endHoles.on[0] = false; },
  imperial: (P) => { P.units = "in"; P.connector.holes.thread = "#4-40 UNC"; },
  oddLength: (P) => { P.body.length = 93; P.body.height = 34; },
};
const check = (s) => { const a = new OC.BRepCheck_Analyzer(s.wrapped, true, false, false); return a.IsValid ? (a.IsValid_2 ? a.IsValid_2() : a.IsValid()) : "?"; };
for (const [name, fn] of Object.entries(V)) {
  const P = defaults(); fn(P);
  const D = derive(P), v = validate(P, D);
  const t = Date.now();
  try {
    const { shape } = B.build(P, { fontReady: true });
    const props = { Mass: () => R.measureVolume(shape) };
    const nSol = shape.wrapped ? (() => { let n = 0; const ex = new OC.TopExp_Explorer(shape.wrapped, OC.TopAbs_ShapeEnum.TopAbs_SOLID, OC.TopAbs_ShapeEnum.TopAbs_SHAPE); for (; ex.More(); ex.Next()) n++; return n; })() : 0;
    console.log(name.padEnd(22), "ms", Date.now() - t, "valid", check(shape), "solids", nSol, "vol", props.Mass().toFixed(3), "label", D.label, v.errors.length ? "ERR " + v.errors : "", v.warnings.length ? "WARN " + v.warnings : "");
    if (name === "longTwoPairs" || name === "singleInlets") fs.writeFileSync(`/tmp/${name}.step`, Buffer.from(await R.exportSTEP([{ shape, name: D.label }]).arrayBuffer()));
  } catch (e) { console.log(name, "FAILED", e.message || e); }
}
