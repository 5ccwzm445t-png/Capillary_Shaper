// Capillary centre line and section along the length.
// Coordinates: model x (body centre = 0, +x is the LEFT end as seen from the sensor side), z up.
// User positions s run from the left end (seen from the sensor side): s = L/2 - x, 0 … L.
// Profiles of the centre line (offset from the mean line zm):
//   arcs    tangent circular arcs between crest and valley (Base Model; exact arcs also with changing p, a)
//   sine    a·cos(φ)
//   power   a·sign(cos φ)·(1 − (1 − |cos φ|)^n)   n = 1 sine, larger n → flatter crests, steeper flanks (towards a square wave)
//   formula free z(s) offset from the mean line
// The phase φ(x) = 2π ∫ dx / p(x) is 0 at x = 0, so a crest always sits at the body centre.
// Changes along the length (P.vary.mode): const | transition | segments | points | formulas.
import { formula } from "./expr.js";

const smoother = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * t * (t * (6 * t - 15) + 10)); // C2 blend
const QS = ["d", "p", "a"];
const PMIN = 0.2, MAXPTS = 40000;
export const STEP = { max: 0.25, per: 60, chord: 0.25 }; // sampling of the centre line for the spline

export const isPlain = (P) => (P.capillary.profile || "arcs") === "arcs" && (P.vary?.mode || "const") === "const";

// monotone cubic (PCHIP) through (xs, ys)
function pchip(xs, ys) {
  const n = xs.length;
  if (n === 1) return () => ys[0];
  const h = [], dl = [];
  for (let i = 0; i < n - 1; i++) { h.push(xs[i + 1] - xs[i]); dl.push((ys[i + 1] - ys[i]) / h[i]); }
  const m = new Array(n).fill(0);
  m[0] = dl[0]; m[n - 1] = dl[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (dl[i - 1] * dl[i] <= 0) m[i] = 0;
    else { const w1 = 2 * h[i] + h[i - 1], w2 = h[i] + 2 * h[i - 1]; m[i] = (w1 + w2) / (w1 / dl[i - 1] + w2 / dl[i]); }
  }
  return (x) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0; while (i < n - 2 && x > xs[i + 1]) i++;
    const t = (x - xs[i]) / h[i], t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h[i] * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h[i] * m[i + 1];
  };
}

