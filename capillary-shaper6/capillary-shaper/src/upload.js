// Capillary Shaper – reading uploaded STEP models (connector, gas-inlet routing)

function surfInfo(OC, face) {
  const a = new OC.BRepAdaptor_Surface(face.wrapped, true);
  const t = a.GetType();
  const T = OC.GeomAbs_SurfaceType;
  const vec = (p) => [p.X(), p.Y(), p.Z()];
  if (t === T.GeomAbs_Plane) {
    const ax = a.Plane().Axis();
    let n = vec(ax.Direction());
    if ((face.wrapped.Orientation ? face.wrapped.Orientation() : face.wrapped.Orientation_1()) === OC.TopAbs_Orientation.TopAbs_REVERSED) n = n.map((v) => -v);
    return { type: "plane", n, loc: vec(ax.Location()) };
  }
  if (t === T.GeomAbs_Cylinder) {
    const c = a.Cylinder(), ax = c.Axis();
    return { type: "cyl", r: c.Radius(), loc: vec(ax.Location()), dir: vec(ax.Direction()) };
  }
  if (t === T.GeomAbs_Torus) {
    // gp_Torus is not bound in this build: reconstruct from surface samples.
    // u = angle around the main axis, v = angle around the tube.
    const P = (u, v) => vec(a.Value(u, v));
    const tubeCentre = (u) => { const c = [0, 0, 0]; for (let k = 0; k < 8; k++) { const q = P(u, (k * Math.PI) / 4); c[0] += q[0] / 8; c[1] += q[1] / 8; c[2] += q[2] / 8; } return c; };
    const u0 = a.FirstUParameter(), u1 = a.LastUParameter();
    const A = tubeCentre(u0), B = tubeCentre((u0 + u1) / 2), C = tubeCentre(u1);
    const sub = (p, q) => [p[0] - q[0], p[1] - q[1], p[2] - q[2]], dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
    const cross = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
    const ab = sub(B, A), ac = sub(C, A), n = cross(ab, ac), nn = dot(n, n);
    // circumcentre of A, B, C
    const t1 = cross(n, ab), t2 = cross(ac, n);
    const k1 = dot(ac, ac) / (2 * nn), k2 = dot(ab, ab) / (2 * nn);
    const cen = [A[0] + t1[0] * k1 + t2[0] * k2, A[1] + t1[1] * k1 + t2[1] * k2, A[2] + t1[2] * k1 + t2[2] * k2];
    const Rmaj = Math.sqrt(dot(sub(A, cen), sub(A, cen)));
    const rmin = Math.sqrt(dot(sub(P(u0, 0), A), sub(P(u0, 0), A)));
    const len = Math.sqrt(nn);
    return { type: "torus", R: Rmaj, r: rmin, loc: cen, dir: n.map((v) => v / len) };
  }
  return { type: "other" };
}

const bboxOf = (s) => { const b = s.boundingBox.bounds; return { min: b[0], max: b[1] }; };

// Body top: found from the two flat end faces of the block (normal ±X at the x extremes).
// Their upper edge is the body top, their middle the body centre. This works whatever the
// connector looks like (a wide flange can have more upward area than the body top itself).
export function findBodyTop(R, OC, shape) {
  const bb = bboxOf(shape), ends = [];
  for (const f of shape.faces) {
    const s = surfInfo(OC, f);
    if (s.type !== "plane" || Math.abs(Math.abs(s.n[0]) - 1) > 1e-6) continue;
    const b = bboxOf(f);
    if (Math.abs(b.min[0] - bb.min[0]) < 1e-3 || Math.abs(b.max[0] - bb.max[0]) < 1e-3) ends.push(b);
  }
  if (ends.length) {
    const zTop = Math.max(...ends.map((b) => b.max[2]));
    const y0 = Math.min(...ends.map((b) => b.min[1])), y1 = Math.max(...ends.map((b) => b.max[1]));
    const z0 = Math.min(...ends.map((b) => b.min[2]));
    return { z: zTop, cx: (bb.min[0] + bb.max[0]) / 2, cy: (y0 + y1) / 2, zBottom: z0, from: "end faces" };
  }
  // fallback: the upward planar level with the largest area
  const levels = new Map();
  for (const f of shape.faces) {
    const s = surfInfo(OC, f);
    if (s.type !== "plane" || s.n[2] < 0.999) continue;
    const z = Math.round(bboxOf(f).min[2] * 1e4) / 1e4;
    const e = levels.get(z) || { area: 0, faces: [] };
    e.area += R.measureArea(f); e.faces.push(f); levels.set(z, e);
  }
  let best = null;
  for (const [z, e] of levels) if (!best || e.area > best.e.area) best = { z, e };
  if (!best) throw new Error("No body found: the model needs a block with flat end faces at both ends of the capillary (along X).");
  return { z: best.z, cx: (bb.min[0] + bb.max[0]) / 2, cy: (bb.min[1] + bb.max[1]) / 2, from: "largest upward face" };
}

