// Is the prover ever wrong? Two checks:
//   1. every fact it uses about floats (src/floatfacts.js), on random expressions of random
//      floats, worked out with real float arithmetic: a false one would let it prove nonsense;
//   2. random programs with random contracts: whatever it proves is run on many inputs with every
//      check switched on, and none may fail.
//   node tests/prover_fuzz.js [count] [seed]
const S = require('../src/load.js');
const COUNT = Number(process.argv[2] || 30), SEED = Number(process.argv[3] || 1);
let s0 = SEED * 7919 + 13; const rnd = (n) => { s0 = (s0 * 1103515245 + 12345) % 2147483648; return Math.floor(s0 / 2147483648 * n); };
const pick = (a) => a[rnd(a.length)];
let bad = 0;

// ---------- 1. the facts ----------
const dv = new DataView(new ArrayBuffer(8)), INF = 0x7ff0000000000000n;
const keyOf = (x) => { if (x !== x) return INF + 1n; dv.setFloat64(0, x); const b = dv.getBigUint64(0); return b >> 63n ? -(b & (2n ** 63n - 1n)) : b; };
const EDGE = [0, -0, 1, -1, 0.5, -0.5, 1.5, 2, 3, 0.1, 0.2, 0.3, 5e-324, -5e-324, 1e-310, 2.2250738585072014e-308, 1e150, -1e150, 1e200, 1.7976931348623157e308, -1.7976931348623157e308, Infinity, -Infinity, NaN,
  1 - 2 ** -53, 1 + 2 ** -52, 0.49999999999999994, 2 ** 52 + 0.5, 2 ** 53, 2 ** 53 - 1, 2 ** 53 + 2, 2 ** 63, 2 ** 63 - 1024, -(2 ** 63), 1000, 999.9999999999999, 1e16, Math.PI];
