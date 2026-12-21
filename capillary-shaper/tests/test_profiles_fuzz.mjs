import opencascade from "../node_modules/replicad-opencascadejs/dist/replicad_single.js";
import * as R from "replicad";
import fs from "fs";
import { defaults, makeBuilder, derive, validate } from "../src/model.js";
const OC = await opencascade({ wasmBinary: fs.readFileSync("../node_modules/replicad-opencascadejs/dist/replicad_single.wasm") });
R.setOC(OC);
const B = makeBuilder(R);
const chk = (s) => new OC.BRepCheck_Analyzer(s.wrapped, true, false, false).IsValid();
let seed = +(process.argv[2] || 1);
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const U = (a, b) => +(a + (b - a) * rnd()).toFixed(2);
const N = +(process.argv[3] || 8);
let built = 0, skipped = 0, bad = 0;
for (let i = 0; i < N; i++) {
  const P = defaults();
  P.capillary.profile = pick(["arcs", "sine", "power", "formula"]);
  P.capillary.n = U(1, 4); P.capillary.a = U(0, 2); P.capillary.p = U(6, 16); P.capillary.d = U(1, 3);
  P.capillary.formula = pick(["0.8*cos(2*pi*(s-L/2)/12)", "(0.2+0.01*s)*cos(2*pi*(s-L/2)/9)", "0.5*cos(2*pi*(s-L/2)/10)^3", "0.6*sin(2*pi*s/14) + 0.1*sin(2*pi*s/5)"]);
  P.vary.mode = pick(["const", "transition", "segments", "points", "formulas"]);
  P.vary.transition = { start: U(10, 60), length: U(5, 40), d: U(1, 3.5), p: U(6, 16), a: U(0, 2) };
  P.vary.segments = [{ from: 0, to: U(20, 40), d: U(1, 3), p: U(6, 14), a: U(0, 1.5) }, { from: U(55, 70), to: 100, d: U(1, 3), p: U(6, 14), a: U(0, 1.5) }];
  P.vary.points = [{ s: 0, d: U(1, 3), p: U(7, 14), a: U(0, 1.5) }, { s: U(30, 70), d: U(1, 3), p: U(7, 14), a: U(0, 1.5) }, { s: 100, d: U(1, 3), p: U(7, 14), a: U(0, 1.5) }];
  P.vary.formulas = { d: pick(["", "2 + 0.01*s", "1.5 + 0.5*sin(2*pi*s/40)^2"]), p: pick(["", "8 + 0.05*s"]), a: pick(["", "0.2 + 0.01*s"]) };
  P.inlets.mode = pick(["pairs", "single"]);
  P.inlets.list = P.inlets.mode === "pairs" ? [{ crest: pick([1, 2, 3]), dia: U(0.6, 1.2) }] : [{ crest: -2, dia: U(0.6, 1.2) }, { crest: pick([1, 3]), dia: U(0.6, 1.2) }];
  const D = derive(P), v = validate(P, D);
  const tag = `${P.capillary.profile}/${P.vary.mode}`;
  if (v.errors.length) { skipped++; console.log(i, tag, "invalid:", v.errors[0].msg.slice(0, 80)); continue; }
  const t = Date.now();
  try {
    const s = B.build(P, {}).shape, vol = R.measureVolume(s), ok = chk(s) && vol > 40000 && vol < 50000;
    built++; if (!ok) { bad++; fs.writeFileSync(`/tmp/fuzzbad_${i}.json`, JSON.stringify(P)); }
    console.log(i, tag, ok ? "OK" : "BAD", vol.toFixed(1), Date.now() - t, "ms");
  } catch (e) { bad++; built++; fs.writeFileSync(`/tmp/fuzzbad_${i}.json`, JSON.stringify(P)); console.log(i, tag, "FAIL", e.what || e.message); }
}
console.log("built", built, "skipped", skipped, "bad", bad);