// d(s), p(s), a(s) and the problems found while setting them up
export function variation(P) {
  const c = P.capillary, L = P.body.length, V = P.vary || { mode: "const" }, errors = [];
  const base = { d: c.d, p: c.p, a: c.a };
  const cl = (s) => Math.min(Math.max(s, 0), L);
  const out = { mode: V.mode || "const", d: () => base.d, p: () => base.p, a: () => base.a, varies: { d: false, p: false, a: false }, errors };
  if (out.mode === "transition") {
    const T = V.transition, s0 = T.start, s1 = T.start + T.length;
    if (!(T.length > 0)) errors.push({ path: "vary.transition.length", msg: `The transition length is ${T.length} mm – it must be greater than 0.`, rule: "transition length > 0" });
    for (const q of QS) {
      const v0 = base[q], v1 = T[q];
      out[q] = (s) => v0 + (v1 - v0) * smoother((cl(s) - s0) / Math.max(T.length, 1e-9));
      out.varies[q] = Math.abs(v1 - v0) > 1e-12;
    }
  } else if (out.mode === "segments") {
    const rows = [...(V.segments || [])].sort((a, b) => a.from - b.from);
    if (!rows.length) errors.push({ path: "vary.segments", msg: "The segment table is empty – add at least one segment.", rule: "at least one segment" });
    rows.forEach((r, i) => {
      if (!(r.to > r.from)) errors.push({ path: "vary.segments", msg: `Segment ${i + 1}: "to" (${r.to} mm) must be larger than "from" (${r.from} mm).`, rule: "segment to > from" });
      if (i && r.from < rows[i - 1].to) errors.push({ path: "vary.segments", msg: `Segments ${i} and ${i + 1} overlap (${rows[i - 1].to} mm > ${r.from} mm). Leave a gap between them: it becomes the smooth blend.`, rule: "segments must not overlap" });
    });
    for (const q of QS) {
      out[q] = (s) => {
        s = cl(s);
        if (!rows.length) return base[q];
        if (s <= rows[0].from) return rows[0][q];
        for (let i = 0; i < rows.length; i++) {
          const r = rows[i];
          if (s <= r.to) return s >= r.from ? r[q] : rows[i - 1][q] + (r[q] - rows[i - 1][q]) * smoother((s - rows[i - 1].to) / Math.max(r.from - rows[i - 1].to, 1e-9));
        }
        return rows[rows.length - 1][q];
      };
      out.varies[q] = rows.some((r) => Math.abs(r[q] - rows[0][q]) > 1e-12) || (rows.length > 0 && Math.abs(rows[0][q] - base[q]) > 1e-12);
    }
  } else if (out.mode === "points") {
    const rows = [...(V.points || [])].sort((a, b) => a.s - b.s);
    if (!rows.length) errors.push({ path: "vary.points", msg: "The point table is empty – add at least one point.", rule: "at least one point" });
    for (let i = 1; i < rows.length; i++) if (!(rows[i].s > rows[i - 1].s)) errors.push({ path: "vary.points", msg: `Two points share the position ${rows[i].s} mm – every point needs its own position.`, rule: "distinct point positions" });
    for (const q of QS) {
      if (!rows.length) continue;
      const f = pchip(rows.map((r) => r.s), rows.map((r) => r[q]));
      out[q] = (s) => f(cl(s));
      out.varies[q] = rows.some((r) => Math.abs(r[q] - rows[0][q]) > 1e-12) || Math.abs(rows[0][q] - base[q]) > 1e-12;
    }
  } else if (out.mode === "formulas") {
    for (const q of QS) {
      const src = (V.formulas || {})[q];
      if (!src || !String(src).trim()) continue;
      const fm = formula(String(src));
      if (fm.error) { errors.push({ path: `vary.formulas.${q}`, msg: `Formula ${q}(s): ${fm.error}.`, rule: `valid formula for ${q}(s)` }); continue; }
      const env = { s: 0, L, d0: base.d, p0: base.p, a0: base.a };
      out[q] = (s) => { env.s = cl(s); return fm.f(env); };
      out.varies[q] = true;
    }
  }
  // the values must be usable along the whole length
  const names = { d: "diameter d", p: "period p", a: "amplitude a" };
  for (const q of QS) {
    if (!out.varies[q]) continue;
    let bad = null;
    for (let i = 0; i <= 400 && !bad; i++) {
      const s = (L * i) / 400, v = out[q](s);
      if (!Number.isFinite(v) || (q === "a" ? v < 0 : v <= 0)) bad = { s, v };
    }
    if (bad) errors.push({ path: varyPath(V.mode, q), msg: `The ${names[q]} is ${Number.isFinite(bad.v) ? +bad.v.toFixed(4) + " mm" : "not a number"} at s = ${+bad.s.toFixed(2)} mm – it must be ${q === "a" ? "0 or more" : "greater than 0"} along the whole length.`, rule: `${names[q]} ${q === "a" ? "≥ 0" : "> 0"} along the length` });
  }
  return out;
}
export const varyPath = (mode, q) => (mode === "transition" ? `vary.transition.${q}` : mode === "segments" ? "vary.segments" : mode === "points" ? "vary.points" : mode === "formulas" ? `vary.formulas.${q}` : `capillary.${q}`);