// Connector = everything above the body top, plus the part of its gas port that reaches below the
// body top (a funnel or fillet at the port bottom). Returned in model coordinates for a body of height H.
export function extractConnector(R, OC, shape, H) {
  const top = findBodyTop(R, OC, shape);
  const b = bboxOf(shape);
  if (b.max[2] - top.z < 0.05) throw new Error("Nothing above the top face of the body: the model has no connector. The connector must stand on the top face (+Z).");
  const keep = R.makeBox([b.min[0] - 1, b.min[1] - 1, top.z], [b.max[0] + 1, b.max[1] + 1, b.max[2] + 1]);
  const move = [-top.cx, -top.cy, H / 2 - top.z];
  const solid = shape.clone().intersect(keep).translate(move);
  // the uploaded model's main inlet radius: smallest cylinder on the axis that reaches the body top from below
  const onAxis = (fb) => Math.hypot((fb.min[0] + fb.max[0]) / 2 - top.cx, (fb.min[1] + fb.max[1]) / 2 - top.cy) <= 0.05;
  let rMain = Infinity;
  for (const f of shape.faces) {
    const s = surfInfo(OC, f), fb = bboxOf(f);
    if (s.type === "cyl" && Math.abs(s.dir[2]) > 0.999 && onAxis(fb) && fb.min[2] < top.z - 1e-3 && fb.max[2] <= top.z + 1e-3) rMain = Math.min(rMain, s.r);
  }
  // port faces that start at the body top and continue downwards (funnel, fillet, counterbore), wider than the main inlet
  let zLow = top.z, rTop = 0;
  for (const f of shape.faces) {
    const s = surfInfo(OC, f);
    if (!["cyl", "torus", "cone", "other"].includes(s.type)) continue;
    const fb = bboxOf(f);
    if (fb.max[2] < top.z - 1e-3 || fb.min[2] >= top.z - 1e-3) continue;
    const cx = (fb.min[0] + fb.max[0]) / 2 - top.cx, cy = (fb.min[1] + fb.max[1]) / 2 - top.cy;
    const w = Math.max(fb.max[0] - fb.min[0], fb.max[1] - fb.min[1]);
    if (Math.hypot(cx, cy) > 0.05 || w > 20) continue; // only rotationally symmetric faces on the axis
    if (w / 2 <= (isFinite(rMain) ? rMain : 0) + 0.05) continue; // the plain main inlet is not part of the port
    zLow = Math.min(zLow, fb.min[2]); rTop = Math.max(rTop, w / 2);
  }
  const voids = [];
  let portBelow = 0;
  if (zLow < top.z - 1e-3) {
    const depth = top.z - zLow;
    const region = R.makeCylinder(rTop + 0.5, depth + 0.02, [top.cx, top.cy, zLow - 0.01], [0, 0, 1]);
    const v = region.cut(shape.clone());
    if (R.measureVolume(v) > 1e-6) { voids.push(v.translate(move)); portBelow = depth; }
  }
  const cb = solid.boundingBox.bounds;
  return { solid, voids, info: { height: b.max[2] - top.z, width: cb[1][0] - cb[0][0], depth: cb[1][1] - cb[0][1], portBelow, topFrom: top.from } };
}

