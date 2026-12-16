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