const rf = () => { const k = rnd(10); if (k < 4) return pick(EDGE); if (k < 6) return rnd(21) - 10; if (k < 8) return (rnd(2000) - 1000) / pick([3, 7, 8, 10]); dv.setUint32(0, rnd(65536) * 65536 + rnd(65536)); dv.setUint32(4, rnd(65536) * 65536 + rnd(65536)); return dv.getFloat64(0); };
const M63 = 2n ** 63n, EI = [0n, 1n, -1n, 2n, 7n, 1000n, 2n ** 53n, 2n ** 53n - 1n, 2n ** 53n + 1n, 2n ** 62n + 1n, -(2n ** 53n), -(2n ** 53n) - 1n, M63 - 1n, -M63, M63 - 512n, M63 - 513n];
const ri = () => (rnd(3) ? BigInt(rnd(41) - 20) * BigInt(pick([1, 1, 1, 50])) : pick(EI));
function parse(src) {
  let i = 0; const toks = src.match(/\|[^|]*\||[()]|[^\s()]+/g);
  const one = () => { const t = toks[i++]; if (t !== '(') return t; const l = []; while (toks[i] !== ')') l.push(one()); i++; return l; };
  return one();
}
function value(t, env) {
  if (typeof t === 'string') { if (t === 'true') return true; if (t === 'false') return false; if (/^\d+$/.test(t)) return BigInt(t); if (!env.has(t)) throw new Error('no value for ' + t); return env.get(t); }
  const [h, ...a] = t, v = () => a.map((x) => value(x, env));
  const chain = (f) => { const x = v(); return x.every((y, k) => !k || f(x[k - 1], y)); };
  switch (h) {
    case 'and': return a.every((x) => value(x, env)); case 'or': return a.some((x) => value(x, env)); case 'not': return !value(a[0], env);
    case '=>': return !value(a[0], env) || value(a[1], env); case 'ite': return value(value(a[0], env) ? a[1] : a[2], env);
    case '=': return chain((x, y) => x === y); case 'distinct': return !chain((x, y) => x === y);
    case '<': return chain((x, y) => x < y); case '<=': return chain((x, y) => x <= y); case '>': return chain((x, y) => x > y); case '>=': return chain((x, y) => x >= y);
    case '+': return v().reduce((x, y) => x + y); case '*': return v().reduce((x, y) => x * y); case '-': { const x = v(); return x.length === 1 ? -x[0] : x.reduce((y, z) => y - z); }
  }
  throw new Error('unknown ' + h);
}
let facts = 0;
for (let k = 0; k < COUNT * 4 && bad < 5; k++) {
  const names = []; let n = 0;
  const lits = Array.from({ length: rnd(4) }, () => { let x; do x = rf(); while (x !== x); return x; }), ints = Array.from({ length: rnd(3) }, ri);
  const F = S.floatFacts((s) => { names.push(s); return s; }, (x) => `|${x}.${n++}|`, lits, ints);
  // values for one shape of expression, several times over
  const vars = Array.from({ length: 3 }, (_, i) => F.fresh('x' + i)), ivars = ['|n0|', '|n1|'];
  const terms = [...vars.map((t, i) => ({ t, f: (e) => e.x[i] })), ...lits.map((x) => ({ t: F.lit(x), f: () => x }))], whole = [];
  const its = ivars.map((t, i) => ({ t, f: (e) => e.n[i] }));
  for (let j = 0; j < 6; j++) {
    const a = pick(terms), b = pick(terms), op = pick(['+', '+', '-', '*', '*', '/', 'neg', 'sqrt', 'abs', 'log', 'exp', 'sin', 'cos', 'min', 'max', 'float', 'float', 'whole+', 'whole*']);
    const un = { sqrt: Math.sqrt, abs: Math.abs, log: Math.log, exp: Math.exp, sin: Math.sin, cos: Math.cos };
    if (op === 'float') { const m = pick(its); const w = { t: F.fromInt(m.t), f: (e) => Number(m.f(e)) }; whole.push(w); terms.push(w); }
    else if (op === 'whole+' && whole.length) { const x = pick(whole), y = pick(whole), w = { t: F.bin('+', x.t, y.t), f: (e) => x.f(e) + y.f(e) }; whole.push(w); terms.push(w); }
    else if (op === 'whole*' && whole.length) { const x = pick(whole), c = rnd(9) - 4, w = { t: F.bin('*', x.t, F.lit(c)), f: (e) => x.f(e) * c }; whole.push(w); terms.push(w); }
    else if (op === 'neg') terms.push({ t: F.neg(a.t), f: (e) => -a.f(e) });
    else if (un[op]) terms.push({ t: F.fn(op, a.t), f: (e) => un[op](a.f(e)) });
    else if (op === 'min' || op === 'max') terms.push({ t: F.pick(op, a.t, b.t), f: (e) => Math[op](a.f(e), b.f(e)) });
    else if (op.length === 1) terms.push({ t: F.bin(op, a.t, b.t), f: (e) => { const x = a.f(e), y = b.f(e); return op === '+' ? x + y : op === '-' ? x - y : op === '*' ? x * y : x / y; } });
  }
  const cuts = [];
  for (let j = 0; j < 3; j++) { const x = pick(terms), how = pick(['floor', 'round', 'int']); cuts.push({ t: F.toInt(x.t, how), f: (e) => { const v = x.f(e); if (!(v >= -(2 ** 63) && v < 2 ** 63)) return 0n; return BigInt(how === 'floor' ? Math.floor(v) : how === 'round' ? Math.round(v) : Math.trunc(v)); } }); }
  const cmps = Array.from({ length: 6 }, () => { const x = pick(terms), y = pick(terms), op = pick(['<', '<=', '==', '!=', '>', '>=']); return { text: F.cmp(op, x.t, y.t), f: (e) => { const a = x.f(e), b = y.f(e); return op === '<' ? a < b : op === '<=' ? a <= b : op === '==' ? a === b : op === '!=' ? a !== b : op === '>' ? a > b : a >= b; } }; });
  const parsed = F.defs.map((d) => [d.need, parse(d.fact), d.fact]), pc = cmps.map((c) => [parse(c.text), c.f, c.text]);
  for (let j = 0; j < 25 && bad < 5; j++) {
    const x0 = rf(), e = { x: [x0, rnd(4) ? rf() : pick([x0, -x0, x0 + 1, ...lits]), rf()], n: [ri(), 0n] }; e.n[1] = rnd(3) ? ri() : e.n[0] + 1n; if (e.n[1] >= M63) e.n[1] = 5n;
    const env = new Map([['|n0|', e.n[0]], ['|n1|', e.n[1]]]); for (const nm of names) if (nm.startsWith('|fl:-0')) env.set(nm, 0n);
    let clash = false; const set = (t, v) => { if (names.includes(t)) { if (env.has(t) && env.get(t) !== v) clash = true; env.set(t, v); } };
    for (const { t, f } of terms) set(t, keyOf(f(e))); for (const { t, f } of cuts) set(t, f(e));
    // the same symbol for two expressions means the prover takes them for equal
    if (clash) { bad++; console.log('one symbol, two values', e); break; }
    for (const [need, p, text] of parsed) { if (!need.every((s) => env.has(s))) continue; facts++; let ok; try { ok = value(p, env); } catch (err) { if (/no value/.test(err.message)) continue; throw err; } if (!ok) { bad++; console.log('FALSE FACT', text, '\n  with', [...env].map(([a, b]) => a + '=' + (a.startsWith('|n') ? b : S.floatOfKey(b))).join(' ')); break; } }
    for (const [p, f, text] of pc) if (value(p, env) !== f(e)) { bad++; console.log('WRONG COMPARISON', text, e); break; }
  }
}

