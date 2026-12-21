// Safe formula parser for user formulas such as "2 + 0.02*s" or "0.5*cos(2*pi*s/p0)".
// No eval: the text is tokenised and parsed into a small tree; only numbers, the listed variables,
// + - * / ^, parentheses and the functions below are accepted.
const FUN = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, atan2: Math.atan2,
  sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh, exp: Math.exp, ln: Math.log, log: Math.log10, log10: Math.log10,
  sqrt: Math.sqrt, abs: Math.abs, sign: Math.sign, min: Math.min, max: Math.max, pow: Math.pow,
  floor: Math.floor, ceil: Math.ceil, round: Math.round,
  clamp: (x, a, b) => Math.min(Math.max(x, a), b),
  step: (x) => (x >= 0 ? 1 : 0),
  smoothstep: (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); },
  lerp: (a, b, t) => a + (b - a) * t,
};
const CONST = { pi: Math.PI, e: Math.E };
export const FORMULA_HELP = "Use s (position from the left end, mm), L, d0, p0, a0 (the values set above), pi, + − * / ^ and sin, cos, tan, exp, ln, log, sqrt, abs, min, max, pow, tanh, clamp(x,a,b), step(x), smoothstep(a,b,x), lerp(a,b,t).";

function tokenize(src) {
  const t = [], re = /\s*(?:(\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)|([A-Za-z_][A-Za-z_0-9]*)|(\*\*|[-+*/^(),]))/y;
  let i = 0;
  while (i < src.length) {
    if (/^\s*$/.test(src.slice(i))) break;
    re.lastIndex = i;
    const m = re.exec(src);
    if (!m) throw new Error(`unexpected "${src.slice(i).trim()[0]}" at position ${i + 1}`);
    if (m[1] !== undefined) t.push({ k: "n", v: parseFloat(m[1]) });
    else if (m[2] !== undefined) t.push({ k: "id", v: m[2] });
    else t.push({ k: "op", v: m[3] === "**" ? "^" : m[3] });
    i = re.lastIndex;
  }
  return t;
}

// returns f(vars) -> number; throws Error with a readable message
export function compile(src, varNames) {
  if (typeof src !== "string" || !src.trim()) throw new Error("the formula is empty");
  if (src.length > 500) throw new Error("the formula is too long");
  const T = tokenize(src);
  let p = 0;
  const peek = () => T[p], next = () => T[p++];
  const expect = (v) => { const t = next(); if (!t || t.v !== v) throw new Error(`"${v}" expected`); };
  const expr = () => { let l = term(); while (peek() && (peek().v === "+" || peek().v === "-")) { const o = next().v, r = term(), a = l; l = o === "+" ? (e) => a(e) + r(e) : (e) => a(e) - r(e); } return l; };
  const term = () => { let l = unary(); while (peek() && (peek().v === "*" || peek().v === "/")) { const o = next().v, r = unary(), a = l; l = o === "*" ? (e) => a(e) * r(e) : (e) => a(e) / r(e); } return l; };
  const unary = () => { if (peek() && (peek().v === "-" || peek().v === "+")) { const o = next().v, u = unary(); return o === "-" ? (e) => -u(e) : u; } return power(); };
  const power = () => { const b = atom(); if (peek() && peek().v === "^") { next(); const x = unary(); return (e) => Math.pow(b(e), x(e)); } return b; };
  const atom = () => {
    const t = next();
    if (!t) throw new Error("the formula ends too early");
    if (t.k === "n") { const v = t.v; return () => v; }
    if (t.v === "(") { const e = expr(); expect(")"); return e; }
    if (t.k === "id") {
      const name = t.v;
      if (peek() && peek().v === "(") {
        const f = FUN[name.toLowerCase()];
        if (!f) throw new Error(`unknown function "${name}"`);
        next();
        const args = [];
        if (peek() && peek().v !== ")") { args.push(expr()); while (peek() && peek().v === ",") { next(); args.push(expr()); } }
        expect(")");
        return (e) => f(...args.map((a) => a(e)));
      }
      if (varNames.includes(name)) return (e) => e[name];
      const c = CONST[name.toLowerCase()];
      if (c !== undefined) return () => c;
      throw new Error(`unknown name "${name}" (allowed: ${varNames.join(", ")}, pi, e)`);
    }
    throw new Error(`unexpected "${t.v}"`);
  };
  const f = expr();
  if (p < T.length) throw new Error(`unexpected "${T[p].v}"`);
  return f;
}

// cached compile: returns { f } or { error }
const cache = new Map();
export function formula(src, varNames = ["s", "L", "d0", "p0", "a0"]) {
  const key = varNames.join(",") + "|" + src;
  if (cache.has(key)) return cache.get(key);
  let r;
  try { r = { f: compile(src, varNames) }; } catch (e) { r = { error: e.message }; }
  if (cache.size > 300) cache.clear();
  cache.set(key, r);
  return r;
}