// Full centre-line model. Cheap for the Base Model case (plain).
export function capillaryModel(P) {
  const c = P.capillary, L = P.body.length, zm = c.centered ? 0 : c.offset;
  const V = variation(P), errors = [...V.errors];
  const profile = c.profile || "arcs";
  const sOf = (x) => L / 2 - x;
  const dAt = (x) => V.d(sOf(x)), pAt = (x) => V.p(sOf(x)), aAt = (x) => V.a(sOf(x));
  let dMax = c.d;
  if (V.varies.d) for (let i = 0; i <= 400; i++) { const v = V.d((L * i) / 400); if (Number.isFinite(v)) dMax = Math.max(dMax, v); }
  const half = L / 2 + 2 + dMax;
  const M = { profile, zm, half, dAt, pAt, aAt, rAt: (x) => dAt(x) / 2, dMax, dVaries: V.varies.d, pVaries: V.varies.p, aVaries: V.varies.a, V, errors };
  // the finest period that can be modelled (far below what a resin printer resolves)
  if (profile !== "formula" && !errors.length) {
    let pmin = c.p;
    if (V.varies.p) for (let i = 0; i <= 200; i++) pmin = Math.min(pmin, V.p((L * i) / 200));
    if (pmin < PMIN) errors.push({ path: varyPath(V.mode, "p"), msg: `The period p goes down to ${+pmin.toPrecision(3)} mm – periods below ${PMIN} mm cannot be modelled.`, rule: `period p ≥ ${PMIN} mm` });
  }
  if (errors.length) { M.broken = true; M.zAt = () => zm; M.crestX = (k) => k * c.p; M.crestZ = () => zm + c.a; M.samples = () => [[-half, zm], [half, zm]]; return M; }

  // ---- phase φ(x) on a fine grid (only needed when p changes; otherwise φ = 2πx/p)
  let phi, xAtPhase;
  if (!V.varies.p || profile === "formula") {
    const p = c.p;
    phi = (x) => (2 * Math.PI * x) / p;
    xAtPhase = (f) => (f * p) / (2 * Math.PI);
  } else {
    let pmin = Infinity;
    for (let i = 0; i <= 200; i++) pmin = Math.min(pmin, V.p((L * i) / 200));
    let pmax = 0;
    for (let i = 0; i <= 200; i++) pmax = Math.max(pmax, V.p((L * i) / 200));
    const h = Math.min(0.02, pmin / 200), n = Math.ceil((half + 2 * pmax) / h);
    const pos = [0], neg = [0];
    for (let i = 1; i <= n; i++) {
      const x = i * h;
      pos.push(pos[i - 1] + ((1 / pAt(x - h) + 1 / pAt(x)) * h) / 2 * 2 * Math.PI);
      neg.push(neg[i - 1] - ((1 / pAt(-x + h) + 1 / pAt(-x)) * h) / 2 * 2 * Math.PI);
    }
    phi = (x) => {
      const a = x >= 0 ? pos : neg, t = Math.abs(x) / h;
      if (t >= n) return a[n] + (Math.sign(x) * 2 * Math.PI * (Math.abs(x) - n * h)) / pAt(x);
      const i = Math.floor(t);
      return a[i] + (a[i + 1] - a[i]) * (t - i);
    };
    xAtPhase = (f) => {
      const a = f >= 0 ? pos : neg, sg = f >= 0 ? 1 : -1;
      let lo = 0, hi = n;
      if (sg * f > sg * a[n]) return sg * n * h + ((f - a[n]) / (2 * Math.PI)) * pAt(sg * n * h); // beyond the grid p is constant
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (sg * a[m] < sg * f) lo = m; else hi = m; }
      const t = (f - a[lo]) / (a[hi] - a[lo] || 1e-12);
      return sg * (lo + t) * h;
    };
  }
  M.phi = phi;

  // ---- profiles
  if (profile === "formula") {
    const fm = formula(String(c.formula || ""));
    if (fm.error) {
      errors.push({ path: "capillary.formula", msg: `Centre-line formula: ${fm.error}.`, rule: "valid centre-line formula" });
      M.broken = true; M.zAt = () => zm; M.crestX = (k) => k * c.p; M.crestZ = () => zm + c.a; M.samples = () => [[-half, zm], [half, zm]]; return M;
    }
    const env = { s: 0, L, d0: c.d, p0: c.p, a0: c.a };
    M.zAt = (x) => { env.s = sOf(x); const v = fm.f(env); return zm + (Number.isFinite(v) ? v : 0); };
    // crests: local maxima, k = 0 is the one nearest the centre, k > 0 towards +x
    const step = 0.02, xs = [];
    let prev2 = M.zAt(-half - step), prev = M.zAt(-half);
    for (let x = -half + step; x <= half; x += step) {
      const z = M.zAt(x);
      if (prev > prev2 && prev >= z) { const den = prev2 - 2 * prev + z; xs.push(x - step + (den ? (0.5 * step * (prev2 - z)) / den : 0)); }
      prev2 = prev; prev = z;
    }
    const i0 = xs.length ? xs.reduce((bi, x, i) => (Math.abs(x) < Math.abs(xs[bi]) ? i : bi), 0) : -1;
    M.crestX = (k) => (i0 >= 0 && xs[i0 + k] !== undefined ? xs[i0 + k] : NaN);
    M.crestZ = (k) => M.zAt(M.crestX(k));
    M.crestList = xs.map((x, i) => i - i0);
    for (let x = -half; x <= half; x += 0.05) { if (!Number.isFinite(M.zAt(x))) { errors.push({ path: "capillary.formula", msg: "The centre-line formula gives no number at some positions.", rule: "centre-line formula defined everywhere" }); break; } }
  } else {
    // extrema m (crest for even m, valley for odd m) at φ = mπ
    const xm = (m) => xAtPhase(m * Math.PI), zx = (m) => zm + (m % 2 === 0 ? 1 : -1) * aAt(xm(m));
    M.crestX = (k) => xm(2 * k);
    M.crestZ = (k) => zx(2 * k);
    if (profile === "arcs") {
      // pairs of tangent arcs between neighbouring extrema (equal radii, meeting half-way)
      const piece = (m) => {
        const x1 = xm(m), z1 = zx(m), x2 = xm(m + 1), z2 = zx(m + 1);
        const dx = x2 - x1, dz = Math.abs(z1 - z2), sg = z1 > z2 ? 1 : -1;
        if (dz < 1e-12) return { x1, x2, z1, z2, flat: true };
        const R = ((dx / 2) ** 2 + (dz / 2) ** 2) / dz;
        return { x1, x2, z1, z2, R, sg, c1: [x1, z1 - sg * R], c2: [x2, z2 + sg * R], mid: [(x1 + x2) / 2, (z1 + z2) / 2] };
      };
      M.piece = piece;
      const mFor = (x) => { let m = Math.floor(phi(x) / Math.PI); while (xm(m) > x) m--; while (xm(m + 1) < x) m++; return m; };
      M.zAt = (x) => {
        const q = piece(mFor(x));
        if (q.flat) return q.z1;
        if (x <= q.mid[0]) return q.c1[1] + q.sg * Math.sqrt(Math.max(0, q.R * q.R - (x - q.x1) ** 2));
        return q.c2[1] - q.sg * Math.sqrt(Math.max(0, q.R * q.R - (x - q.x2) ** 2));
      };
      M.minArcR = Infinity;
      M.mRange = () => { let m0 = Math.floor(phi(-half) / Math.PI) - 1, m1 = Math.ceil(phi(half) / Math.PI) + 1; return [m0, m1]; };
      // exact arcs for the sweep: from extremum to the midpoint and on to the next extremum
      M.arcs = () => {
        const [m0, m1] = M.mRange(), out = [];
        for (let m = m0; m < m1; m++) {
          const q = piece(m);
          if (q.flat) { out.push({ a: [q.x1, q.z1], b: [q.x2, q.z2] }); continue; }
          const arcMid = (cc, from, to) => { // middle point of the arc from 'from' to 'to' around cc (shorter way)
            const a0 = Math.atan2(from[1] - cc[1], from[0] - cc[0]); let a1 = Math.atan2(to[1] - cc[1], to[0] - cc[0]);
            while (a1 - a0 > Math.PI) a1 -= 2 * Math.PI; while (a1 - a0 < -Math.PI) a1 += 2 * Math.PI;
            const am = (a0 + a1) / 2; return [cc[0] + q.R * Math.cos(am), cc[1] + q.R * Math.sin(am)];
          };
          out.push({ a: [q.x1, q.z1], b: q.mid, m: arcMid(q.c1, [q.x1, q.z1], q.mid) });
          out.push({ a: q.mid, b: [q.x2, q.z2], m: arcMid(q.c2, q.mid, [q.x2, q.z2]) });
        }
        return out;
      };
    } else {
      const n = c.n > 0 ? c.n : 1;
      // sine power: sign(c)·(1 − (1 − |c|)^n), c = cos φ. n = 1 is the sine; larger n flattens the crests and
      // steepens the flanks towards a square wave, with a bounded bend everywhere (|c|^(1/n) would have
      // infinitely sharp corners where it crosses the mean line for 1 < n < 2)
      const g = profile === "power" ? (u) => Math.sign(u) * (1 - Math.pow(1 - Math.min(1, Math.abs(u)), n)) : (u) => u;
      M.zAt = (x) => zm + aAt(x) * g(Math.cos(phi(x)));
    }
  }

  // ---- function profiles as a chain of tangent circular arcs (biarcs), within a fixed tolerance:
  // the capillary is then swept along lines and arcs only, like the Base Model (exact, robust booleans)
  if (!M.arcs) {
    const TOL = 1e-3; // mm, largest distance of the arc chain from the true centre line
    const tan = (x) => { const h = 1e-4, d = (M.zAt(x + h) - M.zAt(x - h)) / (2 * h), l = Math.hypot(1, d); return [1 / l, d / l]; };
    const P = (x) => [x, M.zAt(x)];
    const arcThrough = (A, TA, B) => {
      // arc from A with tangent TA to B: centre on the normal of A
      const n = [-TA[1], TA[0]], c = [B[0] - A[0], B[1] - A[1]], cn = n[0] * c[0] + n[1] * c[1], cc = c[0] * c[0] + c[1] * c[1];
      if (Math.abs(cn) < 1e-12 * Math.max(1, cc)) return { a: A, b: B, line: true };
      const R = cc / (2 * cn), C = [A[0] + n[0] * R, A[1] + n[1] * R];
      const mx = (A[0] + B[0]) / 2 - C[0], mz = (A[1] + B[1]) / 2 - C[1], ml = Math.hypot(mx, mz);
      return { a: A, b: B, m: [C[0] + (mx / ml) * Math.abs(R), C[1] + (mz / ml) * Math.abs(R)], C, R: Math.abs(R) };
    };
    // biarc between two points with given unit tangents (equal-distance construction)
    const biarc = (P0, T0, P1, T1) => {
      const v = [P1[0] - P0[0], P1[1] - P0[1]], t = [T0[0] + T1[0], T0[1] + T1[1]];
      const vt = v[0] * t[0] + v[1] * t[1], vv = v[0] * v[0] + v[1] * v[1], den = 2 * (1 - (T0[0] * T1[0] + T0[1] * T1[1]));
      let d;
      if (den < 1e-12) { const vT = v[0] * T1[0] + v[1] * T1[1]; if (Math.abs(v[0] * T0[1] - v[1] * T0[0]) < 1e-12) return [{ a: P0, b: P1, line: true }]; d = vv / (4 * vT); }
      else d = (-vt + Math.sqrt(vt * vt + den * vv)) / den;
      const Pm = [(P0[0] + d * T0[0] + P1[0] - d * T1[0]) / 2, (P0[1] + d * T0[1] + P1[1] - d * T1[1]) / 2];
      const a1 = arcThrough(P0, T0, Pm);
      const a2r = arcThrough(P1, [-T1[0], -T1[1]], Pm); // second arc, built backwards from its end
      const a2 = a2r.line ? { a: Pm, b: P1, line: true } : { a: Pm, b: P1, m: a2r.m, C: a2r.C, R: a2r.R };
      return [a1, a2];
    };
    // one arc through three points (used over each crest and valley)
    const arc3 = (A, B, Cc) => {
      const dd = 2 * (A[0] * (B[1] - Cc[1]) + B[0] * (Cc[1] - A[1]) + Cc[0] * (A[1] - B[1]));
      if (Math.abs(dd) < 1e-14) return { a: A, b: Cc, line: true };
      const ux = ((A[0] ** 2 + A[1] ** 2) * (B[1] - Cc[1]) + (B[0] ** 2 + B[1] ** 2) * (Cc[1] - A[1]) + (Cc[0] ** 2 + Cc[1] ** 2) * (A[1] - B[1])) / dd;
      const uy = ((A[0] ** 2 + A[1] ** 2) * (Cc[0] - B[0]) + (B[0] ** 2 + B[1] ** 2) * (A[0] - Cc[0]) + (Cc[0] ** 2 + Cc[1] ** 2) * (B[0] - A[0])) / dd;
      return { a: A, b: Cc, m: B, C: [ux, uy], R: Math.hypot(A[0] - ux, A[1] - uy) };
    };
    const arcTan = (g, atEnd) => {
      if (g.line) { const d = [g.b[0] - g.a[0], g.b[1] - g.a[1]], l = Math.hypot(...d); return [d[0] / l, d[1] / l]; }
      const p = atEnd ? g.b : g.a, r = [p[0] - g.C[0], p[1] - g.C[1]];
      let t = [-r[1], r[0]];
      const dir = [g.b[0] - g.a[0], g.b[1] - g.a[1]];
      if (t[0] * dir[0] + t[1] * dir[1] < 0 && !atEnd) t = [-t[0], -t[1]];
      if (atEnd) { // orientation from the middle point onwards
        const q = [g.b[0] - g.m[0], g.b[1] - g.m[1]];
        if (t[0] * q[0] + t[1] * q[1] < 0) t = [-t[0], -t[1]];
      }
      const l = Math.hypot(...t); return [t[0] / l, t[1] / l];
    };
    const dev = (arcs, x) => {
      const q = P(x);
      return Math.min(...arcs.map((g) => (g.line ? Math.abs((g.b[0] - g.a[0]) * (q[1] - g.a[1]) - (g.b[1] - g.a[1]) * (q[0] - g.a[0])) / Math.hypot(g.b[0] - g.a[0], g.b[1] - g.a[1]) : Math.abs(Math.hypot(q[0] - g.C[0], q[1] - g.C[1]) - g.R))));
    };
    let chain = null;
    M.arcChain = () => {
      if (chain) return chain;
      chain = [];
      const fit = (x0, x1, T0, T1, depth) => {
        const arcs = biarc(P(x0), T0, P(x1), T1);
        let e = 0;
        for (const f of [0.17, 0.33, 0.5, 0.67, 0.83]) e = Math.max(e, dev(arcs, x0 + (x1 - x0) * f));
        if (e > TOL && depth < 18 && x1 - x0 > 2e-3) { const xm = (x0 + x1) / 2, Tm = tan(xm); fit(x0, xm, T0, Tm, depth + 1); fit(xm, x1, Tm, T1, depth + 1); }
        else chain.push(...arcs);
      };
      const pl = profile === "formula" ? c.p : Math.min(c.p, ...Array.from({ length: 41 }, (_, i) => pAt(-half + (2 * half * i) / 40)));
      const h0 = Math.max(0.05, Math.min(2, pl / 8));
      // crests and valleys: each lies inside one arc (no joint there – the gas inlets and section B–B meet a smooth face)
      const ext = [];
      const dz = (x) => (M.zAt(x + 1e-4) - M.zAt(x - 1e-4)) / 2e-4;
      const st = Math.min(0.02, pl / 100);
      let d0 = dz(-half);
      for (let x = -half + st; x <= half; x += st) {
        const d1 = dz(x);
        if (d0 * d1 < 0) { let lo = x - st, hi = x; for (let k = 0; k < 40; k++) { const m = (lo + hi) / 2; if (dz(lo) * dz(m) <= 0) hi = m; else lo = m; } ext.push((lo + hi) / 2); }
        d0 = d1;
      }
      const caps = [];
      for (let i = 0; i < ext.length; i++) {
        const e = ext[i], room = Math.min(e - (i ? ext[i - 1] : -half), (i + 1 < ext.length ? ext[i + 1] : half) - e);
        let dlt = Math.min(room / 3, pl / 12);
        let g = null;
        while (dlt > 0.02) {
          g = arc3(P(e - dlt), P(e), P(e + dlt));
          let err = 0;
          for (const f of [-0.75, -0.5, -0.25, 0.25, 0.5, 0.75]) err = Math.max(err, dev([g], e + f * dlt));
          if (err <= TOL) break;
          dlt /= 2;
        }
        if (g && dlt > 0.02) caps.push({ x0: e - dlt, x1: e + dlt, g });
      }
      // walk: free stretches with biarcs, caps as single arcs
      let x = -half, T = tan(-half);
      const stretch = (xa, xb, Ta, Tb) => {
        const n = Math.max(1, Math.ceil((xb - xa) / h0));
        let xs = xa, Ts = Ta;
        for (let k = 1; k <= n; k++) {
          const xe = k === n ? xb : xa + ((xb - xa) * k) / n, Te = k === n ? Tb : tan(xe);
          fit(xs, xe, Ts, Te, 0); xs = xe; Ts = Te;
        }
      };
      for (const cp of caps) {
        stretch(x, cp.x0, T, arcTan(cp.g, false));
        chain.push(cp.g);
        x = cp.x1; T = arcTan(cp.g, true);
      }
      stretch(x, half, T, tan(half));
      if (chain.length > 6000) M.tooFine = true;
      return chain;
    };
  }

  // ---- samples along the centre line, refined where it bends or climbs steeply
  let cache = null;
  M.samples = () => {
    if (cache) return cache;
    const pts = [];
    if (profile === "arcs" && M.arcs) {
      for (const seg of M.arcs()) {
        if (!seg.m) { pts.push(seg.a); continue; }
        // three-point arc sampled
        const [ax, ay] = seg.a, [bx, by] = seg.m, [cx, cy] = seg.b;
        const dd = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
        if (Math.abs(dd) < 1e-12) { pts.push(seg.a, seg.m); continue; }
        const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / dd;
        const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / dd;
        const rr = Math.hypot(ax - ux, ay - uy), a0 = Math.atan2(ay - uy, ax - ux);
        let am = Math.atan2(by - uy, bx - ux), a1 = Math.atan2(cy - uy, cx - ux);
        const norm = (t) => { while (t < a0 - Math.PI) t += 2 * Math.PI; while (t > a0 + Math.PI) t -= 2 * Math.PI; return t; };
        am = norm(am); a1 = norm(a1);
        if ((am - a0) * (a1 - am) < 0) a1 += a1 > a0 ? -2 * Math.PI : 2 * Math.PI;
        const nseg = Math.max(4, Math.ceil((Math.abs(a1 - a0) * rr) / 0.2));
        for (let i = 0; i < nseg; i++) { const t = a0 + ((a1 - a0) * i) / nseg; pts.push([ux + rr * Math.cos(t), uy + rr * Math.sin(t)]); }
      }
      const last = M.arcs().at(-1); pts.push(last.b);
    } else {
      const f = (x) => [x, M.zAt(x)];
      let x = -half, p0 = f(x);
      pts.push(p0);
      const pl = (x) => (profile === "formula" ? c.p : pAt(x));
      while (x < half) {
        if (pts.length > MAXPTS) { M.tooFine = true; break; }
        let h = Math.min(STEP.max, pl(x) / STEP.per);
        h = Math.min(h, half - x);
        let p1 = f(x + h);
        // refine steep parts (power profile near the flanks)
        let it = 0;
        while (Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) > STEP.chord && h > 1e-4 && it++ < 40) { h /= 2; p1 = f(x + h); }
        x = half - x - h < 1e-6 ? half : x + h;
        if (x === half) p1 = f(half);
        if (Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) > 1e-6) { p0 = p1; pts.push(p1); }
      }
    }
    cache = pts;
    return pts;
  };
  return M;
}