// ---------- 2. whole programs ----------
const FL = ['0.0', '1.0', '2.0', '0.5', '10.0', '-1.0', '0.1', '3.0'], IL = ['0', '1', '2', '3', '7', '-1'];
function program() {
  const FV = ['x', 'y', 'p.a', 'q.a'], IV = ['n', 'm', 'p.k', 'q.k'];
  const fx = (d) => { if (!d || !rnd(4)) return rnd(3) ? pick(FV) : pick(FL);
    switch (rnd(12)) { case 0: case 1: return `(${fx(d - 1)} + ${fx(d - 1)})`; case 2: return `(${fx(d - 1)} - ${fx(d - 1)})`; case 3: case 4: return `(${fx(d - 1)} * ${fx(d - 1)})`; case 5: return `(${fx(d - 1)} / ${fx(d - 1)})`;
      case 6: return `${pick(['abs', 'sqrt'])}(${fx(d - 1)})`; case 7: return `${pick(['min', 'max'])}(${fx(d - 1)}, ${fx(d - 1)})`; case 8: return `float(${ix(d - 1)})`; case 9: return `(if ${bx(d - 1)} { ${fx(d - 1)} } else { ${fx(d - 1)} })`; case 10: return `(fs[${ix(0)}] or ${fx(d - 1)})`; default: return `(ps[${ix(0)}].a or ${fx(d - 1)})`; } };
  const ix = (d) => { if (!d || !rnd(4)) return rnd(3) ? pick(IV) : pick(IL);
    switch (rnd(7)) { case 0: case 1: return `(${ix(d - 1)} + ${ix(d - 1)})`; case 2: return `(${ix(d - 1)} - ${ix(d - 1)})`; case 3: return `(floor(clamp1(${fx(d - 1)})))`; case 4: return `(if ${bx(d - 1)} { ${ix(d - 1)} } else { ${ix(d - 1)} })`; case 5: return `(ps[${ix(0)}].k or ${ix(d - 1)})`; default: return `len(${pick(['fs', 'ps'])})`; } };
  const bx = (d) => { const op = pick(['<', '<=', '>', '>=', '==', '!=']); if (d && !rnd(4)) return `(${bx(d - 1)} ${pick(['&&', '||'])} ${bx(d - 1)})`; return rnd(2) ? `${fx(d ? d - 1 : 0)} ${op} ${fx(0)}` : `${ix(d ? d - 1 : 0)} ${op} ${ix(0)}`; };
  const st = (d) => { switch (rnd(d ? 13 : 9)) { case 0: return `x = ${fx(2)}`; case 1: return `y = ${fx(2)}`; case 2: return `q.a = ${fx(2)}`; case 3: return `q.k = ${ix(1)}`; case 4: return `n = ${ix(1)}`;
    case 5: return `try { fs[${ix(0)}] = ${fx(1)} } else { }`; case 6: return `try { ps[${ix(0)}].${pick([`a = ${fx(1)}`, `k = ${ix(1)}`])} } else { }`; case 7: return `tweak(&q, ${fx(1)})`; case 8: return rnd(2) ? `push(fs, ${fx(1)})` : `push(ps, q)`;
    case 9: case 10: return `if ${bx(1)} { ${st(d - 1)} } else { ${st(d - 1)} }`; case 11: return `for e in fs { x = ${pick(['min', 'max'])}(x, e) }`; default: return `for i in 0..3 { ${st(d - 1)} }`; } };
  const claim = () => pick([bx(2), bx(1), `x >= 0.0 || x < 0.0 || x != x`, `${pick(FV)} ${pick(['<=', '<'])} ${pick(FV)} + ${pick(['1.0', 'abs(y)', '0.5'])}`, `abs(${pick(FV)}) * ${pick(['0.5', '1.0', '2.0'])} >= 0.0`, `min(x, y) <= max(${pick(FV)}, y)`]);
  const body = Array.from({ length: 2 + rnd(3) }, () => st(2));
  // after each step, claims about the state then: most are false, and only the proven ones are kept
  const lines = []; for (const b of body) { lines.push(b); lines.push(`assert ${claim()}`); if (rnd(2)) lines.push(`assert ${claim()}`); }
  return { req: rnd(2) ? `requires ${pick(['x >= 0.0', 'x <= y', 'abs(x) <= 10.0 && abs(y) <= 1.0', 'x > 0.0 && y > 0.0', 'x == x && y == y'])} && n >= 0 && n < 100 && m >= 0 && m < 100 && p.k >= 0 && p.k < 100` : 'requires n >= -9 && n < 100 && m >= -9 && m < 100 && p.k >= 0 && p.k < 100', lines,
    ens: pick(['len(fs) == len(old(fs))', 'len(ps) >= len(old(ps))', '(fs[0] or 9.0) == (old(fs)[0] or 9.0) || (fs[0] or 0.0) != (fs[0] or 0.0)', '(ps[1].k or 9) == (old(ps)[1].k or 9)', 'result != result || result == result', 'len(old(fs)) <= len(fs) && (len(fs) == 0 || len(ps) >= 0)']) };
}
const text = (p, lines) => `struct P { a: float, k: int }
fn clamp1(x: float) -> float <pure> ensures -9.0 <= result && result <= 9.0 { if x >= -9.0 && x <= 9.0 { x } else { 0.0 } }
fn tweak(p: inout P, by: float) ensures p.k == old(p).k && (p.a == by || by != by) { p.a = by }
fn f(xi: float, yi: float, ni: int, m: int, p: P, fs: [float], ps: [P]) -> float ${p.req.replace(/\bx\b/g, 'xi').replace(/\by\b/g, 'yi').replace(/\bn\b/g, 'ni')}
    ensures ${p.ens} {
  var x = xi
  var y = yi
  var n = ni
  var q = p
${lines.map((l) => '  ' + l).join('\n')}
  x + y + float(n) + q.a
}`;
// maps and strings: m and g may be the same map, and the keys often clash
const KEYS = ['""', '"a"', '"b"', '"1"', '"-1"', '"01"', '"k1"', '"true"', '"ab"'], RAW = KEYS.map((k) => k.slice(1, -1));
function mapProgram() {
  const sx = (d) => { if (!d || !rnd(3)) return rnd(3) ? pick(['s', 't', 'w.name', 'word']) : pick(KEYS);
    switch (rnd(8)) { case 0: case 1: case 2: return `(${sx(d - 1)} + ${sx(d - 1)})`; case 3: case 4: return `str(${ix(d - 1)})`; case 5: return `(if ${bx(d - 1)} { ${sx(d - 1)} } else { ${sx(d - 1)} })`; case 6: return pick([`lower(${sx(d - 1)})`, `str(${bx(d - 1)})`]); default: return `(${pick(['ks[0]', 'tags["a"]', `tags[${sx(0)}]`])} or ${sx(d - 1)})`; } };
  const mp = () => pick(['m', 'm', 'g', 'w.seen']);
  const ix = (d) => { if (!d || !rnd(4)) return rnd(3) ? pick(['n', 'i0', 'w.n']) : pick(IL);
    switch (rnd(6)) { case 0: return `(${ix(d - 1)} + ${ix(d - 1)})`; case 1: return `len(${pick([mp(), mp(), sx(0), 'tags', 'ks'])})`; case 2: case 3: case 4: return `(${mp()}[${sx(d - 1)}] or ${ix(0)})`; default: return `(if ${bx(d - 1)} { ${ix(d - 1)} } else { ${ix(d - 1)} })`; } };
  const bx = (d) => { if (d && !rnd(5)) return `(${bx(d - 1)} ${pick(['&&', '||'])} ${bx(d - 1)})`; const e = d ? d - 1 : 0;
    switch (rnd(5)) { case 0: return `has(${mp()}, ${sx(e)})`; case 1: return `!has(${mp()}, ${sx(e)})`; case 2: return `${sx(e)} ${pick(['==', '!='])} ${sx(e)}`; default: return `${ix(e)} ${pick(['<', '<=', '>', '>=', '==', '!='])} ${ix(0)}`; } };
  const st = (d) => { switch (rnd(d ? 19 : 12)) { case 0: return `s = ${sx(2)}`; case 1: return `t = ${sx(2)}`; case 2: return `n = ${ix(1)}`; case 3: case 4: case 5: return `${mp()}[${sx(1)}] = ${ix(1)}`; case 6: return `remove(${mp()}, ${sx(1)})`; case 7: return `tags[${sx(1)}] = ${sx(1)}`;
    case 8: return `try { ${mp()}[${sx(1)}] += ${pick(['1', '0'])} } else { }`; case 9: return pick([`w.name = ${sx(1)}`, 'w.seen = g', 'w.seen = fresh(t)', 'w = u']); case 10: return pick([`push(ks, ${sx(1)})`, `bump(${mp()}, ${sx(1)})`, `s += ${sx(0)}`]);  case 11: return `n = ${pick(['fresh(s)', 'copy(m)'])}["a"] or n`;
    case 12: case 13: return `if ${bx(1)} { ${st(d - 1)} } else { ${st(d - 1)} }`; case 14: return `if let v = ${mp()}[${sx(1)}] { n = v } else { ${st(d - 1)} }`; case 15: return `for k in keys(${mp()}) { ${pick(['t = k', 'n = m[k] or n', 'remove(g, k)', 'if !has(m, k) { n = 1 }'])} }`; case 16: return `try { ${st(d - 1)}; ${st(d - 1)}; ${pick(['fail', `n = m[${sx(0)}]`, `m[${sx(0)}] += 1`])} } else { ${st(d - 1)} }`;
    case 17: return `try { ws["a"].${pick(['n = 1', `name = ${sx(1)}`, 'n += 0'])} } else { ws["a"] = w }`; default: return `for i in 0..2 { ${st(d - 1)} }`; } };
  const claim = () => pick([() => bx(2), () => bx(1), () => `has(${mp()}, ${sx(1)})`, () => `(${mp()}[${sx(1)}] or 0) == ${ix(1)}`, () => { const a = sx(1), x = mp(); return `len(${x}) >= (if has(${x}, ${a}) { 1 } else { 0 })`; }, () => `${sx(1)} != ${sx(1)}`, () => `len(${sx(1)}) >= len(${sx(0)})`, () => `(ws["a"].n or 0) == ${ix(0)}`, () => { const x = sx(1), y = sx(1); return `(${x} == ${y}) == (${x} + "a" == ${y} + "a")`; }])();
  const body = Array.from({ length: 1 + rnd(3) }, () => st(pick([1, 1, 2]))), lines = [];
  for (const b of body) { lines.push(b); lines.push(`assert ${claim()}`); if (rnd(2)) lines.push(`assert ${claim()}`); }
  return { lines, maps: true, req: `requires ${pick(['true', 'has(m, word)', 'len(m) == 1', 'word != "a" && len(word) == 1', '!has(g, "a") && len(g) > 0', '(m["a"] or 0) > 0'])} && i0 >= -3 && i0 < 100`,
    ens: pick(['len(m) == len(old(m))', '(m["a"] or 9) == (old(m)["a"] or 9)', 'has(m, word) == has(old(m), word)', 'len(g) >= len(old(g))', 'result == result', 'len(ks) >= len(old(ks))', 'has(old(m), "a") || has(m, "a")']) };
}
const mapText = (p, lines) => `struct W { name: str, n: int, seen: map[int] }
fn fresh(key: str) -> map[int] ensures has(result, key) && len(result) == 1 { let r: map[int] = dict(); r[key] = 1; r }
fn copy(x: map[int]) -> map[int] ensures len(result) >= 0 { let r: map[int] = dict(); for k in keys(x) { r[k] = x[k] or 0 }; r }
fn bump(x: map[int], key: str) ensures has(x, key) && len(x) >= len(old(x)) { x[key] = 5 }
fn f(m: map[int], g: map[int], tags: map[str], ws: map[W], ks: [str], word: str, i0: int, u: W) -> int ${p.req}
    ensures ${p.ens} {
  var s = word
  var t = "a"
  var n = i0
  var w = u
${lines.map((l) => '  ' + l).join('\n')}
  n
}`;
function mapArgs() {
  const key = () => pick(RAW), num = () => rnd(6) - 1, map = (v) => new Map(Array.from({ length: rnd(4) }, () => [key(), v()])), m = map(num), g = rnd(3) ? map(num) : m;
  const W = () => ({ $s: 'W', name: key(), n: num(), seen: pick([m, g, map(num)]) });
  return [m, g, map(key), map(W), Array.from({ length: rnd(3) }, key), key(), rnd(8) - 2, W()];
}
(async () => {
  let progs = 0, proven = 0, claims = 0, runs = 0, reached = 0, skipped = new Map();
  for (let k = 0; k < COUNT && bad < 5; k++) {
    const p = k % 2 ? mapProgram() : program(), show = p.maps ? mapText : text, code = show(p, p.lines), c = S.compile(code, { official: true });
    if (c.errors.length) { bad++; console.log('does not compile:', c.errors[0].message, '\n' + code); continue; }
    const t0 = Date.now(), v = S.verifyAll(c.ast, code, 'f.sp', { all: true, timeoutMs: 120, breakTries: 0 }), f = v.gen.fns.find((x) => x.name === 'f');
    if (process.env.SHOW === String(k)) { console.log(code); process.exit(0); }
    if (process.env.WHY) console.log(k, p.maps ? 'maps' : 'floats', v.gen.fns.reduce((n, x) => n + x.obligations.length, 0), 'obligations', Date.now() - t0, 'ms');
    if (f.status !== 'verified') { skipped.set(f.reason, (skipped.get(f.reason) || 0) + 1); continue; }
    progs++;
    // an assert is assumed by what follows it, so a claim counts only when every obligation before it is proven too
    const base = code.split('\n').findIndex((l) => l === '  var q = p' || l === '  var w = u') + 2, keep = [], bads = f.obligations.filter((o) => o.result.status !== 'proven').map((o) => o.line);
    p.lines.forEach((l, i) => { const line = base + i; if (l.startsWith('assert')) { claims++; if (!bads.includes(line)) { keep.push(l); proven++; } else keep.push('let gone' + i + ' = 0'); } else keep.push(l); });
    // leave out the false ones and prove again: now nothing rests on them
    const code2 = show(p, keep), c2 = S.compile(code2, { official: true }), v2 = S.verifyAll(c2.ast, code2, 'f.sp', { all: true, timeoutMs: 120, breakTries: 0 }), f2 = v2.gen.fns.find((x) => x.name === 'f');
    const ok = new Set(f2.obligations.filter((o) => o.result.status !== 'proven').map((o) => o.line));
    const r = await S.load(code2, { official: true, wasm: false });
    if (r.errors.length) { bad++; console.log('does not compile:', r.errors[0].message, '\n' + code2); continue; }
    for (let j = 0; j < 400; j++) {
      const g = () => (rnd(3) ? pick([0, 1, 2, 0.5, 3, 10, 0.1, -1, -2.5, 1e-9]) : rf()), P = () => ({ $s: 'P', a: g(), k: rnd(30) }), list = (h) => Array.from({ length: rnd(4) }, h);
      const args = p.maps ? mapArgs() : [g(), g(), rnd(12) - (rnd(3) ? 0 : 3), rnd(9), P(), list(g), list(P)], shown = args.map((x) => JSON.stringify(x, (_, v) => (v instanceof Map ? Object.fromEntries(v) : typeof v === 'number' && !Number.isFinite(v) ? String(v) : v))).join(', ');
      runs++;
      try { r.fns.f(...args); reached++; } catch (e) {
        const err = String(e.message || e), line = Number((/line (\d+)/.exec(err) || [])[1] || 0);
        if (/requires/.test(err) || ok.has(line)) continue;      // a bad input, or a step that wasn't proven
        bad++; console.log('PROVEN BUT FAILS:', err, '\n   f(' + shown + ')\n' + code2); break;
      }
    }
  }
  console.log(`prover: ${facts} facts about floats checked; ${progs} programs, ${proven} of ${claims} claims proven, ${runs} runs (${reached} to the end); ${bad} wrong`);
  if (process.env.WHY) console.log([...skipped]);
  process.exit(bad ? 1 : 0);
})();
