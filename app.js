// Capillary Shaper – page logic
import * as THREE from "three";
import { defaults, derive, validate, THREADS, holeDia, inletPolyline, inletCrests, INCH, initialConnectorEdits} from "./model.js";
import { GROUPS, PARAMS, INLET_EX, UPLOAD_EX } from "./params.js";
import { formula as checkFormula, FORMULA_HELP } from "./expr.js";
const GROUP_TITLE = Object.fromEntries(GROUPS.map((g) => [g.id, g.title]));
import { makeViewer, COLORS } from "./viewer.js";

const $ = (s, r = document) => r.querySelector(s);
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") e.className = v; else if (k === "text") e.textContent = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids) if (c != null) e.append(c);
  return e;
};
const clone = (o) => JSON.parse(JSON.stringify(o));
const getPath = (o, p) => p.split(".").reduce((a, k) => a?.[k], o);
const setPath = (o, p, v) => { const ks = p.split("."); const last = ks.pop(); ks.reduce((a, k) => a[k], o)[last] = v; };

// ------------------------------------------------------------------ state
const URM = defaults();
let P = defaults();
let lastBuild = null;
let connectorName = null, inletName = null;
let conRec = null, upBase = null; // the active recognised connector (KF type or own file) and the values read from its file
// connectors from STEP files: the built-in KF type and the user's own file; edits are kept per type
const conStore = { kf: null, upload: null }; // { rec, base, edits, name }
let buildIssue = null; // a CAD kernel failure of the last build, with the parameters to change
const vctx = () => ({ conRec });

// ------------------------------------------------------------------ worker
const worker = new Worker(new URL("worker.js", document.baseURI), { type: "module" });
let seq = 0; const pending = new Map();
worker.onmessage = (e) => {
  const m = e.data;
  if (m.type === "progress") return onProgress(m);
  if (m.type === "buildStage") return onBuildStage(m);
  const p = pending.get(m.id); if (!p) return;
  pending.delete(m.id);
  if (m.ok) p.res(m);
  else { const err = new Error(m.error || "Worker error"); err.paths = m.paths; err.what = m.what; p.rej(err); }
};
worker.onerror = (e) => setStatus("error", "The CAD engine failed to start: " + (e.message || "unknown error"));
const callId = (type, data = {}, transfer = []) => { const id = ++seq; const promise = new Promise((res, rej) => { pending.set(id, { res, rej }); worker.postMessage({ type, id, ...data }, transfer); }); return { id, promise }; };
const call = (type, data, transfer) => callId(type, data, transfer).promise;

// ------------------------------------------------------------------ units & formatting
const isIn = () => P.units === "in";
const toDisp = (mm) => (isIn() ? mm / INCH : mm);
const fromDisp = (v) => (isIn() ? v * INCH : v);
const trim = (v, d) => { let s = Number(v).toFixed(d); if (s.includes(".")) s = s.replace(/0+$/, "").replace(/\.$/, ""); return s === "-0" ? "0" : s; };
const fmtLen = (mm) => trim(toDisp(mm), isIn() ? 4 : 3);
const unit = () => (isIn() ? "in" : "mm");
const parseNum = (s) => { const v = parseFloat(String(s).replace(",", ".").trim()); return Number.isFinite(v) ? v : null; };

// ------------------------------------------------------------------ status
function setStatus(kind, text) {
  const s = $("#status"); s.dataset.kind = kind; $("#statusText").textContent = text;
}
function onProgress(m) {
  const mb = (m.loaded / 1048576).toFixed(1);
  const pct = m.total ? Math.round((100 * m.loaded) / m.total) : null;
  $("#loadBar").style.width = (pct ?? Math.min(95, (m.loaded / 23e6) * 100)) + "%";
  setStatus("busy", m.stage === "starting" ? "Starting the CAD engine…" : `Loading the CAD engine: ${mb} MB${pct !== null ? ` (${pct} %)` : ""}`);
}

