// Connector recognition: the Base Model itself, uploaded as a connector, must be recognised as a
// round connector with four M3 holes and rebuild to the same volume; then an edit is applied.
import opencascade from "../node_modules/replicad-opencascadejs/dist/replicad_single.js";
import * as R from "replicad";
import fs from "fs";
import { defaults, makeBuilder, derive, validate, THREADS, initialConnectorEdits } from "../src/model.js";
import { extractConnector, recognizeConnector } from "../src/upload.js";
const OC = await opencascade({ wasmBinary: fs.readFileSync("node_modules/replicad-opencascadejs/dist/replicad_single.wasm") });
R.setOC(OC);
const B = makeBuilder(R);
const file = process.argv[2] || "original/Urmodell.step";
const shape = await R.importSTEP(new Blob([fs.readFileSync(file)]));
const rec = recognizeConnector(R, OC, B, extractConnector(R, OC, shape.clone(), 0), THREADS);
console.log("mode", rec.mode, rec.reason || "");
if (rec.mode === "param") {
  console.log("outer", rec.outer.map((s) => `Ø${(2 * s.r).toFixed(3)} h${(s.z1 - s.z0).toFixed(3)}`).join(", "));
  console.log("bores", rec.bore.map((s) => `Ø${(2 * s.r).toFixed(3)}`).join(", ") || "none");
  console.log("holes", rec.holes.map((h) => `${h.label} ${h.thread} depth ${h.depth.toFixed(3)}`).join("; ") || "none");
  const P = defaults(); P.connector.source = "upload"; P.connector.upload = initialConnectorEdits(rec);
  const con = extractConnector(R, OC, shape.clone(), P.body.height);
  const u = B.uploadedConnector(P, rec, con.voids);
  let a = u.solid; for (const v of u.voids) a = a.cut(v);
  let b = con.solid; for (const v of con.voids) b = b.cut(v);
  console.log("connector volume rebuilt", R.measureVolume(a).toFixed(4), "uploaded", R.measureVolume(b).toFixed(4));
  P.connector.upload.outer[0].dia += 4;
  console.log("edit +4 mm diameter:", JSON.stringify(validate(P, derive(P), { conRec: rec })));
  const m = B.build(P, { connector: B.uploadedConnector(P, rec, con.voids) });
  console.log("model volume", R.measureVolume(m.shape).toFixed(3));
}
