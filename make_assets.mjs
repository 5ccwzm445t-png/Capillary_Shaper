import opencascade from "../node_modules/replicad-opencascadejs/dist/replicad_single.js";
import * as R from "replicad";
import fs from "fs";
const OC = await opencascade({ wasmBinary: fs.readFileSync("node_modules/replicad-opencascadejs/dist/replicad_single.wasm") });
R.setOC(OC);
const src = fs.readFileSync("original/Urmodell.step");
const s = (await R.importSTEP(new Blob([src]))).translate([0, 0, 1.8202540378444]); // body centre -> origin
const m = s.mesh({ tolerance: 0.01, angularTolerance: 0.15 });
const e = s.meshEdges({ tolerance: 0.02, angularTolerance: 0.2 });
const head = new Uint32Array([m.vertices.length / 3, m.triangles.length / 3, e.lines.length / 3]);
const parts = [head, new Float32Array(m.vertices), new Float32Array(m.normals), new Uint32Array(m.triangles), new Float32Array(e.lines)];
fs.writeFileSync("docs/assets/urmodell.json", JSON.stringify({ format: "capillary-shaper-mesh-v1", data: Buffer.concat(parts.map((a) => Buffer.from(a.buffer))).toString("base64") }));
fs.copyFileSync("original/Urmodell.step", "docs/assets/Urmodell.step.txt");
console.log("verts", head[0], "tris", head[1], "lines", head[2], "bytes", fs.statSync("docs/assets/urmodell.json").size);