// ------------------------------------------------------------------ stage (Base Model + explanations)
const stage = makeViewer($("#stageView"));
let urmodellMesh = null;
async function loadUrmodell() {
  const r = await fetch("assets/urmodell.json");
  const bin = atob((await r.json()).data);
  const u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  const buf = u8.buffer;
  const h = new Uint32Array(buf, 0, 3), nv = h[0], nt = h[1], nl = h[2];
  let o = 12;
  const take = (C, n) => { const a = new C(buf.slice(o, o + n * C.BYTES_PER_ELEMENT)); o += n * C.BYTES_PER_ELEMENT; return a; };
  const vertices = take(Float32Array, nv * 3), normals = take(Float32Array, nv * 3), triangles = take(Uint32Array, nt * 3), lines = take(Float32Array, nl * 3);
  urmodellMesh = { vertices, normals, triangles, lines };
  renderLive();
}
function showUrmodell(style = {}) {
  stage.add("urm", urmodellMesh, { color: COLORS.body, edgeColor: COLORS.edge, edgeOpacity: 0.5, ...style });
}
// the stage shows "live" (your model with all changes), "urm" (Base Model) or "help" (explanation animation)
let stageMode = "live", liveMesh = null, stageFitted = false;
function clearStage() { exToken++; stage.animators.clear(); stage.setClip(null); for (const n of Object.keys(stage.groups)) stage.clear(n); activeRow?.classList.remove("active"); }
function setStageMode(mode) {
  if (mode !== "help") clearStage();
  stageMode = mode;
  document.querySelectorAll("[data-smode]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.smode === mode)));
  $("#helpPane").hidden = mode !== "help";
  $("#livePane").hidden = mode === "help";
  if (mode === "urm") { showUrmodell(); stage.view("iso"); $("#liveTitle").textContent = "Base Model"; $("#liveSub").textContent = "The original STEP model – every field starts with its value."; }
  if (mode === "live") { $("#liveTitle").textContent = "Your model"; renderLive(true); }
}
function renderLive(fit = false) {
  if (stageMode !== "live") return;
  if (!liveMesh) { if (urmodellMesh && !stage.groups.urm) { showUrmodell({ opacity: 0.35, caps: false }); stage.view("iso"); } return; }
  stage.clear("urm");
  stage.add("live", liveMesh, { color: COLORS.body, edgeColor: COLORS.edge, edgeOpacity: 0.55 });
  if (fit || !stageFitted) { stage.view(stageView); stageFitted = true; }
}
let stageView = "iso";
const exCache = new Map();
let exToken = 0;
let activeRow = null;
async function explain(def, row) {
  if (def.path === "connector.source") { try { await ensureKF(); } catch (e) { /* shown below */ } }
  clearStage();
  stageMode = "help";
  document.querySelectorAll("[data-smode]").forEach((b) => b.setAttribute("aria-pressed", "false"));
  $("#helpPane").hidden = false; $("#livePane").hidden = true;
  const tok = exToken;
  activeRow = row; row?.classList.add("active");
  $("#exTitle").textContent = def.title;
  $("#exDesc").textContent = def.desc;
  $("#exVals").textContent = "";
  $("#exNote").textContent = "Preparing the animation…";
  if (window.matchMedia("(max-width: 979px)").matches) $("#stage").scrollIntoView({ behavior: "smooth", block: "start" });
  const ex = def.ex;
  const before = defaults(), after = defaults();
  if (ex.prep) { ex.prep(before); ex.prep(after); }
  ex.mod(after);
  // example values
  if (def.path && !def.path.startsWith("$") && def.kind !== "holes") {
    const a = getPath(before, def.path), b = getPath(after, def.path);
    const fromFile = def.path.startsWith("connector.upload.");
    const kfNow = P.connector.source === "kf";
    if (JSON.stringify(a) !== JSON.stringify(b)) $("#exVals").textContent = `${fromFile ? (kfNow ? "KF type" : "From the file") : ex.prep ? "Before" : "Base Model"} ${fmtVal(def, a)}  →  example ${fmtVal(def, b)}`;
  } else if (def.path === "$thickness") $("#exVals").textContent = `Base Model ${fmtLen(derive(before).T)} ${unit()}  →  example ${fmtLen(derive(after).T)} ${unit()}`;
  let data = exCache.get(def.title + def.path);
  try {
    if (!data) { data = await call("features", { before, after, names: ex.names, diff: !!ex.highlight }); exCache.set(def.title + def.path, data); }
  } catch (e) { if (tok === exToken) $("#exNote").textContent = "This preview could not be built: " + e.message; return; }
  if (tok !== exToken) return;
  for (const n of Object.keys(stage.groups)) if (n !== "urm") stage.clear(n);
  const clipAxis = ex.clip || null;
  stage.setClip(clipAxis, ex.clipAt ?? 0.001);
  showUrmodell(ex.outer ? { opacity: 0.18, edgeOpacity: 0.35, caps: false, xray: false } : clipAxis ? { clip: true, capColor: 0x274a77, xray: false } : { opacity: 0.22, edgeOpacity: 0.4, caps: false, xray: false });
  const groupsB = [], groupsA = [];
  for (const n of ex.names) {
    if (!ex.highlight && data.before[n]) groupsB.push(stage.add("b_" + n, data.before[n], { color: COLORS.before, opacity: 0.85, edgeColor: 0xbfe0ff, edgeOpacity: 0.9, caps: false, order: 2, xray: false }));
    if (!ex.highlight && data.after[n]) groupsA.push(stage.add("a_" + n, data.after[n], { color: COLORS.after, opacity: 0.85, edgeColor: 0xffc2c8, edgeOpacity: 0.9, caps: false, order: 3, xray: false }));
  }
  if (ex.highlight) {
    // removal: before = removed material only (computed in the worker), after = what stays
    for (const n of ex.names) {
      if (data.before[n]) groupsA.push(stage.add("a_" + n, data.before[n], { color: COLORS.after, opacity: 0.85, edgeColor: 0xffc2c8, caps: false, order: 3, xray: false }));
      if (data.after[n]) groupsB.push(stage.add("b_" + n, data.after[n], { color: COLORS.before, opacity: 0.75, edgeColor: 0xbfe0ff, caps: false, order: 2, xray: false }));
    }
  }
  const setOp = (g, v) => g.traverse((o) => { if (o.material) { o.material.opacity = o.isLineSegments ? Math.min(0.95, v + 0.1) : v; o.material.transparent = true; o.material.depthWrite = false; } });
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  stage.animators.add((t) => {
    if (tok !== exToken) return false;
    const ph = reduce ? 1 : (Math.sin(t / 650) + 1) / 2;
    groupsB.forEach((g) => setOp(g, ex.highlight ? 0.55 : 0.08 + 0.8 * (1 - ph)));
    groupsA.forEach((g) => setOp(g, ex.highlight ? 0.15 + 0.75 * ph : 0.08 + 0.8 * ph));
    return !reduce;
  });
  stage.view(ex.view || "iso", ex.outer ? undefined : ["urm"]);
  const upl = (def.path || "").startsWith("connector.upload.");
  const kfNow = P.connector.source === "kf";
  const on = upl ? (kfNow ? "Shown on the Base Model with the KF type connector." : "Shown on the Base Model with your uploaded connector.") : "Shown on the Base Model.";
  $("#exNote").textContent = ex.highlight ? `${on} Red: what disappears when you switch this.` : `${on} Blue: ${upl ? (kfNow ? "KF type value" : "value from the file") : ex.prep ? "before" : "Base Model value"}. Red: an example change.`;
}
function fmtVal(def, v) {
  if (def.kind === "len") return `${fmtLen(v)} ${unit()}`;
  if (def.kind === "angle") return `${trim(v, 3)}°`;
  if (def.kind === "bool") return v ? "on" : "off";
  if (def.kind === "thread") return v === "custom" ? "free diameter" : `${v} (Ø${trim(toDisp(THREADS[v]), isIn() ? 4 : 2)} ${unit()})`;
  if (def.kind === "periods") return `${v} periods`;
  if (def.kind === "choice") return (def.options.find((o) => o[0] === v) || [v, v])[1];
  if (def.kind === "num") return trim(v, 4);
  if (def.kind === "formula") return v ? `“${v}”` : "empty";
  if (def.kind === "table") return `${v.length} row${v.length === 1 ? "" : "s"}`;
  return String(v);
}

// ------------------------------------------------------------------ centre-line plot (side view, s from left to right)
function drawCapPlot() {
  const host = $("#capPlot");
  if (!host) return;
  const D = derive(P), M = D.cap, L = P.body.length, H = P.body.height;
  const W = 640, Hh = 170, pad = 8;
  const pts = M.broken ? [] : D.wavePts(-L / 2, L / 2);
  if (!pts.length) { host.innerHTML = '<p class="unote">The centre line cannot be drawn: see the errors above.</p>'; return; }
  let zmin = Infinity, zmax = -Infinity;
  for (const [x, z] of pts) { const r = D.dAt(x) / 2; zmin = Math.min(zmin, z - r); zmax = Math.max(zmax, z + r); }
  const zc = (zmin + zmax) / 2, span = Math.max(zmax - zmin, 1) * 1.15;
  const sx = (W - 2 * pad) / L, sz = Math.min((Hh - 2 * pad) / span, sx * 6);
  const X = (x) => pad + (L / 2 - x) * sx, Z = (z) => Hh / 2 - (z - zc) * sz;
  // tube outline: offset along the local normal
  const up = [], dn = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], tx = b[0] - a[0], tz = b[1] - a[1], l = Math.hypot(tx, tz) || 1;
    const r = D.dAt(pts[i][0]) / 2, nx = -tz / l, nz = tx / l;
    up.push([pts[i][0] + nx * r, pts[i][1] + nz * r]); dn.push([pts[i][0] - nx * r, pts[i][1] - nz * r]);
  }
  const path = (arr) => arr.map(([x, z], i) => `${i ? "L" : "M"}${X(x).toFixed(1)},${Z(z).toFixed(1)}`).join("");
  const crests = inletCrests(P).map((k) => D.crestX(k)).filter(Number.isFinite);
  const scale = sz / sx > 1.01 ? `height × ${trim(sz / sx, 1)}` : "true scale";
  host.innerHTML = `<svg viewBox="0 0 ${W} ${Hh}" role="img" aria-label="Capillary centre line, side view from the sensor side">
<rect x="${pad}" y="1" width="${W - 2 * pad}" height="${Hh - 2}" class="pbg"/>
<path d="${path(up)}${path(dn.slice().reverse()).replace(/^M/, "L")}Z" class="ptube"/>
<path d="${path(pts)}" class="pline"/>
${crests.map((x) => `<line x1="${X(x).toFixed(1)}" x2="${X(x).toFixed(1)}" y1="2" y2="${Z(D.waveZ(x)).toFixed(1)}" class="pin2"/>`).join("")}
</svg><div class="pcap"><span>s = 0 (left end)</span><span>gas inlets: red · ${scale}</span><span>s = ${fmtLen(L)} ${unit()}</span></div>`;
}

// ------------------------------------------------------------------ parameter form
const rows = [];
function renderForm() {
  const host = $("#groups"); host.textContent = "";
  rows.length = 0;
  for (const G of GROUPS) {
    const card = el("section", { class: "card", id: "g-" + G.id }, el("h2", { text: G.title }), el("p", { class: "gintro", text: G.intro }));
    const list = el("div", { class: "plist" });
    card.append(list);
    if (G.id === "connector") card.insertBefore(uploadBox("connector"), list);
    for (const def of [...PARAMS, ...uploadDefs()].filter((d) => d.group === G.id)) list.append(paramRow(def));
    if (G.id === "connector" && conRec?.mode === "param" && !conRec.holes.length && P.connector.source !== "default") list.append(el("p", { class: "unote", text: "This connector has no screw holes, so there are no hole settings." }));
    if (G.id === "inlets") { card.append(inletEditor()); card.append(uploadBox("inlets")); }
    if (G.id === "vary") card.append(el("div", { class: "capplot", id: "capPlot" }));
    host.append(card);
  }
  refreshForm();
}