// Checks of the centre line with the local section: bends tighter than the section radius, loops that
// touch each other, and the room in height and thickness. Returns { bend, overlap, height, thick } findings.
export function capillaryChecks(M, L, H, T) {
  const all = M.samples();
  const out = {};
  if (M.tooFine) { out.tooFine = true; return out; }
  const pts = all.filter((p) => Math.abs(p[0]) <= L / 2 + M.dMax);
  const r = pts.map((p) => M.rAt(p[0]));
  // room in height and thickness inside the body (cheap: first)
  let hi = null, rMax = 0;
  for (let i = 0; i < pts.length; i++) {
    if (Math.abs(pts[i][0]) > L / 2) continue;
    rMax = Math.max(rMax, r[i]);
    const reach = Math.abs(pts[i][1]) + r[i];
    if (!hi || reach > hi.reach) hi = { x: pts[i][0], reach };
  }
  out.rMax = rMax;
  if (hi && hi.reach >= H / 2) out.height = hi;
  if (rMax >= T / 2) out.thick = rMax;
  if (out.height || out.thick) return out;
  // bend radius of the centre line against the local section radius
  let worst = null;
  const take = (x, rho, rr) => { if (!worst || rho - rr < worst.rho - worst.r) worst = { x, rho, r: rr }; };
  if (M.arcs) {
    // exact: the radius of every arc inside the body, against the largest section radius along it
    const [m0, m1] = M.mRange();
    for (let m = m0; m < m1; m++) {
      const q = M.piece(m);
      if (q.flat || q.x2 < -L / 2 || q.x1 > L / 2) continue;
      let rr = 0;
      for (let t = 0; t <= 8; t++) rr = Math.max(rr, M.rAt(Math.min(L / 2, Math.max(-L / 2, q.x1 + ((q.x2 - q.x1) * t) / 8))));
      take((q.x1 + q.x2) / 2, q.R, rr);
    }
  } else {
    // the centre line is a function z(x): curvature from its derivatives, at every sample and half-way between
    const h = 2e-3, xs = [];
    for (let i = 0; i < pts.length; i++) { xs.push(pts[i][0]); if (i) xs.push((pts[i][0] + pts[i - 1][0]) / 2); }
    for (const x of xs) {
      if (Math.abs(x) > L / 2) continue;
      const z0 = M.zAt(x - h), z1 = M.zAt(x), z2 = M.zAt(x + h);
      const d1 = (z2 - z0) / (2 * h), d2 = (z2 - 2 * z1 + z0) / (h * h);
      const rho = Math.abs(d2) < 1e-12 ? Infinity : Math.pow(1 + d1 * d1, 1.5) / Math.abs(d2);
      take(x, rho, M.rAt(x));
    }
  }
  out.minBend = worst;
  if (worst && worst.rho <= worst.r * 1.0001) { out.bend = worst; return out; }
  // loops touching: points far apart along the line but close in space (grid hashing)
  const cell = 2 * Math.max(...r) + 0.01, grid = new Map(), sAt = [0];
  for (let i = 1; i < pts.length; i++) sAt.push(sAt[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  pts.forEach((p, i) => { const key = `${Math.floor(p[0] / cell)},${Math.floor(p[1] / cell)}`; if (!grid.has(key)) grid.set(key, []); grid.get(key).push(i); });
  let touch = null;
  for (let i = 0; i < pts.length && !touch; i++) {
    const gx = Math.floor(pts[i][0] / cell), gy = Math.floor(pts[i][1] / cell);
    for (let a = -1; a <= 1 && !touch; a++) for (let b = -1; b <= 1 && !touch; b++) {
      for (const j of grid.get(`${gx + a},${gy + b}`) || []) {
        if (j <= i) continue;
        const need = r[i] + r[j];
        if (sAt[j] - sAt[i] < Math.PI * need) continue;
        const dd = Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]);
        if (dd < need) { touch = { x: pts[i][0], x2: pts[j][0], gap: dd - need }; break; }
      }
    }
  }
  if (touch) out.overlap = touch;
  return out;
}
