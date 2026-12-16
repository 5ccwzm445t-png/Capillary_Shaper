// Capillary Shaper – page logic
import * as THREE from "three";
import { defaults, derive, validate, THREADS, holeDia, inletPolyline, inletCrests, INCH } from "./model.js";
import { GROUPS, PARAMS, INLET_EX, UPLOAD_EX } from "./params.js";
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

// ------------------------------------------------------------------ worker
const worker = new Worker(new URL("worker.js", document.baseURI), { type: "module" });
let seq = 0; const pending = new Map();
worker.onmessage = (e) => {
  const m = e.data;
  if (m.type === "progress") return onProgress(m);
  if (m.type === "buildStage") return onBuildStage(m);
  const p = pending.get(m.id); if (!p) return;
  pending.delete(m.id);
  m.ok ? p.res(m) : p.rej(new Error(m.error || "Worker error"));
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
  ex.mod(after);
  // example values
  if (def.path && !def.path.startsWith("$") && def.kind !== "holes") {
    const a = getPath(before, def.path), b = getPath(after, def.path);
    if (a !== b) $("#exVals").textContent = `Base Model ${fmtVal(def, a)}  →  example ${fmtVal(def, b)}`;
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
  $("#exNote").textContent = ex.highlight ? "Shown on the Base Model. Red: what disappears when you switch this." : "Shown on the Base Model. Blue: Base Model value. Red: an example change.";
}
function fmtVal(def, v) {
  if (def.kind === "len") return `${fmtLen(v)} ${unit()}`;
  if (def.kind === "angle") return `${trim(v, 3)}°`;
  if (def.kind === "bool") return v ? "on" : "off";
  if (def.kind === "thread") return `${v} (Ø${trim(toDisp(THREADS[v]), isIn() ? 4 : 2)} ${unit()})`;
  return String(v);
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
    for (const def of PARAMS.filter((d) => d.group === G.id)) list.append(paramRow(def));
    if (G.id === "inlets") { card.append(inletEditor()); card.append(uploadBox("inlets")); }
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
  const reset = el("button", { class: "rst", type: "button", title: "Back to the Base Model value", "aria-label": "Reset " + def.title, text: "↺", onclick: () => { setValue(def, urValue(def)); } });
  if (def.kind === "len" || def.kind === "angle") {
    input = el("input", { type: "text", inputmode: "decimal", autocomplete: "off", spellcheck: "false", "aria-label": def.title });
    input.addEventListener("input", () => { const v = parseNum(input.value); if (v === null) { input.classList.add("bad"); return; } input.classList.remove("bad"); commit(def, def.kind === "len" ? fromDisp(v) : v, false); });
    input.addEventListener("change", () => refreshForm());
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") input.blur(); });
    row.append(el("div", { class: "pin" }, input, el("span", { class: "unit" }), reset));
  } else if (def.kind === "bool") {
    input = el("input", { type: "checkbox", role: "switch", "aria-label": def.title });
    input.addEventListener("change", () => commit(def, input.checked));
    row.append(el("label", { class: "switch" }, input, el("span", { class: "knob" })), reset);
  } else if (def.kind === "thread") {
    input = el("select", { "aria-label": def.title });
    const gm = el("optgroup", { label: "Metric (ISO 261, tap drill ISO 2306)" }), gu = el("optgroup", { label: "Unified (UNC/UNF, tap drill)" });
    for (const k of Object.keys(THREADS)) (k.startsWith("M") ? gm : gu).append(el("option", { value: k, text: k }));
    input.append(gm, gu);
    input.addEventListener("change", () => commit(def, input.value));
    row.append(el("div", { class: "pin" }, input, el("span", { class: "unit tap" }), reset));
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
const urValue = (def) => (def.path === "$thickness" ? derive(URM).T : clone(getPath(URM, def.path)));
const curValue = (def) => (def.path === "$thickness" ? derive(P).T : getPath(P, def.path));
function setValue(def, v) { commit(def, v); refreshForm(); }
function commit(def, v, refresh = true) {
  if (stageMode === "help") setStageMode("live");
  if (def.path === "$thickness") {
    const c = P.capillary, s = P.sensor;
    s.depth = (v - c.d - 2 * s.w) / 2;
  } else setPath(P, def.path, v);
  if (def.path === "sensor.holes.thread" || def.path === "endHoles.thread" || def.path === "connector.holes.thread") setPath(P, def.path.replace("thread", "dia"), THREADS[v]);
  if (refresh) refreshForm(); else refreshMarks();
  changed();
}
function refreshForm() {
  for (const { def, row, input } of rows) {
    const show = !def.showIf || def.showIf(P);
    row.hidden = !show;
    const v = curValue(def);
    if (def.kind === "len") { if (document.activeElement !== input) input.value = fmtLen(v); row.querySelector(".unit").textContent = unit(); }
    else if (def.kind === "angle") { if (document.activeElement !== input) input.value = trim(v, 4); row.querySelector(".unit").textContent = "°"; }
    else if (def.kind === "bool") input.checked = !!v;
    else if (def.kind === "thread") { input.value = v; row.querySelector(".tap").textContent = `Ø${trim(toDisp(THREADS[v]), isIn() ? 4 : 2)}`; }
    else if (def.kind === "holes") [...input.children].forEach((c, i) => c.setAttribute("aria-pressed", String(!!v[i])));
  }
  refreshMarks();
  renderInlets();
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
  const v = validate(P, D);
  showIssues(v);
  return v;
}

// ------------------------------------------------------------------ issues → jump to the parameter
function issueItem(it, kind) {
  return el("li", { class: kind }, el("button", { type: "button", class: "jump", title: "Go to the parameter", onclick: () => goToParam(it.paths) }, el("span", { text: it.msg }), el("span", { class: "go", "aria-hidden": "true", text: "→" })));
}
function showIssues(v) {
  for (const id of ["#issues", "#stageIssues", "#resultErrors"]) {
    const box = $(id);
    const errsOnly = id === "#resultErrors";
    const sig = JSON.stringify([v.errors.map((e) => e.msg), errsOnly ? [] : v.warnings.map((w) => w.msg)]);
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
    const x = it.crest * P.capillary.p;
    tbl.append(el("div", { class: "itr" }, crest, el("span", { class: "ipos", text: (I.mode === "pairs" && it.crest ? "±" : "") + fmtLen(Math.abs(x) * Math.sign(I.mode === "pairs" ? 1 : x || 1)) + " " + unit() }),
      el("div", { class: "pin" }, dia, el("span", { class: "unit", text: unit() })),
      el("button", { type: "button", class: "rm", "aria-label": "Remove inlet", text: "×", onclick: () => { I.list.splice(i, 1); changed(); refreshForm(); } })));
  });
  inletHost.append(tbl);
  inletHost.append(el("div", { class: "iactions" },
    el("button", { type: "button", class: "btn ghost", text: "Add inlet", onclick: () => { const used = new Set(I.list.map((t) => t.crest)); let k = 1; while (used.has(k)) k++; I.list.push({ crest: k, dia: I.mainDia }); changed(); refreshForm(); } }),
    el("button", { type: "button", class: "btn ghost", text: "Equalize flow", title: "Suggest diameters for equal flow (Hagen–Poiseuille)", onclick: equalize }),
    el("span", { class: "hint", text: `Crest 0 = centre, crest 1 = one period (${fmtLen(P.capillary.p)} ${unit()}) out.` })));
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
      if (kind === "connector") { const r = await call("uploadConnector", { buffer: buf, name: f.name }, [buf]); connectorName = f.name; P.connector.source = "upload"; toast(`Connector taken from ${f.name}: height ${fmtLen(r.height)}, width ${fmtLen(r.width)} ${unit()}${r.portBelow > 0 ? `, port funnel ${fmtLen(r.portBelow)} ${unit()} below the body top taken along` : ""}.`); }
      else { const r = await call("uploadInlets", { buffer: buf }, [buf]); inletName = f.name; P.inlets.path = r.template.path; if (r.template.bendR) P.inlets.bendR = +r.template.bendR.toFixed(4); toast(`Inlet routing taken from ${f.name}: ${r.template.path.length} corner point${r.template.path.length === 1 ? "" : "s"}.`); }
      changed(); refreshForm();
    } catch (e) { name.textContent = ""; toast("This STEP file could not be used: " + e.message, true); }
    inp.value = "";
  });
  uploads[kind] = { box, name, clear };
  return box;
}
async function clearUpload(kind) {
  if (kind === "connector") { await call("clearConnector"); connectorName = null; P.connector.source = "default"; }
  else { inletName = null; P.inlets.path = null; }
  changed(); refreshForm();
}
function refreshUpload(kind) {
  const u = uploads[kind]; if (!u) return;
  const on = kind === "connector" ? P.connector.source === "upload" : !!P.inlets.path;
  u.name.textContent = on ? "In use: " + (kind === "connector" ? connectorName : inletName || "uploaded routing") : "";
  u.clear.hidden = !on;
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
  const v = validate(P, derive(P));
  if (v.errors.length) { setState("Not updated – fix the errors in red first.", false); setExports(false); return; }
  const snap = clone(P);
  setState("Building your model…", true);
  const { id, promise } = callId("build", { P: snap });
  curBuild = id;
  try {
    const r = await promise;
    if (id !== curBuild || r.superseded) return;
    if (r.failed) { setState("Not updated – fix the errors in red first.", false); return; }
    if (r.stage === "final") onBuildStage({ ...r, id });
    if (r.checks) showChecks(r.checks);
  } catch (e) { if (id === curBuild) { setState("Build failed: " + e.message, false); setExports(false); } }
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
    const r = await call("export", { P: clone(P), kinds, zip });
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
  try { const j = JSON.parse(await f.text()); const np = j.parameters || j; const base = defaults(); P = Object.assign(base, np); if (P.connector.source === "upload" && !connectorName) P.connector.source = "default"; changed(); refreshForm(); toast("Parameters loaded from " + f.name + "."); }
  catch (err) { toast("This file is not a Capillary Shaper parameter file.", true); }
  e.target.value = "";
});
$("#resetAll").addEventListener("click", () => { const u = P.units; P = defaults(); P.units = u; clearUpload("connector"); changed(); refreshForm(); toast("All parameters are back at the Base Model values."); });
document.querySelectorAll("[data-units]").forEach((b) => b.addEventListener("click", () => { P.units = b.dataset.units; refreshForm(); changed(); }));
// blueprint preview
$("#bpPreview").addEventListener("click", async (e) => {
  const b = e.currentTarget, old = b.textContent; b.disabled = true; b.textContent = "Drawing the sheets…";
  try {
    const r = await call("preview", { P: clone(P) });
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