function paramRow(def) {
  const title = el("button", { class: "ptitle", type: "button", onclick: () => { const i = row.querySelector("input,select,.chip"); i?.focus(); } },
    el("span", { text: def.title }), def.sym ? el("i", { class: "sym", text: def.sym }) : null);
  const info = el("button", { class: "info", type: "button", title: "Explanation with animation", "aria-label": "Explain " + def.title, text: "ⓘ", onclick: () => explain(def, row) });
  const row = el("div", { class: "prow", "data-path": def.path });
  row.append(el("div", { class: "pt" }, title, info));
  let input;
  const reset = el("button", { class: "rst", type: "button", title: "Back to the Base Model value", "aria-label": "Reset " + def.title, text: "↺", onclick: () => { if (def.path === "connector.source") selectConnector("default"); else setValue(def, urValue(def)); } });
  if (def.kind === "len" || def.kind === "angle") {
    input = el("input", { type: "text", inputmode: "decimal", autocomplete: "off", spellcheck: "false", "aria-label": def.title });
    input.addEventListener("input", () => { const v = parseNum(input.value); if (v === null) { input.classList.add("bad"); return; } input.classList.remove("bad"); commit(def, def.kind === "len" ? fromDisp(v) : v, false); });
    input.addEventListener("change", () => refreshForm());
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") input.blur(); });
    row.append(el("div", { class: "pin" }, input, el("span", { class: "unit" }), reset));
    if (def.group === "connector" && def.kind === "len") {
      // slider from half to double the type's own value; the field above takes any value
      const sl = el("input", { type: "range", class: "pslider", min: "0", max: "1000", step: "1", "aria-label": def.title + " – slider" });
      const range = () => { const b = Math.abs(urValue(def)) || 1; return [b * 0.5, b * 2]; };
      sl.addEventListener("input", () => { const [lo, hi] = range(), v = +(lo + ((hi - lo) * sl.value) / 1000).toFixed(3); input.value = fmtLen(v); commit(def, v, false); });
      sl.addEventListener("change", () => refreshForm());
      row.append(sl);
      row.slider = () => { const [lo, hi] = range(), v = curValue(def); sl.value = String(Math.round(Math.max(0, Math.min(1, (v - lo) / (hi - lo))) * 1000)); };
      row.classList.add("withslider");
    }
  } else if (def.kind === "bool") {
    input = el("input", { type: "checkbox", role: "switch", "aria-label": def.title });
    input.addEventListener("change", () => commit(def, input.checked));
    row.append(el("label", { class: "switch" }, input, el("span", { class: "knob" })), reset);
  } else if (def.kind === "thread") {
    // hole size: a thread (tap drill) or a free diameter
    input = el("select", { "aria-label": def.title + " – thread" });
    const gm = el("optgroup", { label: "Metric (ISO 261, tap drill ISO 2306)" }), gu = el("optgroup", { label: "Unified (UNC/UNF, tap drill)" });
    for (const k of Object.keys(THREADS)) (k.startsWith("M") ? gm : gu).append(el("option", { value: k, text: k }));
    input.append(gm, gu);
    input.addEventListener("change", () => commit(def, input.value));
    const diaPath = def.path.replace(/thread$/, "dia");
    const dia = el("input", { type: "text", inputmode: "decimal", autocomplete: "off", spellcheck: "false", class: "dia", "aria-label": def.title + " – diameter" });
    dia.addEventListener("input", () => { const v = parseNum(dia.value); if (v === null || v <= 0) { dia.classList.add("bad"); return; } dia.classList.remove("bad"); setPath(P, diaPath, fromDisp(v)); commit(def, "custom", false); });
    dia.addEventListener("change", () => refreshForm());
    dia.addEventListener("keydown", (e) => { if (e.key === "Enter") dia.blur(); });
    const mode = (m) => {
      if (m === "dia") { commit(def, "custom"); }
      else { const d = getPath(P, diaPath); const best = Object.keys(THREADS).filter((k) => k.startsWith("M")).reduce((a, k) => (Math.abs(THREADS[k] - d) < Math.abs(THREADS[a] - d) ? k : a), "M3"); commit(def, best); }
    };
    const seg = el("div", { class: "seg mini", role: "group", "aria-label": "Hole size by" },
      el("button", { type: "button", "data-m": "thread", text: "Thread", onclick: () => mode("thread") }),
      el("button", { type: "button", "data-m": "dia", text: "Ø", title: "Free diameter", onclick: () => mode("dia") }));
    row.append(el("div", { class: "pin" }, seg, input, dia, el("span", { class: "unit tap" }), reset));
    row.dia = dia; row.seg = seg;
  } else if (def.kind === "periods") {
    // whole number of periods: − / + and the end type
    const val = el("span", { class: "pval" }), ends = el("span", { class: "pends" });
    const step = (d) => { const n = Math.max(1, (P.body.periods || 1) + d); commit(def, n); };
    input = el("div", { class: "pstep" }, el("button", { type: "button", class: "btn ghost sq", "aria-label": "One period less", text: "−", onclick: () => step(-1) }), val, el("button", { type: "button", class: "btn ghost sq", "aria-label": "One period more", text: "+", onclick: () => step(1) }), ends);
    row.append(input, reset);
    row.pval = val; row.pends = ends;
  } else if (def.kind === "choice") {
    input = el("select", { "aria-label": def.title });
    for (const [v, t] of def.options) input.append(el("option", { value: v, text: t }));
    input.addEventListener("change", () => (def.path === "connector.source" ? selectConnector(input.value) : commit(def, input.value)));
    row.append(el("div", { class: "pin" }, input, reset));
  } else if (def.kind === "num") {
    input = el("input", { type: "text", inputmode: "decimal", autocomplete: "off", spellcheck: "false", "aria-label": def.title });
    input.addEventListener("input", () => { const v = parseNum(input.value); if (v === null) { input.classList.add("bad"); return; } input.classList.remove("bad"); commit(def, v, false); });
    input.addEventListener("change", () => refreshForm());
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") input.blur(); });
    row.append(el("div", { class: "pin" }, input, el("span", { class: "unit", text: "–" }), reset));
  } else if (def.kind === "formula") {
    // a formula of s: checked while typing (safe parser, no code is run)
    input = el("input", { type: "text", autocomplete: "off", spellcheck: "false", class: "fx", "aria-label": def.title, placeholder: def.path.startsWith("vary.") ? "empty = constant" : "e.g. a0*cos(2*pi*(s - L/2)/p0)" });
    const msg = el("div", { class: "fxmsg", role: "status" });
    const check = () => { const t = input.value.trim(); const r = t ? checkFormula(t) : {}; msg.textContent = r.error ? r.error : ""; input.classList.toggle("bad", !!r.error); };
    input.addEventListener("input", () => { check(); commit(def, input.value, false); });
    input.addEventListener("change", () => refreshForm());
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") input.blur(); });
    row.append(el("div", { class: "pin fxpin" }, input, reset), msg, el("details", { class: "fxhelp" }, el("summary", { text: "Variables and functions" }), el("p", { text: FORMULA_HELP })));
    row.classList.add("wide");
    row.fxcheck = check;
  } else if (def.kind === "table") {
    const body = el("div", { class: "vtable" });
    input = body;
    const add = el("button", { type: "button", class: "btn ghost", text: "Add row", onclick: () => { const arr = clone(getPath(P, def.path)); arr.push(def.blank(P, arr)); commit(def, arr); } });
    row.append(body, el("div", { class: "iactions" }, add, reset));
    row.classList.add("wide");
    row.renderTable = () => {
      if (body.contains(document.activeElement)) return;
      const arr = getPath(P, def.path);
      body.textContent = "";
      body.style.setProperty("--cols", def.cols.length);
      body.append(el("div", { class: "vth" }, ...def.cols.map(([, t]) => el("span", { text: t + " (" + unit() + ")" })), el("span")));
      arr.forEach((rw, i) => {
        const cells = def.cols.map(([k, t]) => {
          const c = el("input", { type: "text", inputmode: "decimal", value: fmtLen(rw[k]), "aria-label": `Row ${i + 1}, ${t}` });
          c.addEventListener("input", () => { const v = parseNum(c.value); if (v === null) { c.classList.add("bad"); return; } c.classList.remove("bad"); const a2 = clone(getPath(P, def.path)); a2[i][k] = fromDisp(v); commit(def, a2, false); });
          c.addEventListener("change", () => refreshForm());
          c.addEventListener("keydown", (e) => { if (e.key === "Enter") c.blur(); });
          return c;
        });
        body.append(el("div", { class: "vtr" }, ...cells, el("button", { type: "button", class: "rm", "aria-label": `Remove row ${i + 1}`, text: "×", onclick: () => { const a2 = clone(getPath(P, def.path)); a2.splice(i, 1); commit(def, a2); } })));
      });
      if (!arr.length) body.append(el("p", { class: "unote", text: "No rows – add one." }));
    };
  } else if (def.kind === "holes") {
    const chips = el("div", { class: "chips" });
    def.labels.forEach((lab, i) => {
      const c = el("button", { type: "button", class: "chip", "aria-pressed": "true", text: lab, onclick: () => { const arr = clone(getPath(P, def.path)); arr[i] = !arr[i]; commit(def, arr); } });
      chips.append(c);
    });
    input = chips;
    row.append(chips, reset);
    row.classList.add("wide");
  }
  info.addEventListener("click", (e) => e.stopPropagation());
  rows.push({ def, row, input, reset });
  return row;
}
// settings of a recognised uploaded connector (rows created after the upload)
function uploadDefs() {
  if (!conRec || conRec.mode !== "param" || !upBase) return [];
  const src = P.connector.source, isKF = src === "kf", from = isKF ? "KF type" : "file";
  const show = (Q) => Q.connector.source === src;
  const prep = (Q) => { Q.connector.source = src; Q.connector.upload = clone(upBase); };
  const out = [], n = conRec.outer.length, nb = conRec.bore.length;
  conRec.outer.forEach((s, k) => {
    const where = n > 1 ? ` – section ${k + 1}${k === 0 ? " (bottom)" : k === n - 1 ? " (top)" : ""}` : "";
    if (s.editR) out.push({ path: `connector.upload.outer.${k}.dia`, group: "connector", title: `Outer diameter${where}`, kind: "len", showIf: show,
      desc: `Diameter of this straight outer wall of the ${isKF ? "KF type" : "uploaded"} connector (${from}: Ø${fmtLen(2 * s.r)} ${unit()}). Small chamfers and roundings at its ends move with it. The slider covers half to double the ${from} value; any other value can be typed.`,
      ex: { prep, names: ["connector"], mod: (Q) => { Q.connector.upload.outer[k].dia = +(upBase.outer[k].dia * 1.25).toFixed(3); }, view: "front", outer: true } });
    if (s.editH) out.push({ path: `connector.upload.outer.${k}.h`, group: "connector", title: `Straight height${where}`, kind: "len", showIf: show,
      desc: `Height of this straight outer wall (${from}: ${fmtLen(s.z1 - s.z0)} ${unit()}). Everything above it moves up or down with the change. The slider covers half to double the ${from} value; any other value can be typed.`,
      ex: { prep, names: ["connector"], mod: (Q) => { Q.connector.upload.outer[k].h = +(upBase.outer[k].h + 3).toFixed(3); }, view: "front", outer: true } });
  });
  conRec.bore.forEach((s, k) => {
    if (!s.editR) return;
    out.push({ path: `connector.upload.bore.${k}.dia`, group: "connector", title: nb > 1 ? `Bore diameter – bore ${k + 1}${k === 0 ? " (top)" : ""}` : "Bore diameter", kind: "len", showIf: show,
      desc: `Diameter of this straight bore inside the ${isKF ? "KF type" : "uploaded"} connector (${from}: Ø${fmtLen(2 * s.r)} ${unit()}). The slider covers half to double the ${from} value; any other value can be typed.`,
      ex: { prep, names: ["connector", "connectorVoids"], mod: (Q) => { Q.connector.upload.bore[k].dia = +(upBase.bore[k].dia * 0.8).toFixed(3); }, view: "front", clip: "y" } });
  });
  if (conRec.holes.length) {
    const hp = { prep, names: ["connector", "connectorVoids"], view: "iso", outer: true };
    out.push({ path: "connector.upload.holes.thread", group: "connector", title: "Screw hole size", kind: "thread", showIf: show,
      desc: "Thread of the screw holes found in the uploaded connector (tap drill diameter), or a free diameter (Ø; a hole whose diameter matches no thread is read in this way).",
      ex: { ...hp, mod: (Q) => { Q.connector.upload.holes.thread = "M4"; Q.connector.upload.holes.dia = THREADS.M4; } } });
    out.push({ path: "connector.upload.holes.on", group: "connector", title: "Screw holes", kind: "holes", labels: conRec.holes.map((h) => h.label), showIf: show,
      desc: "Holes found in the uploaded connector, at the positions from the file. A switched-off hole is filled with material.",
      ex: { ...hp, mod: (Q) => { Q.connector.upload.holes.on[0] = false; }, highlight: true } });
    out.push({ path: "connector.upload.holes.depth", group: "connector", title: "Screw hole depth", kind: "len", showIf: show,
      desc: "Depth of the screw holes from the connector top. Each hole keeps a vent pocket at its bottom.",
      ex: { ...hp, mod: (Q) => { Q.connector.upload.holes.depth = +(upBase.holes.depth * 0.6).toFixed(3); }, view: "front", clip: "y", outer: false } });
  }
  return out;
}
const urValue = (def) => (def.path === "$thickness" ? derive(URM).T
  : def.path.startsWith("connector.upload.") ? clone(getPath({ connector: { upload: upBase } }, def.path))
  : clone(getPath(URM, def.path)));