// Gas-inlet routing template from an uploaded model.
// Returns normalised corner points [[u,v],...] with u = x / x_crest and v = (z - z_top) / (z_crest - z_top),
// plus the bend radius found in the model.
export function extractInletTemplate(R, OC, shape) {
  const top = findBodyTop(R, OC, shape);
  const tubes = [], tori = [];
  for (const f of shape.faces) {
    const s = surfInfo(OC, f);
    if (s.type === "cyl" && Math.abs(s.loc[1] - top.cy) < 1e-3 && Math.abs(s.dir[1]) < 1e-6 && bboxOf(f).max[2] <= top.z + 1e-3) tubes.push({ f, ...s, bb: bboxOf(f) });
    if (s.type === "torus" && Math.abs(s.loc[1] - top.cy) < 1e-3 && Math.abs(Math.abs(s.dir[1]) - 1) < 1e-4) tori.push({ f, ...s, bb: bboxOf(f) });
  }
  if (!tubes.length) throw new Error("No circular channels found in the mid-plane of the uploaded model.");
  const bb = bboxOf(shape), Lx = bb.max[0] - bb.min[0];
  // capillary: tubes along X that are long, or the tori with the largest minor radius
  const capR = Math.max(...tubes.map((t) => t.r), ...tori.map((t) => t.r));
  const isCap = (t) => Math.abs(t.r - capR) < 1e-6 && (Math.abs(t.dir?.[0] ?? 0) > 0.999 || t.type === "torus");
  // inlet straight segments: cylinders with smaller radius than the capillary, clipped to the face extent
  const segs = tubes.filter((t) => t.r < capR - 1e-6).map((t) => {
    const d = [t.dir[0], t.dir[2]], o = [t.loc[0] - top.cx, t.loc[2]];
    const corners = [];
    for (const x of [t.bb.min[0], t.bb.max[0]]) for (const z of [t.bb.min[2], t.bb.max[2]]) corners.push([x - top.cx, z]);
    const proj = corners.map((p) => (p[0] - o[0]) * d[0] + (p[1] - o[1]) * d[1]);
    const t0 = Math.min(...proj), t1 = Math.max(...proj);
    return { r: t.r, a: [o[0] + d[0] * t0, o[1] + d[1] * t0], b: [o[0] + d[0] * t1, o[1] + d[1] * t1], d };
  });
  // terminal drop: vertical segment with the largest |x| on the +x side (fall back to -x mirrored)
  let side = 1;
  let drops = segs.filter((s) => Math.abs(s.d[0]) < 1e-6 && s.a[0] > 1e-3);
  if (!drops.length) { side = -1; drops = segs.filter((s) => Math.abs(s.d[0]) < 1e-6 && s.a[0] < -1e-3); }
  if (!drops.length) throw new Error("No gas-inlet drop into the capillary found.");
  const drop = drops.sort((p, q) => Math.abs(q.a[0]) - Math.abs(p.a[0]))[0];
  const xc = drop.a[0];
  // walk back from the drop towards x = 0, always taking the nearest segment end
  const used = new Set([drop]), chain = [drop];
  let cur = drop;
  const hi = (s) => (s.a[1] > s.b[1] ? s.a : s.b), lo = (s) => (s.a[1] > s.b[1] ? s.b : s.a);
  for (let guard = 0; guard < 20; guard++) {
    const p = hi(cur);
    if (Math.abs(p[0]) < 1e-3 && Math.abs(cur.d[0]) < 1e-6) break; // reached the main inlet
    let best = null, bd = Infinity;
    for (const s of segs) {
      if (used.has(s) || Math.sign(s.a[0] + s.b[0]) === -side && Math.abs(s.a[0]) > 1e-3 && Math.abs(s.b[0]) > 1e-3) continue;
      const q = lo(s), dd = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (dd < bd) { bd = dd; best = s; }
    }
    if (!best || bd > 10) break;
    used.add(best); chain.unshift(best); cur = best;
  }
  // corners = intersections of consecutive segment lines
  const inter = (s1, s2) => {
    const [x1, z1] = s1.a, [dx1, dz1] = s1.d, [x2, z2] = s2.a, [dx2, dz2] = s2.d;
    const den = dx1 * dz2 - dz1 * dx2;
    if (Math.abs(den) < 1e-9) return null;
    const t = ((x2 - x1) * dz2 - (z2 - z1) * dx2) / den;
    return [x1 + dx1 * t, z1 + dz1 * t];
  };
  const corners = [];
  for (let i = 0; i + 1 < chain.length; i++) { const c = inter(chain[i], chain[i + 1]); if (c) corners.push(c); }
  // capillary crest height at x_crest
  let zCap = null;
  for (const t of tori) if (Math.abs(t.r - capR) < 1e-6 && Math.abs(t.loc[0] - top.cx - xc) < 1e-2) {
    const zc = t.loc[2]; zCap = zc + (zc < lo(drop)[1] ? t.R : -t.R);
  }
  if (zCap === null) {
    const straight = tubes.find((t) => isCap(t) && t.type === "cyl");
    zCap = straight ? straight.loc[2] : lo(drop)[1];
  }
  const zTop = top.z;
  const bends = tori.filter((t) => t.r < capR - 1e-6).map((t) => t.R);
  return {
    path: corners.map(([x, z]) => [x / xc, (z - zTop) / (zCap - zTop)]),
    bendR: bends.length ? bends[0] : null,
    crestX: xc * side, segments: chain.length,
  };
}

