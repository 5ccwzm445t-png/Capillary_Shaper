// Capillary Shaper – CAD worker (OpenCASCADE via replicad). All heavy geometry runs here.
import opencascade from "replicad-opencascadejs";
import * as R from "replicad";
import { jsPDF } from "jspdf";
import JSZip from "jszip";
import { defaults, makeBuilder, derive, validate, THREADS, BuildError } from "./model.js";
import { extractConnector, extractInletTemplate, recognizeConnector } from "./upload.js";
import { makeBlueprint, sheetToSVG, sheetsToPDF } from "./blueprint.js";
import { paramRows, blueprintNotes, makeReport, VERSION, STL_SETTINGS } from "./report.js";

let OC = null, B = null, fontReady = false;
// connectors read from STEP files: "kf" = the built-in KF type, "upload" = the user's own file
const slots = { kf: null, upload: null }; // { shape, key, file, rec, cache: Map(body height -> extracted connector) }
let last = null; // { key, built, ctx }

const post = (msg, transfer) => self.postMessage(msg, transfer || []);
const slotOf = (P) => (P.connector.source === "kf" || P.connector.source === "upload" ? slots[P.connector.source] : null);
const keyOf = (P) => JSON.stringify(P) + "|" + (slotOf(P)?.key || "");

function connectorFor(P) {
  const sl = slotOf(P);
  if (!sl) return null;
  let con = sl.cache.get(P.body.height);
  if (!con) { con = extractConnector(R, OC, sl.shape.clone(), P.body.height); sl.cache.set(P.body.height, con); }
  const clone = { solid: con.solid.clone(), voids: con.voids.map((v) => v.clone()), info: con.info };
  if (sl.rec?.mode === "param" && P.connector.upload) {
    // recognised connector: rebuilt from its profile with the edits; the port funnel below the top comes from the file
    const u = B.uploadedConnector(P, sl.rec, clone.voids);
    return { ...u, info: { ...con.info, ...u.info } };
  }
  return clone;
}
let curP = null;
const vctx = (P = curP) => ({ conRec: P ? slotOf(P)?.rec || null : null });
const conInfo = (P = curP) => { const sl = P ? slotOf(P) : null; return sl ? { name: sl.file, rec: sl.rec, type: P.connector.source } : null; };

function meshShape(shape, tol = 0.02, ang = 0.2, withFaces = true) {
  const m = shape.mesh({ tolerance: tol, angularTolerance: ang });
  const e = shape.meshEdges({ tolerance: tol * 2, angularTolerance: ang * 1.5 });
  const out = {
    vertices: new Float32Array(m.vertices), normals: new Float32Array(m.normals),
    triangles: new Uint32Array(m.triangles), faceGroups: m.faceGroups, lines: new Float32Array(e.lines),
  };
  if (withFaces) {
    const T = OC.GeomAbs_SurfaceType, info = [];
    let i = 0;
    for (const f of shape.faces) {
      const a = new OC.BRepAdaptor_Surface(f.wrapped, true), t = a.GetType();
      const rec = { i, type: "other" };
      if (t === T.GeomAbs_Plane) rec.type = "plane";
      else if (t === T.GeomAbs_Cylinder) { const c = a.Cylinder(); rec.type = "cylinder"; rec.r = c.Radius(); const d = c.Axis().Direction(); rec.dir = [d.X(), d.Y(), d.Z()]; }
      else if (t === T.GeomAbs_Cone) rec.type = "cone";
      else if (t === T.GeomAbs_Torus) rec.type = "torus";
      else if (t === T.GeomAbs_BSplineSurface || t === T.GeomAbs_BezierSurface) rec.type = "freeform";
      else if (t === T.GeomAbs_SurfaceOfExtrusion || t === T.GeomAbs_SurfaceOfRevolution) rec.type = "swept";
      rec.area = R.measureArea(f);
      info.push(rec); a.delete(); i++;
    }
    out.faces = info;
  }
  return out;
}
const transferOf = (m) => [m.vertices.buffer, m.normals.buffer, m.triangles.buffer, m.lines.buffer];