const curValue = (def) => (def.path === "$thickness" ? derive(P).T : getPath(P, def.path));
function setValue(def, v) { commit(def, v); refreshForm(); }
function commit(def, v, refresh = true) {
  if (stageMode === "help") setStageMode("live");
  if (def.path === "$thickness") {
    const s = P.sensor;
    s.depth = (v - derive(P).dRef - 2 * s.w) / 2;
  } else setPath(P, def.path, v);
  if (def.kind === "thread" && v !== "custom") setPath(P, def.path.replace(/thread$/, "dia"), THREADS[v]);
  // whole number of periods: the length is always N × p
  const b = P.body, pp = P.capillary.p;
  if (pp > 0) {
    if (def.path === "body.wholePeriods" && v && periodFixed()) b.periods = Math.max(1, Math.round(b.length / pp));
    if (def.path === "body.length" && b.wholePeriods && periodFixed()) b.periods = Math.max(1, Math.round(v / pp));
    enforceWhole();
  }
  if (refresh) refreshForm(); else refreshMarks();
  changed();
}
// whole periods need one constant period (not with a free centre-line formula or a period that changes)
const periodFixed = () => P.capillary.profile !== "formula" && !(P.vary.mode !== "const" && derive(P).cap.pVaries);
function enforceWhole() {
  const b = P.body, pp = P.capillary.p;
  if (b.wholePeriods && pp > 0 && b.periods >= 1 && periodFixed()) b.length = +(b.periods * pp).toFixed(9);
}
function refreshForm() {
  for (const { def, row, input } of rows) {
    const show = !def.showIf || def.showIf(P);
    row.hidden = !show;
    const v = curValue(def);
    if (def.kind === "len") { if (document.activeElement !== input) input.value = fmtLen(v); row.querySelector(".unit").textContent = unit(); row.slider?.(); }
    else if (def.kind === "angle") { if (document.activeElement !== input) input.value = trim(v, 4); row.querySelector(".unit").textContent = "°"; }
    else if (def.kind === "bool") input.checked = !!v;
    else if (def.kind === "thread") {
      const free = v === "custom", dd = free ? getPath(P, def.path.replace(/thread$/, "dia")) : THREADS[v];
      input.hidden = free; row.dia.hidden = !free;
      if (!free) input.value = v;
      if (free && document.activeElement !== row.dia) row.dia.value = fmtLen(dd);
      row.seg.querySelectorAll("button").forEach((bt) => bt.setAttribute("aria-pressed", String((bt.dataset.m === "dia") === free)));
      row.querySelector(".tap").textContent = free ? unit() : `Ø${trim(toDisp(dd), isIn() ? 4 : 2)}`;
    }
    else if (def.kind === "periods") { row.pval.textContent = String(v); row.pends.textContent = v % 2 ? "ends in valleys" : "ends on crests"; }
    else if (def.kind === "choice") input.value = v;
    else if (def.kind === "num") { if (document.activeElement !== input) input.value = trim(v, 4); }
    else if (def.kind === "formula") { if (document.activeElement !== input) input.value = v || ""; row.fxcheck(); }
    else if (def.kind === "table") row.renderTable();
    else if (def.kind === "holes") [...input.children].forEach((c, i) => c.setAttribute("aria-pressed", String(!!v[i])));
  }
  refreshMarks();
  renderInlets();
  drawCapPlot();
  for (const u of ["connector", "inlets"]) refreshUpload(u);
  document.querySelectorAll("[data-units]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.units === P.units)));
}
function refreshMarks() {
  for (const { def, row } of rows) {
    const same = JSON.stringify(curValue(def)) === JSON.stringify(urValue(def)) || (typeof curValue(def) === "number" && Math.abs(curValue(def) - urValue(def)) < 1e-9);
    row.classList.toggle("changed", !same);
  }
  const D = derive(P);
  $("#label").textContent = D.label;
  $("#liveLabel").textContent = D.label;
  $("#labelResult").textContent = D.label;
  const v = validate(P, D, vctx());
  showIssues(v);
  return v;
}

// ------------------------------------------------------------------ issues → jump to the parameter
function issueItem(it, kind) {
  const li = el("li", { class: kind }, el("button", { type: "button", class: "jump", title: "Go to the parameter", onclick: () => goToParam(it.paths) }, el("span", { text: it.msg }), el("span", { class: "go", "aria-hidden": "true", text: "→" })));
  const lines = kind === "err" ? rangeLines(it) : [];
  if (lines.length) {
    const ul = el("ul", { class: "ranges" });
    ul.append(el("li", { class: "rhead", text: "What you can change (one at a time, the others as they are):" }));
    for (const ln of lines) ul.append(el("li", {}, el("button", { type: "button", class: "range", title: "Go to the parameter", onclick: () => goToParam([ln.path]) }, el("span", { text: ln.text }), el("span", { class: "go", "aria-hidden": "true", text: "→" }))));
    li.append(ul);
  }
  return li;
}

// ------------------------------------------------------------------ allowed ranges for an error
const rangeCache = new Map();
let rangeTimer = null, lastIssues = null;
const rangeKey = (e) => JSON.stringify(P) + "|" + e.msg;
function paramName(path) {
  if (path === "$thickness") return "Thickness T";
  const d = [...PARAMS, ...uploadDefs()].find((x) => x.path === path);
  if (!d) return path;
  return d.sym ? `${d.title} ${d.sym}` : `${d.title} (${GROUP_TITLE[d.group] || d.group})`;
}
const dec = () => (isIn() ? 4 : 3);
const upTo = (mm) => { const f = 10 ** dec(); return trim(Math.floor(toDisp(mm) * f + 1e-7) / f, dec()); };
const downTo = (mm) => { const f = 10 ** dec(); return trim(Math.ceil(toDisp(mm) * f - 1e-7) / f, dec()); };
const angUp = (v) => trim(Math.floor(v * 1000 + 1e-7) / 1000, 3), angDown = (v) => trim(Math.ceil(v * 1000 - 1e-7) / 1000, 3);
function fmtInterval(r, ang) {
  const u = ang ? "°" : " " + unit(), lo = ang ? angDown(r.lo) : downTo(r.lo), hi = ang ? angUp(r.hi) : upTo(r.hi);
  const hasLo = r.lo > -Infinity && !(r.loOpen && r.lo <= 0), hasHi = r.hi < Infinity;
  let t = hasLo && hasHi ? `${lo} … ${hi}${u}` : hasHi ? `up to ${hi}${u}` + (r.loOpen ? " (above 0)" : "") : hasLo ? `from ${lo}${u}` : "any value";
  const why = [];
  if (hasLo && r.loRule) why.push(`minimum set by: ${r.loRule}`);
  if (hasHi && r.hiRule) why.push(`maximum set by: ${r.hiRule}`);
  return t + (why.length ? ` – ${why.join("; ")}` : "");
}
function rangeLines(e) {
  if (!e.paths || !e.rule) return [];
  const rs = rangeCache.get(rangeKey(e));
  if (!rs) return [];
  const out = [];
  for (const r of rs) {
    if (r.kind === "len" || r.kind === "angle") {
      const now = r.kind === "angle" ? `${trim(r.cur, 3)}°` : `${fmtLen(r.cur)} ${unit()}`;
      out.push({ path: r.path, text: `${paramName(r.path)}${r.sub ? " – " + r.sub : ""} (now ${now}): ${fmtInterval(r, r.kind === "angle")}` });
    } else if (r.kind === "none") {
      const ang = !!r.path.match(/draft|angle/);
      const parts = (r.parts || []).map((q) => `${q.rule} needs ${fmtInterval({ ...q, loRule: null, hiRule: null, loOpen: false }, ang)}`);
      out.push({ path: r.path, text: `${paramName(r.path)}: no value fixes this on its own, the limits contradict each other – ${parts.length ? parts.join("; ") : "limited by: " + r.rules.join("; ")}. Change one of the other parameters as well.` });
    }
    else if (r.kind === "thread") {
      const met = r.allowed.filter((k) => k.startsWith("M")), uni = r.allowed.length - met.length;
      out.push({ path: r.path, text: r.allowed.length ? `${paramName(r.path)} (now ${r.cur}): ${met.length ? (met.length > 1 ? `${met[0]} … ${met[met.length - 1]}` : met[0]) : "no metric thread"}${uni ? ` and ${uni} unified thread${uni > 1 ? "s" : ""}` : ""} fit` : `${paramName(r.path)}: no thread fits – change one of the other parameters.` });
    } else if (r.kind === "bool") {
      if (r.fixes) out.push({ path: r.path, text: `${paramName(r.path)}: switching it ${r.cur ? "off" : "on"} fixes this.` });
    } else if (r.kind === "inlet") {
      const it = `Gas inlet at crest ${r.crest0}`;
      if (r.crest !== undefined) out.push({ path: "$inlets", text: r.crest ? `${it}: crest number ${P.inlets.mode === "pairs" ? `0 … ${r.crest.hi} (±)` : `${r.crest.lo} … ${r.crest.hi}`}${r.crest.rule ? ` – limit set by: ${r.crest.rule}` : ""}` : `${it}: no crest number works.` });
      if (r.dia !== undefined) out.push({ path: "$inlets", text: r.dia ? `${it}, diameter (now ${fmtLen(r.dia0)} ${unit()}): ${fmtInterval(r.dia, false)}` : `${it}: no diameter fixes this on its own.` });
    }
  }
  return out;
}
// the search runs in its own worker: with a free-form centre line it can take a few seconds
let rangeWorker = null, rangeJob = 0, rangeBusy = false;
function startRangeWorker() {
  rangeWorker = new Worker(new URL("ranges.js", document.baseURI), { type: "module" });
  rangeWorker.onmessage = (ev) => {
    if (ev.data.id !== rangeJob) return;
    rangeBusy = false;
    if (rangeCache.size > 200) rangeCache.clear();
    for (const [key, r] of ev.data.out) rangeCache.set(key, r);
    if (lastIssues) showIssues(lastIssues);
  };
  rangeWorker.onerror = () => { rangeBusy = false; };
}
function scheduleRanges(v) {
  clearTimeout(rangeTimer);
  const todo = v.errors.filter((e) => e.rule && !rangeCache.has(rangeKey(e)));
  if (!todo.length) return;
  rangeTimer = setTimeout(() => {
    if (rangeBusy) { rangeWorker.terminate(); rangeWorker = null; } // a newer state: drop the old search
    if (!rangeWorker) startRangeWorker();
    rangeJob++; rangeBusy = true;
    const errors = todo.map((e) => ({ ...JSON.parse(JSON.stringify(e)), cacheKey: rangeKey(e) }));
    rangeWorker.postMessage({ id: rangeJob, P: JSON.parse(JSON.stringify(P)), ctx: JSON.parse(JSON.stringify(vctx())), errors });
  }, 220);
}
function buildIssueMsg(b) {
  const titles = [...new Set((b.paths || []).map((p) => (p === "$inlets" ? "Inlets on wave crests" : p === "$connector" ? "Connector settings" : p === "$thickness" ? "Thickness" : rows.find((r) => r.def.path === p)?.def.title)).filter(Boolean))];
  return `${b.msg}${titles.length ? ` Change one of these: ${titles.join(", ")}.` : ""} The kernel gives no exact limit for this kind of failure, so no allowed range can be shown – change one value in small steps, or go back towards the Base Model value with ↺.`;
}
function showIssues(v) {
  lastIssues = v;
  scheduleRanges(v);
  if (buildIssue) v = { ...v, errors: [...v.errors, { msg: buildIssueMsg(buildIssue), paths: buildIssue.paths }] };
  for (const id of ["#issues", "#stageIssues", "#resultErrors"]) {
    const box = $(id);
    const errsOnly = id === "#resultErrors";
    const sig = JSON.stringify([v.errors.map((e) => [e.msg, rangeCache.has(rangeKey(e))]), errsOnly ? [] : v.warnings.map((w) => w.msg), P.units]);
    if (box.dataset.sig === sig) continue; // keep the buttons alive (a click right after typing must still land)
    box.dataset.sig = sig; box.textContent = "";
    for (const e of v.errors) box.append(issueItem(e, "err"));
    if (!errsOnly) for (const w of v.warnings) box.append(issueItem(w, "warn"));
    box.hidden = !box.children.length;
  }
  $("#issueCount").textContent = v.errors.length ? `${v.errors.length} error${v.errors.length > 1 ? "s" : ""}` : v.warnings.length ? `${v.warnings.length} warning${v.warnings.length > 1 ? "s" : ""}` : "No issues";
  $("#issueCount").dataset.kind = v.errors.length ? "err" : v.warnings.length ? "warn" : "ok";
  $("#stage").classList.toggle("haserr", v.errors.length > 0);
}
function goToParam(paths) {
  let target = null;
  for (const p of paths || []) {
    if (p === "$inlets") { target = inletHost; break; }
    if (p === "$connector") { target = document.querySelector("#g-connector .upload") || $("#g-connector"); break; }
    const r = rows.find((x) => x.def.path === p && !x.row.hidden);
    if (r) { target = r.row; break; }
  }
  if (!target) return;
  target.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center" });
  target.classList.remove("flash"); void target.offsetWidth; target.classList.add("flash");
  const inp = target.querySelector("input,select,.chip");
  setTimeout(() => inp?.focus({ preventScroll: true }), 350);
}

// ------------------------------------------------------------------ gas inlet editor
let inletHost;
function inletEditor() {
  inletHost = el("div", { class: "inlets" });
  return inletHost;
}
function renderInlets() {
  if (!inletHost) return;
  const I = P.inlets; inletHost.textContent = "";
  const Dn = derive(P);
  const posTxt = (k) => {
    const f = (x) => (Number.isFinite(x) ? fmtLen(x) : "–");
    if (I.mode !== "pairs" || !k) return f(Dn.crestX(k)) + " " + unit();
    const a = Dn.crestX(-k), b = Dn.crestX(k);
    return (Math.abs(a + b) < 1e-6 ? "±" + f(Math.abs(b)) : `${f(a)} / ${f(b)}`) + " " + unit();
  };
  const head = el("div", { class: "ihead" },
    el("div", { class: "pt" }, el("span", { class: "ptitle", text: "Inlets on wave crests" }), el("button", { class: "info", type: "button", title: "Explanation with animation", "aria-label": "Explain the gas inlets", text: "ⓘ", onclick: (e) => explain(INLET_EX, e.currentTarget.closest(".inlets")) })),
    el("div", { class: "seg", role: "group", "aria-label": "Inlet mode" },
      el("button", { type: "button", "aria-pressed": String(I.mode === "pairs"), text: "Symmetric pairs", onclick: () => setMode("pairs") }),
      el("button", { type: "button", "aria-pressed": String(I.mode === "single"), text: "Single", onclick: () => setMode("single") })));
  inletHost.append(head);
  const tbl = el("div", { class: "itable" }, el("div", { class: "ith" }, el("span", { text: "Crest" }), el("span", { text: "Position" }), el("span", { text: "Diameter" }), el("span")));
  I.list.forEach((it, i) => {
    const crest = el("input", { type: "text", inputmode: "numeric", value: String(it.crest), "aria-label": "Crest number" });
    crest.addEventListener("change", () => { const v = parseNum(crest.value); if (v === null) return; I.list[i].crest = Math.round(I.mode === "pairs" ? Math.abs(v) : v); changed(); refreshForm(); });
    const dia = el("input", { type: "text", inputmode: "decimal", value: fmtLen(it.dia), "aria-label": "Inlet diameter" });
    dia.addEventListener("input", () => { const v = parseNum(dia.value); if (v === null || v <= 0) return; I.list[i].dia = fromDisp(v); changed(); refreshMarks(); });
    dia.addEventListener("change", () => refreshForm());
    tbl.append(el("div", { class: "itr" }, crest, el("span", { class: "ipos", text: posTxt(it.crest) }),
      el("div", { class: "pin" }, dia, el("span", { class: "unit", text: unit() })),
      el("button", { type: "button", class: "rm", "aria-label": "Remove inlet", text: "×", onclick: () => { I.list.splice(i, 1); changed(); refreshForm(); } })));
  });
  inletHost.append(tbl);
  inletHost.append(el("div", { class: "iactions" },
    el("button", { type: "button", class: "btn ghost", text: "Add inlet", onclick: () => { const used = new Set(I.list.map((t) => t.crest)); let k = 1; while (used.has(k)) k++; I.list.push({ crest: k, dia: I.mainDia }); changed(); refreshForm(); } }),
    el("button", { type: "button", class: "btn ghost", text: "Equalize flow", title: "Suggest diameters for equal flow (Hagen–Poiseuille)", onclick: equalize }),
    el("span", { class: "hint", text: Dn.plain ? `Crest 0 = centre, crest 1 = one period (${fmtLen(P.capillary.p)} ${unit()}) out.` : "Crest 0 = the crest nearest the centre, counted outwards along the centre line. Position = distance from the body centre." })));
}
function setMode(m) {
  const I = P.inlets; if (I.mode === m) return;
  if (m === "single") I.list = I.list.flatMap((t) => (t.crest === 0 ? [t] : [{ crest: -Math.abs(t.crest), dia: t.dia }, { crest: Math.abs(t.crest), dia: t.dia }]));
  else { const seen = new Map(); for (const t of I.list) { const k = Math.abs(t.crest); if (!seen.has(k)) seen.set(k, { crest: k, dia: t.dia }); } I.list = [...seen.values()]; }
  I.mode = m; changed(); refreshForm();
}
function equalize() {
  const D = derive(P), I = P.inlets;
  if (!I.list.length) return;
  const len = (k) => { const pl = inletPolyline(P, D, k); let L = 0; for (let i = 1; i < pl.length; i++) L += Math.hypot(pl[i][0] - pl[i - 1][0], pl[i][1] - pl[i - 1][1]); return L; };
  const Ls = I.list.map((t) => len(t.crest));
  const ref = Ls.indexOf(Math.min(...Ls));
  const dRef = I.list[ref].dia;
  I.list.forEach((t, i) => { t.dia = +(dRef * Math.pow(Ls[i] / Ls[ref], 0.25)).toFixed(3); });
  toast(`Diameters set for equal flow resistance (reference: crest ${I.list[ref].crest}, Ø${fmtLen(dRef)} ${unit()}).`);
  changed(); refreshForm();
}

// ------------------------------------------------------------------ uploads
const uploads = {};
// ------------------------------------------------------------------ connector type: LNF (Base Model), KF, own STEP file
let kfLoading = null;
function ensureKF() {
  if (conStore.kf) return Promise.resolve(conStore.kf);
  if (!kfLoading) kfLoading = (async () => {
    const buf = await (await fetch("assets/kf_connector.step.txt")).arrayBuffer();
    const r = await call("uploadConnector", { buffer: buf, name: "KF type", slot: "kf" }, [buf]);
    conStore.kf = { rec: r.rec, base: r.rec?.mode === "param" ? initialConnectorEdits(r.rec) : null, edits: null, name: "KF type" };
    return conStore.kf;
  })().catch((e) => { kfLoading = null; throw e; });
  return kfLoading;
}
// switch the connector, keeping the edits of the one left
function activateConnector(src) {
  const old = P.connector.source;
  if (conStore[old] && P.connector.upload) conStore[old].edits = clone(P.connector.upload);
  const st = conStore[src];
  if (src !== "default" && !st) src = "default";
  P.connector.source = src;
  conRec = st?.rec || null; upBase = st?.base ? clone(st.base) : null;
  P.connector.upload = st ? clone(st.edits || st.base) : null;
  if (src === "upload") connectorName = st.name;
}
async function selectConnector(src) {
  if (src === P.connector.source) return;
  if (src === "upload" && !conStore.upload) { refreshForm(); uploads.connector?.box.querySelector("input[type=file]").click(); return; }
  try {
    if (src === "kf") { toast("Loading the KF type connector…"); await ensureKF(); }
    activateConnector(src);
    renderForm(); changed();
  } catch (e) { toast("The KF type connector could not be loaded: " + e.message, true); refreshForm(); }
}

function uploadBox(kind) {
  const inp = el("input", { type: "file", accept: ".step,.stp,.STEP,.STP", hidden: true });
  const name = el("span", { class: "uname" });
  const clear = el("button", { type: "button", class: "btn ghost", text: kind === "connector" ? "Use standard connector" : "Use standard routing", onclick: () => clearUpload(kind) });
  const box = el("div", { class: "upload" },
    el("div", { class: "utext" }, el("strong", { text: kind === "connector" ? "Replace the connector" : "Take the inlet routing from a STEP model" }), el("p", { text: UPLOAD_EX[kind] })),
    el("div", { class: "uact" }, el("button", { type: "button", class: "btn", text: "Upload STEP…", onclick: () => inp.click() }), name, clear), inp);
  inp.addEventListener("change", async () => {
    const f = inp.files[0]; if (!f) return;
    const buf = await f.arrayBuffer();
    name.textContent = "Reading " + f.name + "…";
    try {
      if (kind === "connector") {
        const r = await call("uploadConnector", { buffer: buf, name: f.name, slot: "upload" }, [buf]);
        connectorName = f.name;
        conStore.upload = { rec: r.rec, base: r.rec?.mode === "param" ? initialConnectorEdits(r.rec) : null, edits: null, name: f.name };
        activateConnector("upload");
        renderForm();
        toast(`Connector taken from ${f.name}: height ${fmtLen(r.height)}, width ${fmtLen(r.width)} ${unit()}${r.portBelow > 0 ? `, port funnel ${fmtLen(r.portBelow)} ${unit()} below the body top taken along` : ""}. ${conRec?.mode === "param" ? "Its settings are shown below and can be changed." : "It is used exactly as uploaded."}`);
      }
      else { const r = await call("uploadInlets", { buffer: buf }, [buf]); inletName = f.name; P.inlets.path = r.template.path; if (r.template.bendR) P.inlets.bendR = +r.template.bendR.toFixed(4); toast(`Inlet routing taken from ${f.name}: ${r.template.path.length} corner point${r.template.path.length === 1 ? "" : "s"}.`); }
      changed(); refreshForm();
    } catch (e) { name.textContent = ""; toast("This STEP file could not be used: " + e.message, true); }
    inp.value = "";
  });
  const detail = el("p", { class: "udetail", hidden: true });
  if (kind === "connector") box.querySelector(".utext").append(detail);
  uploads[kind] = { box, name, clear, detail: kind === "connector" ? detail : null };
  return box;
}
async function clearUpload(kind) {
  if (kind === "connector") { await call("clearConnector"); connectorName = null; conStore.upload = null; if (P.connector.source === "upload") activateConnector("default"); renderForm(); }
  else { inletName = null; P.inlets.path = null; }
  changed(); refreshForm();
}
function refreshUpload(kind) {
  const u = uploads[kind]; if (!u) return;
  if (kind === "connector") u.box.hidden = P.connector.source !== "upload";
  const on = kind === "connector" ? P.connector.source === "upload" && !!conStore.upload : !!P.inlets.path;
  u.name.textContent = on ? "In use: " + (kind === "connector" ? connectorName : inletName || "uploaded routing") : "";
  u.clear.hidden = !on;
  if (u.detail) {
    let t = "";
    if (on && conRec?.mode === "param") {
      const n = conRec.outer.length, b = conRec.bore.length, h = conRec.holes.length;
      const fixedR = [...conRec.outer, ...conRec.bore].filter((x) => !x.editR).length;
      t = `Recognised: a round connector with ${n} straight outer section${n === 1 ? "" : "s"}, ${b ? `${b} bore${b === 1 ? "" : "s"}` : "no straight bore"} and ${h ? `${h} screw hole${h === 1 ? "" : "s"} (${conRec.holes[0].thread === "custom" ? "Ø" + fmtLen(2 * conRec.holes[0].r) + " " + unit() : conRec.holes[0].thread})` : "no screw holes"}. The settings below are read from this file; ↺ goes back to the file value.${fixedR ? ` ${fixedR} wall${fixedR === 1 ? "" : "s"} next to a large rounded transition keep their diameter.` : ""}`;
    } else if (on && conRec) t = `Used exactly as uploaded – its shape can't be edited here because ${conRec.reason}.`;
    u.detail.textContent = t; u.detail.hidden = !t;
  }
}

// ------------------------------------------------------------------ title block entries (kept in this browser)
const DRAW_KEYS = ["owner", "creator", "approver", "status", "material"];
let drawing = {};
try { drawing = JSON.parse(localStorage.getItem("capillaryShaper.drawing") || "{}") || {}; } catch (e) { drawing = {}; }
for (const k of DRAW_KEYS) {
  const inp = document.getElementById("tb_" + k);
  if (!inp) continue;
  inp.value = drawing[k] || "";
  inp.addEventListener("input", () => { drawing[k] = inp.value.trim(); try { localStorage.setItem("capillaryShaper.drawing", JSON.stringify(drawing)); } catch (e) { /* storage unavailable */ } });
}

// ------------------------------------------------------------------ build loop
let buildTimer = null, engineReady = false, curBuild = 0;
function changed() {
  clearTimeout(buildTimer);
  buildTimer = setTimeout(rebuild, 350);
  setState("Changes pending…", true);
}
function setState(t, busy) {
  $("#resultState").textContent = t; $("#liveSub").textContent = t;
  $("#result").classList.toggle("busy", !!busy); $("#stage").classList.toggle("busy", !!busy);
}
async function rebuild() {
  if (!engineReady) return;
  const v = validate(P, derive(P), vctx());
  if (v.errors.length) { setState("Not updated – fix the errors in red first.", false); setExports(false); return; }
  const snap = clone(P);
  if (buildIssue) { buildIssue = null; refreshMarks(); }
  setState("Building your model…", true);
  const { id, promise } = callId("build", { P: snap });
  curBuild = id;
  try {
    const r = await promise;
    if (id !== curBuild || r.superseded) return;
    if (r.failed) { setState("Not updated – fix the errors in red first.", false); return; }
    if (r.stage === "final") onBuildStage({ ...r, id });
    if (r.checks) showChecks(r.checks);
  } catch (e) {
    if (id !== curBuild) return;
    buildIssue = { msg: e.paths ? e.message : "The model could not be built: " + e.message, paths: e.paths || [] };
    refreshMarks();
    setState("Not updated – see the error in red.", false); setExports(false);
  }
}
function onBuildStage(m) {
  if (m.id !== curBuild) return;
  liveMesh = m.mesh;
  lastBuild = { P: clone(P), ...m };
  renderLive();
  showResult(m);
  if (m.stage === "preview") setState("Updated – adding the engraving…", true);
  else { setState(`Built in ${(m.ms / 1000).toFixed(1)} s · volume ${trim(isIn() ? m.volume / INCH ** 3 : m.volume, isIn() ? 4 : 1)} ${unit()}³`, false); setExports(true); }
}
function setExports(on) { document.querySelectorAll("[data-export]").forEach((b) => (b.disabled = !on)); }

// ------------------------------------------------------------------ result viewer
const rv = makeViewer($("#resultView"), { preserve: true });
let firstResult = true;
function showResult(r) {
  rv.add("model", r.mesh, { color: COLORS.body, edgeColor: COLORS.edge, edgeOpacity: $("#tEdges").checked ? 0.55 : 0, clip: true, capColor: 0x9cc7ff });
  if (firstResult) { rv.view("iso"); firstResult = false; }
  updateSectionRange();
  clearMeasure();
}
function showChecks(checks) {
  const box = $("#checks"); box.textContent = "";
  for (const c of [...checks].sort((a, b) => a.d - b.d).slice(0, 6))
    box.append(el("li", { class: c.level }, el("button", { type: "button", class: "jump", title: "Go to the parameter", onclick: () => goToParam(c.paths) },
      el("b", { text: `${fmtLen(c.d)} ${unit()}` }), el("span", { text: c.name }), el("span", { class: "go", "aria-hidden": "true", text: "→" }))));
}
function updateSectionRange() {
  const ax = $("#secAxis").value, s = $("#secPos");
  if (ax === "off" || !lastBuild) { rv.setClip(null); s.disabled = true; $("#secVal").textContent = ""; return; }
  const bb = rv.bounds(["model"]); const i = { x: "x", y: "y", z: "z" }[ax];
  s.disabled = false; s.min = bb.min[i]; s.max = bb.max[i]; s.step = (bb.max[i] - bb.min[i]) / 400;
  if (s.dataset.axis !== ax) { s.value = ax === "z" ? (bb.min[i] + bb.max[i]) / 2 : 0.001; s.dataset.axis = ax; }
  rv.setClip(ax, +s.value, $("#secFlip").checked);
  $("#secVal").textContent = `${ax.toUpperCase()} = ${fmtLen(+s.value)} ${unit()}`;
}
// measuring
let mpts = [], mObjs = [];
function clearMeasure() { mpts = []; mObjs.forEach((o) => rv.scene.remove(o)); mObjs = []; $("#readout").textContent = "Click on the model: face type and diameter. Measure mode: click two points."; rv.request(); }
function marker(p, color) {
  const g = new THREE.Mesh(new THREE.SphereGeometry(rv.radius * 0.008, 16, 12), new THREE.MeshBasicMaterial({ color, depthTest: false }));
  g.position.copy(p); g.renderOrder = 10; rv.scene.add(g); mObjs.push(g); rv.request();
}
function faceAt(hit) {
  const m = hit.object.userData.meshData; if (!m?.faceGroups) return null;
  const tri = hit.faceIndex * 3;
  for (const fg of m.faceGroups) if (tri >= fg.start && tri < fg.start + fg.count) return m.faces?.[fg.faceId] || m.faces?.[m.faceGroups.indexOf(fg)];
  return null;
}
$("#resultView").addEventListener("click", (ev) => {
  if (!lastBuild || rv.controls._moved) return;
  const hit = rv.pick(ev, ["model"]);
  if (!hit) return;
  if (hit.object.material.side === THREE.BackSide && !$("#tMeasure").checked) { $("#readout").textContent = `Inside the material (section cut) · x ${fmtLen(hit.point.x)}, y ${fmtLen(hit.point.y)}, z ${fmtLen(hit.point.z)} ${unit()}`; return; }
  const f = faceAt(hit);
  let info = "";
  if (f) info = f.type === "cylinder" ? `Cylinder Ø${fmtLen(2 * f.r)} ${unit()} (r ${fmtLen(f.r)})` : f.type === "plane" ? "Plane face" : f.type === "torus" ? "Toroidal face (bend)" : f.type === "cone" ? "Conical face" : f.type === "freeform" ? "Free-form face (sweep or text)" : "Face";
  const p = hit.point;
  const pos = `x ${fmtLen(p.x)}, y ${fmtLen(p.y)}, z ${fmtLen(p.z)} ${unit()}`;
  if ($("#tMeasure").checked) {
    if (mpts.length >= 2) clearMeasure();
    mpts.push(p.clone()); marker(p, mpts.length === 1 ? 0x8fc1ff : 0xffffff);
    if (mpts.length === 2) {
      const [a, b] = mpts, d = a.distanceTo(b);
      const lg = new THREE.BufferGeometry().setFromPoints([a, b]);
      const ln = new THREE.Line(lg, new THREE.LineBasicMaterial({ color: 0xffffff, depthTest: false })); ln.renderOrder = 9; rv.scene.add(ln); mObjs.push(ln); rv.request();
      $("#readout").textContent = `Distance ${fmtLen(d)} ${unit()}  ·  Δx ${fmtLen(Math.abs(b.x - a.x))}  Δy ${fmtLen(Math.abs(b.y - a.y))}  Δz ${fmtLen(Math.abs(b.z - a.z))} ${unit()}`;
    } else $("#readout").textContent = `Point 1: ${pos}. ${info}. Click a second point.`;
  } else $("#readout").textContent = `${info || "Face"} · ${pos}`;
});
// distinguish click from drag
rv.renderer.domElement.addEventListener("pointerdown", (e) => { rv.controls._down = [e.clientX, e.clientY]; rv.controls._moved = false; });
rv.renderer.domElement.addEventListener("pointermove", (e) => { if (rv.controls._down && Math.hypot(e.clientX - rv.controls._down[0], e.clientY - rv.controls._down[1]) > 4) rv.controls._moved = true; });

// ------------------------------------------------------------------ files
let downloads = null;
(async () => { try { if (window.claude?.use) downloads = await window.claude.use("downloads"); } catch (e) { downloads = null; } })();
async function saveFile(name, mime, data) {
  const blob = data instanceof Blob ? data : new Blob([data], { type: mime });
  if (downloads) {
    try { await downloads.save({ filename: name, data: blob }); return true; }
    catch (e) { if (e?.code === "declined") return false; if (!["unavailable", "not_granted", "capability_disabled", "capability_removed"].includes(e?.code)) { toast("Saving failed: " + (e?.message || e?.code), true); return false; } }
  }
  const a = el("a", { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return true;
}
async function doExport(kinds, zip = false, btn) {
  const old = btn.textContent; btn.disabled = true; btn.textContent = "Preparing…";
  try {
    const r = await call("export", { P: clone(P), kinds, zip, drawing: { ...drawing } });
    for (const f of r.files) await saveFile(f.name, f.mime, f.data);
  } catch (e) { toast("Export failed: " + e.message, true); }
  btn.textContent = old; btn.disabled = false;
}
document.querySelectorAll("[data-export]").forEach((b) => b.addEventListener("click", () => {
  const k = b.dataset.export;
  if (k === "all") doExport(["step", "stl", "pdf", "report", "json"], true, b); else doExport([k], false, b);
}));
$("#shot").addEventListener("click", () => {
  const url = rv.screenshot($("#shotWhite").checked ? 0xffffff : undefined);
  if (!url) return toast("Screenshots need the 3D view, which is unavailable in this browser.", true);
  fetch(url).then((r) => r.blob()).then((b) => saveFile(`${derive(P).fileBase}_view.png`, "image/png", b));
});
$("#urmStep").addEventListener("click", async () => { const r = await fetch("assets/Urmodell.step.txt"); saveFile("Base_Model.step", "model/step", await r.blob()); });
$("#loadJson").addEventListener("change", async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try { const j = JSON.parse(await f.text()); const np = j.parameters || j;
    // deep merge onto the current defaults, so files from older versions get the new fields
    const merge = (b, o) => { for (const [k, v] of Object.entries(o || {})) b[k] = v && typeof v === "object" && !Array.isArray(v) && b[k] && typeof b[k] === "object" && !Array.isArray(b[k]) ? merge(b[k], v) : v; return b; };
    P = merge(defaults(), np); enforceWhole();
    if (P.connector.source === "upload" && !conStore.upload) { P.connector.source = "default"; toast("The file used an own connector STEP – upload it again to use it.", true); }
    if (P.connector.source === "kf") await ensureKF();
    // connector edits only fit the connector they were made for
    const src = P.connector.source, st = conStore[src], up = P.connector.upload;
    const fits = st && up && st.rec?.mode === "param" && up.outer?.length === st.rec.outer.length && up.bore?.length === st.rec.bore.length && (up.holes?.on?.length || 0) === st.rec.holes.length;
    if (st) st.edits = fits ? clone(up) : null;
    activateConnector(src);
    changed(); refreshForm(); toast("Parameters loaded from " + f.name + "."); }
  catch (err) { toast("This file is not a Capillary Shaper parameter file.", true); }
  e.target.value = "";
});
$("#resetAll").addEventListener("click", () => { const u = P.units; P = defaults(); P.units = u; if (conStore.kf) conStore.kf.edits = null; clearUpload("connector"); activateConnector("default"); changed(); refreshForm(); toast("All parameters are back at the Base Model values."); });
document.querySelectorAll("[data-units]").forEach((b) => b.addEventListener("click", () => { P.units = b.dataset.units; refreshForm(); changed(); }));
// blueprint preview
$("#bpPreview").addEventListener("click", async (e) => {
  const b = e.currentTarget, old = b.textContent; b.disabled = true; b.textContent = "Drawing the sheets…";
  try {
    const r = await call("preview", { P: clone(P), drawing: { ...drawing } });
    const host = $("#bpSheets"); host.textContent = "";
    r.svgs.forEach((svg, i) => {
      const url = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
      host.append(el("button", { type: "button", class: "sheet", "aria-label": `Open sheet ${i + 1}`, onclick: () => openSheet(url, i) }, el("img", { src: url, alt: `Blueprint sheet ${i + 1}` }), el("span", { text: `Sheet ${i + 1} of ${r.svgs.length}` })));
    });
  } catch (err) { toast("Blueprint failed: " + err.message, true); }
  b.disabled = false; b.textContent = old;
});
function openSheet(url, i) { $("#sheetImg").src = url; $("#sheetCap").textContent = `Blueprint sheet ${i + 1}`; $("#sheetDlg").showModal(); }
$("#sheetClose").addEventListener("click", () => $("#sheetDlg").close());

// result tools
document.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => rv.view(b.dataset.view, ["model"])));
document.querySelectorAll("[data-sview]").forEach((b) => b.addEventListener("click", () => { stageView = b.dataset.sview; stage.view(b.dataset.sview); }));
document.querySelectorAll("[data-smode]").forEach((b) => b.addEventListener("click", () => setStageMode(b.dataset.smode)));
$("#helpBack").addEventListener("click", () => setStageMode("live"));
$("#secAxis").addEventListener("change", updateSectionRange);
$("#secPos").addEventListener("input", updateSectionRange);
$("#secFlip").addEventListener("change", updateSectionRange);
$("#tEdges").addEventListener("change", () => { const g = rv.groups.model; g?.traverse((o) => { if (o.isLineSegments) o.material.opacity = $("#tEdges").checked ? (rv.xray ? 0.9 : 0.55) : 0; }); rv.request(); });
$("#tMeasure").addEventListener("change", clearMeasure);
$("#stageXray").addEventListener("change", (e) => stage.setXray(e.target.checked));
$("#rvXray").addEventListener("change", (e) => rv.setXray(e.target.checked));
let toastTimer;
function toast(t, bad = false) { const b = $("#toast"); b.textContent = t; b.dataset.kind = bad ? "bad" : "ok"; b.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => (b.hidden = true), 5200); }

window.__cs = { get stage() { return stage; }, get rv() { return rv; } };
// ------------------------------------------------------------------ start
renderForm();
setExports(false);
loadUrmodell().catch((e) => setStatus("error", "Could not load the Base Model preview: " + e.message));
setStatus("busy", "Loading the CAD engine…");
call("init", { base: document.baseURI }).then((r) => {
  engineReady = true;
  $("#loadBar").style.width = "100%";
  setStatus("ok", `CAD engine ready (${(r.ms / 1000).toFixed(1)} s)${r.fontReady ? "" : " · engraving font missing"}`);
  rebuild();
}).catch((e) => setStatus("error", "The CAD engine could not start: " + e.message));