// ---------------------------------------------------------------- connector recognition
// con: extractConnector(..., H = 0), i.e. body top at z = 0 and the port axis on the Z axis.
// Result mode "param": a body of revolution (lines and arcs in its profile) with vertical blind holes –
// rebuilt from the profile, so diameters, heights and holes can be edited.
// Result mode "fixed": used exactly as uploaded; reason says why.
export function recognizeConnector(R, OC, B, con, threads) {
  const S = con.solid, V = R.measureVolume(S), bb = bboxOf(S);
  const tolV = 1e-4 * V + 0.02;
  const fixed = (reason) => ({ mode: "fixed", reason, height: bb.max[2], rMax: Math.max(...[bb.min[0], bb.max[0], bb.min[1], bb.max[1]].map(Math.abs)) });
  const T = OC.GeomAbs_SurfaceType;
  const centred = (fb) => Math.abs(fb.min[0] + fb.max[0]) < 2e-4 && Math.abs(fb.min[1] + fb.max[1]) < 2e-4 && Math.abs((fb.max[0] - fb.min[0]) - (fb.max[1] - fb.min[1])) < 2e-4;
  // 1) faces that are not part of a body of revolution about Z occupy angular ranges
  const busy = [];
  for (const f of S.faces) {
    const a = new OC.BRepAdaptor_Surface(f.wrapped, true), t = a.GetType(), fb = bboxOf(f);
    let ok = false;
    if (t === T.GeomAbs_Plane) { const d = a.Plane().Axis().Direction(); ok = Math.abs(Math.abs(d.Z()) - 1) < 1e-6 && centred(fb); }
    else if (t === T.GeomAbs_Cylinder) { const c = a.Cylinder(), d = c.Axis().Direction(), l = c.Axis().Location(); ok = Math.abs(Math.abs(d.Z()) - 1) < 1e-6 && Math.hypot(l.X(), l.Y()) < 1e-4; }
    else ok = centred(fb);
    a.delete();
    if (ok) continue;
    if (fb.min[0] < 0 && fb.max[0] > 0 && fb.min[1] < 0 && fb.max[1] > 0) return fixed("parts of it are not rotationally symmetric about the port axis");
    const angs = [];
    for (const x of [fb.min[0], fb.max[0]]) for (const y of [fb.min[1], fb.max[1]]) angs.push(Math.atan2(y, x));
    angs.sort((p, q) => p - q);
    // smallest arc that covers all corners = circle minus the largest gap between them
    let gi = angs.length - 1, gap = angs[0] + 2 * Math.PI - angs[angs.length - 1];
    for (let i = 0; i + 1 < angs.length; i++) if (angs[i + 1] - angs[i] > gap) { gap = angs[i + 1] - angs[i]; gi = i; }
    const start = angs[(gi + 1) % angs.length];
    busy.push([start, start + 2 * Math.PI - gap]);
  }
  // 2) section angle in the middle of the largest free gap
  let phi = 0.123;
  if (busy.length) {
    const ev = [];
    for (const [a0, a1] of busy) { const s0 = ((a0 % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI); ev.push([s0, s0 + (a1 - a0)]); }
    ev.sort((p, q) => p[0] - q[0]);
    const merged = [];
    for (const iv of ev) { const l = merged[merged.length - 1]; if (l && iv[0] <= l[1]) l[1] = Math.max(l[1], iv[1]); else merged.push([...iv]); }
    let best = -1;
    for (let i = 0; i < merged.length; i++) {
      const end = merged[i][1], next = i + 1 < merged.length ? merged[i + 1][0] : merged[0][0] + 2 * Math.PI;
      if (next - end > best) { best = next - end; phi = end + (next - end) / 2; }
    }
    if (best < (2 * Math.PI) / 180) return fixed("no section through its axis is free of holes or other features");
  }
  // 3) profile = section in the half-plane at angle phi
  const W = Math.max(...[bb.min[0], bb.max[0], bb.min[1], bb.max[1]].map(Math.abs)) + 2;
  let prof = null;
  for (const yCut of [0, -0.002]) {
    try {
      const rot = S.clone().rotate((-phi * 180) / Math.PI, [0, 0, 0], [0, 0, 1]);
      const q = rot.intersect(R.makeBox([0, -W, bb.min[2] - 1], [W, yCut, bb.max[2] + 1]));
      const faces = q.faces.filter((f) => { const fb = bboxOf(f); return Math.abs(fb.min[1] - yCut) < 1e-6 && Math.abs(fb.max[1] - yCut) < 1e-6 && fb.min[0] > -1e-6; });
      if (faces.length === 1) { prof = faces[0]; break; }
      if (faces.length > 1) return fixed("its cross-section has several separate parts");
    } catch (e) { /* try a section slightly off the plane */ }
  }
  if (!prof) return fixed("its cross-section could not be read");
  const wires = prof.wires;
  if (wires.length !== 1) return fixed("it has a closed cavity inside");
  const raw = [];
  for (const e of wires[0].edges) {
    const g = e.geomType, p0 = e.startPoint, p1 = e.endPoint;
    if (g !== "LINE" && g !== "CIRCLE") return fixed("its profile contains curves other than straight lines and circular arcs");
    const rec = { a: [p0.x, p0.z], b: [p1.x, p1.z] };
    if (g === "CIRCLE") { const m = e.pointAt(0.5); rec.m = [m.x, m.z]; }
    if (Math.hypot(rec.a[0] - rec.b[0], rec.a[1] - rec.b[1]) > 1e-7) raw.push(rec);
  }
  // chain the edges into one loop
  const same = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-5;
  const loop = [raw.shift()];
  while (raw.length) {
    const end = loop[loop.length - 1].b;
    const i = raw.findIndex((e) => same(e.a, end) || same(e.b, end));
    if (i < 0) return fixed("its profile is not one closed outline");
    const e = raw.splice(i, 1)[0];
    loop.push(same(e.a, end) ? e : { a: e.b, b: e.a, m: e.m });
  }
  // merge collinear neighbouring lines, snap tiny noise
  const snap = (v) => Math.round(v * 1e6) / 1e6;
  let edges = [];
  for (const e of loop) {
    const l = edges[edges.length - 1];
    if (l && !l.m && !e.m) {
      const d1 = [l.b[0] - l.a[0], l.b[1] - l.a[1]], d2 = [e.b[0] - e.a[0], e.b[1] - e.a[1]];
      if (Math.abs(d1[0] * d2[1] - d1[1] * d2[0]) < 1e-9 * Math.hypot(...d1) * Math.hypot(...d2) * 1e3 && d1[0] * d2[0] + d1[1] * d2[1] > 0) { l.b = e.b; continue; }
    }
    edges.push({ a: e.a, b: e.b, m: e.m || null });
  }
  edges = edges.map((e) => ({ a: e.a.map(snap), b: e.b.map(snap), m: e.m ? e.m.map(snap) : null }));
  edges.forEach((e, i) => { e.b = [...edges[(i + 1) % edges.length].a]; });
  // 4) rebuild and compare with the upload
  let Srev;
  try { Srev = B.profileSolid(edges); } catch (e) { return fixed("its profile could not be rebuilt"); }
  let extra = 0, voidsFile = null;
  try { extra = R.measureVolume(S.clone().cut(Srev.clone())); voidsFile = Srev.clone().cut(S.clone()); } catch (e) { return fixed("it could not be compared with its rebuilt profile"); }
  if (extra > tolV) return fixed("parts of it are not rotationally symmetric about the port axis");
  const comps = (voidsFile.solids && voidsFile.solids.length ? voidsFile.solids : [voidsFile]).filter((c) => { try { return R.measureVolume(c) > tolV; } catch (e) { return false; } });
  // volume balance: rebuilt body of revolution minus the voids must give the uploaded volume
  const vVoids = comps.reduce((acc, c) => acc + R.measureVolume(c), 0);
  if (Math.abs(R.measureVolume(Srev) - vVoids - V) > tolV * 3) return fixed("it could not be matched with a rebuilt body of revolution");
  // 5) every remaining void must be a vertical blind hole (with optional chamfer, drill tip and vent pocket)
  const rOut = Math.max(...edges.map((e) => e.a[0]));
  const holes = [];
  for (const c of comps) {
    const cb = bboxOf(c), cyls = [], cones = [], vents = [];
    for (const f of c.faces) {
      const a = new OC.BRepAdaptor_Surface(f.wrapped, true), t = a.GetType(), fb = bboxOf(f);
      if (t === T.GeomAbs_Cylinder) { const cy = a.Cylinder(), d = cy.Axis().Direction(), l = cy.Axis().Location(); if (Math.abs(Math.abs(d.Z()) - 1) < 1e-6) cyls.push({ x: l.X(), y: l.Y(), r: cy.Radius(), fb }); }
      else if (t === T.GeomAbs_Cone) cones.push({ fb });
      else if (t === T.GeomAbs_Plane) { const d = a.Plane().Axis().Direction(), l = a.Plane().Axis().Location(); if (Math.abs(d.Z()) < 1e-6) vents.push({ n: [d.X(), d.Y()], p: [l.X(), l.Y()], fb }); }
      a.delete();
    }
    const offAxis = cyls.filter((q) => Math.hypot(q.x, q.y) > 1e-3);
    const axes = [...new Set(offAxis.map((q) => `${q.x.toFixed(3)},${q.y.toFixed(3)}`))];
    const radii = [...new Set(offAxis.map((q) => q.r.toFixed(4)))];
    if (axes.length !== 1 || radii.length !== 1) return fixed("it has cut features that are not simple vertical holes");
    const main = offAxis.reduce((p, q) => (q.fb.max[2] - q.fb.min[2] > p.fb.max[2] - p.fb.min[2] ? q : p));
    const zc0 = Math.min(...offAxis.map((q) => q.fb.min[2])), zTop = cb.max[2];
    const around = (fb) => Math.hypot((fb.min[0] + fb.max[0]) / 2 - main.x, (fb.min[1] + fb.max[1]) / 2 - main.y) < 1e-3;
    let chamfer = 0, tipH = 0;
    for (const k of cones) {
      if (!around(k.fb)) continue;
      if (Math.abs(k.fb.max[2] - zTop) < 1e-4) chamfer = Math.max(chamfer, (k.fb.max[0] - k.fb.min[0]) / 2 - main.r);
      else if (Math.abs(k.fb.max[2] - zc0) < 1e-4) tipH = Math.max(tipH, zc0 - k.fb.min[2]);
    }
    let vent = null;
    if (vents.length) {
      const n = vents[0].n, d0 = [-n[1], n[0]];
      const far = vents.reduce((acc, v) => [acc[0] + (v.fb.min[0] + v.fb.max[0]) / 2, acc[1] + (v.fb.min[1] + v.fb.max[1]) / 2], [0, 0]).map((v) => v / vents.length);
      const dir = d0[0] * (far[0] - main.x) + d0[1] * (far[1] - main.y) >= 0 ? d0 : [-d0[0], -d0[1]];
      const offs = vents.filter((v) => Math.abs(v.n[0] * n[0] + v.n[1] * n[1]) > 0.999).map((v) => v.p[0] * n[0] + v.p[1] * n[1]);
      const w = offs.length >= 2 ? Math.max(...offs) - Math.min(...offs) : 1;
      const zs = vents.flatMap((v) => [v.fb.min[2], v.fb.max[2]]);
      vent = { d: dir, w, h: Math.max(...zs) - Math.min(...zs) };
    }
    const h = { x: main.x, y: main.y, r: main.r, depth: zTop - zc0, zTop, chamfer: Math.max(0, chamfer), tipH, vent };
    // the rebuilt hole must match the void in the file
    try {
      const parts = B.holeVoid(h, rOut);
      let u = parts[0]; for (const q of parts.slice(1)) u = u.fuse(q);
      const rebuilt = u.intersect(Srev.clone());
      if (Math.abs(R.measureVolume(rebuilt) - R.measureVolume(c)) > 0.02 * R.measureVolume(c) + 0.02) return fixed("one of its holes has a shape that could not be recognised (e.g. a counterbore)");
    } catch (e) { return fixed("one of its holes could not be rebuilt"); }
    holes.push(h);
  }
  // thread from the tap-drill diameter; names as seen from the sensor side (+X is left, +Y is front)
  const nameOf = (h) => [h.x < -1e-3 ? "Right" : h.x > 1e-3 ? "Left" : "", h.y < -1e-3 ? "back" : h.y > 1e-3 ? "front" : ""].filter(Boolean).join(" · ") || "Centre";
  const seen = {};
  for (const h of holes) {
    let th = "custom";
    for (const [k, d] of Object.entries(threads)) if (Math.abs(d - 2 * h.r) < 0.011) { th = k; break; }
    h.thread = th;
    const nm = nameOf(h); seen[nm] = (seen[nm] || 0) + 1; h.label = nm;
  }
  for (const h of holes) if (seen[h.label] > 1) { seen[h.label + "#"] = (seen[h.label + "#"] || 0) + 1; h.label += " " + seen[h.label + "#"]; }
  holes.sort((p, q) => (p.x - q.x) || (p.y - q.y));
  // 6) editable sections: vertical walls of the profile (outer walls and bores)
  const poly = edges.map((e) => e.a);
  const inside = (pt) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c; } return c; };
  const small = (e) => Math.max(Math.abs(e.a[0] - e.b[0]), Math.abs(e.a[1] - e.b[1])) <= 1.0;
  const isVert = (e) => !e.m && Math.abs(e.a[0] - e.b[0]) < 1e-6, isHor = (e) => !e.m && Math.abs(e.a[1] - e.b[1]) < 1e-6;
  const n = edges.length, outer = [], bore = [];
  edges.forEach((e, i) => {
    if (!isVert(e) || Math.abs(e.a[1] - e.b[1]) < 0.05 || e.a[0] < 1e-4) return;
    const r = e.a[0], zm = (e.a[1] + e.b[1]) / 2, z0 = Math.min(e.a[1], e.b[1]), z1 = Math.max(e.a[1], e.b[1]);
    const isOuter = inside([r - 0.01, zm]);
    const verts = [i, (i + 1) % n], mids = [];
    let editR = true;
    // a small chamfer or fillet next to the wall moves with it
    for (const [j, far] of [[(i - 1 + n) % n, (i - 1 + n) % n], [(i + 1) % n, (i + 2) % n]]) {
      const nb = edges[j];
      if (isHor(nb) || isVert(nb)) continue;
      if (small(nb)) { verts.push(far); if (nb.m) mids.push(j); }
      else if (nb.m) editR = false;
    }
    const rec = { r, z0, z1, verts: [...new Set(verts)], mids, editR };
    if (isOuter) {
      // height = stretch at the top of the wall: straight edges crossing that level just change slope, arcs would deform
      rec.editH = edges.every((o) => !o.m || Math.min(o.a[1], o.b[1], o.m[1]) >= z1 - 1e-6 || Math.max(o.a[1], o.b[1], o.m[1]) <= z1 + 1e-6);
      outer.push(rec);
    } else bore.push(rec);
  });
  outer.sort((p, q) => p.z0 - q.z0);
  bore.sort((p, q) => q.z1 - p.z1);
  return { mode: "param", phi, edges, outer, bore, holes, rMax: rOut, height: bb.max[2], volume: V };
}