// full model (with engraving and checks), cached by parameter key
function buildFull(P) {
  const k = keyOf(P);
  if (last && last.key === k && last.full) { if (!last.checks) last.checks = B.checks(P, last.built); return last; }
  const D = derive(P), validation = validate(P, D, vctx());
  if (validation.errors.length) return { key: k, D, validation, error: true };
  const connector = connectorFor(P);
  const opts = { fontReady, connector };
  const built = B.build(P, opts);
  finish(k, P, D, validation, built, opts, connector);
  last.checks = B.checks(P, built);
  return last;
}
function finish(k, P, D, validation, built, opts, connector) {
  const bb = built.shape.boundingBox;
  last = { key: k, P, D, validation, built, opts, connector, full: true, checks: null, volume: R.measureVolume(built.shape), bbox: [bb.width, bb.height, bb.depth] };
}
const dOut = (D) => ({ label: D.label, T: D.T, zOut: D.zOut, R: D.R, fileBase: D.fileBase, yFloor: D.yFloor, zm: D.zm, zs: D.zs });
let latestBuild = 0;
const tick = () => new Promise((r) => setTimeout(r, 0));

// staged build for the live view: 1) everything but the engraving, shown at once; 2) engraving; 3) checks
async function buildStaged(P, id) {
  const t = Date.now(), k = keyOf(P);
  const D = derive(P), validation = validate(P, D, vctx());
  if (validation.errors.length) return post({ id, ok: true, failed: true, D: dOut(D), validation });
  if (last && last.key === k && last.full) {
    const mesh = meshShape(last.built.shape, 0.01, 0.15);
    post({ id, ok: true, stage: "final", ms: Date.now() - t, D: dOut(D), validation, volume: last.volume, bbox: last.bbox, mesh }, transferOf(mesh));
  } else {
    const connector = connectorFor(P), opts = { fontReady, connector };
    const built = B.build(P, { ...opts, deferEngraving: true });
    const pre = meshShape(built.shape, 0.03, 0.25);
    post({ type: "buildStage", id, stage: "preview", ms: Date.now() - t, D: dOut(D), validation, mesh: pre }, transferOf(pre));
    await tick();
    if (latestBuild !== id) return post({ id, ok: true, superseded: true });
    built.shape = built.cutEngraving(built.shape);
    finish(k, P, D, validation, built, opts, connector);
    await tick();
    if (latestBuild !== id) return post({ id, ok: true, superseded: true });
    const mesh = meshShape(built.shape, 0.01, 0.15);
    post({ type: "buildStage", id, stage: "final", ms: Date.now() - t, D: dOut(D), validation, volume: last.volume, bbox: last.bbox, mesh }, transferOf(mesh));
  }
  await tick();
  if (latestBuild !== id) return post({ id, ok: true, superseded: true });
  if (!last.checks) last.checks = B.checks(P, last.built);
  post({ id, ok: true, stage: "checks", checks: last.checks });
}

function today() {
  const d = new Date(), z = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}

function ctxFor(r) {
  const D = r.D;
  return {
    date: today(), volume: r.volume, bbox: r.bbox, checks: r.checks, validation: r.validation, connector: conInfo(),
    files: [`${D.fileBase}.step`, `${D.fileBase}.stl`, `${D.fileBase}_blueprint.pdf`, `${D.fileBase}_report.txt`, `${D.fileBase}_parameters.json`],
  };
}

