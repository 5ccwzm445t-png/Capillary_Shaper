import opencascade from "../node_modules/replicad-opencascadejs/dist/replicad_single.js";
import * as R from "replicad";
import fs from "fs";
import { defaults, makeBuilder, derive, validate } from "../src/model.js";
const OC = await opencascade({ wasmBinary: fs.readFileSync("node_modules/replicad-opencascadejs/dist/replicad_single.wasm") });
R.setOC(OC);
const fontBuf = fs.readFileSync("node_modules/@fontsource/open-sans/files/open-sans-latin-400-normal.woff");
await R.loadFont(fontBuf.buffer.slice(fontBuf.byteOffset, fontBuf.byteOffset+fontBuf.byteLength));
// calibrate font: original "p10 d2 w0.5" bbox 21.073 x 3.829
const t = R.drawText("p10 d2 w0.5", { fontSize: 1 }).boundingBox;
console.log("text@1", t.width, t.height, "-> size by height", 3.829/t.height, "by width", 21.073/t.width);
const P = defaults();
P.sensor.holes.thread = "custom"; P.sensor.holes.dia = 3.5; // compare with Urmodell geometry
if (process.argv[2]) P.engraving.size = +process.argv[2];
const B = makeBuilder(R);
const D = derive(P); console.log("label", D.label, "T", D.T, validate(P, D));
// original label without a for comparison
const t0 = Date.now();
const { shape } = B.build(P, { fontReady: true, labelOverride: "p10 d2 w0.5" });
console.log("build ms", Date.now() - t0);
const blob = R.exportSTEP([{ shape, name: D.label }]);
fs.writeFileSync("/tmp/rebuild.step", Buffer.from(await blob.arrayBuffer()));
console.log("written");