function stepBuffer(r) {
  const unit = r.P.units === "in" ? "INCH" : "MM";
  return R.exportSTEP([{ shape: r.built.shape, name: r.D.label }], { unit, modelUnit: "MM" }).arrayBuffer();
}
function stlBuffer(r) {
  return r.built.shape.blobSTL({ ...STL_SETTINGS, binary: true }).arrayBuffer();
}
function blueprint(r, ctx) {
  const P = r.P, D = r.D;
  const meta = {
    label: D.label, date: ctx.date, version: VERSION, units: P.units, volumeTxt: r.volume.toFixed(1) + " mm³",
    paramRows: paramRows(P, D, ctx.connector), notes: blueprintNotes(P, D, ctx), conRec: ctx.connector?.rec,
    drawing: ctx.drawing || {},
    connectorHeight: r.connector ? r.connector.info.height : undefined,
    connectorDia: r.connector ? Math.max(r.connector.solid.boundingBox.width, r.connector.solid.boundingBox.height) : undefined,
  };
  const sheets = makeBlueprint(R, B, r.built, P, meta, r.opts);
  return { sheets, meta };
}

async function handle(msg) {
  const { type, id } = msg;
  if (type === "init") {
    const t = Date.now();
    // fetch the 23 MB kernel with progress reports
    const res = await fetch(new URL("./replicad_single.wasm", msg.base));
    const total = +res.headers.get("Content-Length") || 0, chunks = [];
    let got = 0, lastPost = 0;
    const rd = res.body.getReader();
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      chunks.push(value); got += value.length;
      if (Date.now() - lastPost > 120) { lastPost = Date.now(); post({ type: "progress", loaded: got, total }); }
    }
    const wasm = new Uint8Array(got); let o = 0; for (const c of chunks) { wasm.set(c, o); o += c.length; }
    post({ type: "progress", loaded: got, total: got, stage: "starting" });
    OC = await opencascade({ wasmBinary: wasm.buffer });
    R.setOC(OC);
    B = makeBuilder(R);
    try { const fr = await fetch(new URL("./open-sans.woff", msg.base)); await R.loadFont(await fr.arrayBuffer()); fontReady = true; } catch (e) { fontReady = false; }
    return post({ id, ok: true, ms: Date.now() - t, fontReady, defaults: defaults() });
  }
  if (msg.P) curP = msg.P;
  if (type === "build") return buildStaged(msg.P, id);
  if (type === "features") {
    // meshes of named features for the explanation animation
    const out = {}, tr = [], shapes = { before: {}, after: {} };
    for (const [tag, P] of [["before", msg.before], ["after", msg.after]]) {
      curP = P;
    const { f, D } = B.features(P, { fontReady, connector: connectorFor(P) });
      const L = P.body.length, H = P.body.height;
      const inside = R.makeBox([-L / 2, -D.T / 2 - 1, -H / 2], [L / 2, D.T / 2 + 1, H / 2 + 60]);
      out[tag] = {};
      for (const name of msg.names) {
        const v = f[name];
        const list = (Array.isArray(v) ? v : [v]).filter(Boolean);
        if (!list.length) continue;
        let shape = list.length === 1 ? list[0] : R.makeCompound(list);
        if (!["body", "connector"].includes(name)) { try { shape = shape.intersect(inside); } catch (e) { /* show unclipped */ } }
        shapes[tag][name] = shape;
        if (msg.diff && tag === "before") continue;
        const m = meshShape(shape, 0.03, 0.25, false);
        out[tag][name] = m; tr.push(...transferOf(m));
      }
    }
    if (msg.diff) {
      // removed material only: before minus after
      out.before = {};
      for (const [name, sb] of Object.entries(shapes.before)) {
        let rem = sb;
        const sa = shapes.after[name];
        if (sa) { try { rem = sb.cut(sa); } catch (e) { rem = sb; } }
        try { if (R.measureVolume(rem) < 1e-6) continue; } catch (e) { /* keep */ }
        const m = meshShape(rem, 0.03, 0.25, false);
        out.before[name] = m; tr.push(...transferOf(m));
      }
    }
    return post({ id, ok: true, ...out }, tr);
  }
  if (type === "export") {
    const r = buildFull(msg.P);
    if (r.error) return post({ id, ok: false, error: r.validation.errors.map((x) => x.msg).join(" ") });
    const ctx = { ...ctxFor(r), drawing: msg.drawing }, D = r.D, files = [];
    const want = msg.kinds;
    let stlTris = null;
    if (want.includes("step")) files.push({ name: `${D.fileBase}.step`, mime: "model/step", data: await stepBuffer(r) });
    if (want.includes("stl")) { const b = await stlBuffer(r); stlTris = (b.byteLength - 84) / 50; files.push({ name: `${D.fileBase}.stl`, mime: "model/stl", data: b }); }
    if (stlTris) ctx.stl = { tris: stlTris };
    if (want.includes("pdf")) {
      const { sheets, meta } = blueprint(r, ctx);
      const doc = sheetsToPDF(jsPDF, sheets, meta);
      files.push({ name: `${D.fileBase}_blueprint.pdf`, mime: "application/pdf", data: doc.output("arraybuffer") });
    }
    if (want.includes("report")) files.push({ name: `${D.fileBase}_report.txt`, mime: "text/plain", data: new TextEncoder().encode(makeReport(r.P, D, ctx)).buffer });
    if (want.includes("json")) files.push({ name: `${D.fileBase}_parameters.json`, mime: "application/json", data: new TextEncoder().encode(JSON.stringify({ tool: "Capillary Shaper " + VERSION, label: D.label, date: ctx.date, parameters: r.P }, null, 2)).buffer });
    if (msg.zip) {
      const z = new JSZip();
      for (const f of files) z.file(f.name, f.data);
      const data = await z.generateAsync({ type: "arraybuffer", compression: "DEFLATE" });
      return post({ id, ok: true, files: [{ name: `${D.fileBase}.zip`, mime: "application/zip", data }] }, [data]);
    }
    return post({ id, ok: true, files }, files.map((f) => f.data));
  }
  if (type === "preview") {
    const r = buildFull(msg.P);
    if (r.error) return post({ id, ok: false, error: r.validation.errors.map((x) => x.msg).join(" ") });
    const { sheets } = blueprint(r, { ...ctxFor(r), drawing: msg.drawing });
    return post({ id, ok: true, svgs: sheets.map((S) => sheetToSVG(S)) });
  }
  if (type === "uploadConnector") {
    const shape = await R.importSTEP(new Blob([msg.buffer]));
    const test = extractConnector(R, OC, shape.clone(), 0);
    let rec;
    try { rec = recognizeConnector(R, OC, B, test, THREADS); } catch (e) { rec = { mode: "fixed", reason: "it could not be analysed" }; }
    const slot = msg.slot === "kf" ? "kf" : "upload";
    slots[slot] = { shape, key: slot + ":" + msg.name + ":" + msg.buffer.byteLength, file: msg.name, rec, cache: new Map() };
    last = null;
    return post({ id, ok: true, height: test.info.height, width: Math.max(test.info.width, test.info.depth), portBelow: test.info.portBelow, rec });
  }
  if (type === "clearConnector") { slots.upload = null; last = null; return post({ id, ok: true }); }
  if (type === "uploadInlets") {
    const shape = await R.importSTEP(new Blob([msg.buffer]));
    const t = extractInletTemplate(R, OC, shape);
    return post({ id, ok: true, template: t });
  }
}

// messages run one after another; a newer build marks older ones as superseded
let queue = Promise.resolve();
self.onmessage = (e) => {
  if (e.data.type === "build") latestBuild = e.data.id;
  queue = queue.then(async () => {
    try { await handle(e.data); }
    catch (err) {
      if (err instanceof BuildError) post({ id: e.data.id, ok: false, error: err.message, paths: err.paths, what: err.what });
      else post({ id: e.data.id, ok: false, error: (err && err.message) || (err && err.constructor && err.constructor.name === "Exception" ? "The CAD kernel stopped with an internal error." : String(err)) });
    }
  });
};
