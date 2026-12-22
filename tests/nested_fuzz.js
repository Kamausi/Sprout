// Random functions on arrays inside structs, enums and other arrays, with the same array in several
// places at once, plus sort(), undo and arrays passed twice. WebAssembly must leave everything exactly
// as JavaScript does, including which arrays are still the same array afterwards.
//   node tests/nested_fuzz.js [programs] [seed]        SHOW=1 prints what doesn't compile
const S = require('../src/load.js');
const N = +(process.argv[2] || 400); let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)];
const HEAD = `struct P { n: int, xs: [int], ok: bool, fs: [float] }
struct Q { p: P, g: [[int]], w: float }
enum E { None, Some(xs: [int], k: int), Pair(a: P, on: bool) }
`;
const PARAMS = 'a: [int], b: [int], f: [float], o: [bool], g: [[int]], ps: [P], es: [E], p: inout P, q: inout Q, n: int';
const ARGS = 'a, b, f, o, g, ps, es, &p, &q';
const ix = () => pick(['0', '0', '1', '1', '2', 'i % 2', 'n % 3', '7']);
const P = () => pick(['p', 'q.p', `ps[${ix()}]`]);
const ints = (d = 1) => pick(['a', 'b', `g[${ix()}]`, `q.g[${ix()}]`, `${P()}.xs`, ...(d ? [`[${int()}, ${int()}]`, `made(${int()})`, '[]', `[${int()}]`] : [])]);
const grid = () => pick(['g', 'q.g']);
const floats = () => pick(['f', `${P()}.fs`]);
const int = () => pick([() => String(rnd(31) !== 7 ? rnd(9) : '9007199254740985'), () => 'n', () => 't', () => 'i', () => `len(${ints(0)})`, () => `${ints(0)}[${ix()}]`, () => `${grid()}[${ix()}][${ix()}]`, () => `${P()}.n`, () => `take(${ints(0)}, ${ints(0)}, ${ix()})`, () => `(${rnd(9)} - n)`])();
const flt = () => pick([() => pick(['0.0', '-0.0', '1.5', '0.0 / 0.0', '-1.0 / 0.0', '2.0']), () => `${floats()}[${ix()}]`, () => `float(${int()})`, () => 'q.w']);
const newP = () => `P { n: ${int()}, xs: ${ints()}, ok: ${pick(['true', 'false'])}, fs: ${pick([floats(), '[]', '[1.5, -0.0]'])} }`;
const aP = () => pick([P, newP])();
const enm = () => pick(['E.None', `E.Some(${ints()}, ${int()})`, `E.Pair(${aP()}, ${pick(['true', 'false'])})`, `es[${ix()}]`]);
const act = (d) => pick([
  () => `${ints(0)}[${ix()}] ${pick(['=', '+='])} ${int()}`, () => `${grid()}[${ix()}] = ${ints()}`, () => `${P()}.xs = ${ints()}`, () => `${P()}.n ${pick(['=', '+='])} ${int()}`,
  () => `push(${ints(0)}, ${int()})`, () => `push(${grid()}, ${ints()})`, () => `push(ps, ${aP()})`, () => `push(es, ${enm()})`, () => `es[${ix()}] = ${enm()}`,
  () => `if let x = pop(${ints(0)}) { t += x }`, () => `if let x = pop(${grid()}) { t += len(x); push(x, 5) }`, () => `if let x = pop(ps) { t += x.n; push(x.xs, 6) }`,
  () => `sort(${ints(0)})`, () => `sort(${ints(0)})`, () => `sort(${floats()})`, () => 'sort(o)', () => `${floats()}[${ix()}] = ${flt()()}`, () => `push(${floats()}, ${flt()()})`, () => `push(o, ${pick(['true', 'false'])})`,
  () => `ps[${ix()}] = ${aP()}`, () => `p = ${aP()}`, () => `q.p = ${aP()}`, () => `q.g = ${pick(['g', `[${ints()}, ${ints()}]`, '[]'])}`, () => `q = Q { p: ${aP()}, g: ${grid()}, w: ${flt()()} }`,
  () => `let r: [int] = ${ints()}; push(r, ${int()}); ${grid()}[${ix()}] = r`, () => `var c = ${aP()}; c.n += 1; push(c.xs, 4); ps[${ix()}] = c`, () => `${grid()}[${ix()}] = array(2, ${int()})`,
  () => `for x in ${ints(0)} { t += x % 100 }`, () => `for r in ${grid()} { t += len(r); push(r, 1) }`, () => `for &r in ps { r.n += 1; r.xs = ${ints()} }`, () => `for r in ps { t += r.n; push(r.fs, 0.5) }`,
  () => `for e in es { match e { None => { t += 1 }, Some(xs, k) => { t += k; push(xs, k) }, Pair(a2, on) => { if on { t += a2.n }; push(a2.xs, 3) } } }`,
  () => `t += take(${ints(0)}, ${ints(0)}, ${ix()})`, () => `touch(&${pick(['p', 'q.p'])}, ${ints(0)})`,
  ...(d > 0 ? [() => `try { ${acts(d - 1)}; if t % 2 == 0 { fail } } else { t += 1 }`, () => `try { ${acts(d - 1)}; ${acts(d - 1)}; fail } else { ${acts(d - 1)} }`, () => `if t % 3 == 0 { ${acts(d - 1)} } else { ${acts(d - 1)} }`] : []),
])();
const safe = (d) => { const a = act(d); return /^(try|for|if)/.test(a) || rnd(4) === 0 ? a : `try { ${a} } else { t += 1 }`; };
const acts = (d) => Array.from({ length: 1 + rnd(3) }, () => safe(d)).join('; ');
const HELP = `fn made(n: int) -> [int] { let r: [int] = []; for i in 0..(n % 5) { push(r, i * n % 7) }; r }
fn take(x: [int], y: [int], k: int) -> int { var t = 0; try { for i in 0..2 { x[i] = y[i] + 1; t += y[k] }; if len(x) < 9 { push(x, t) }; t += y[k + 1] } else { t += 1 }; t }
fn touch(p: inout P, x: [int]) { for i in 0..2 { p.n += i; p.xs = x }; push(p.xs, 8) }
fn back(g: [[int]], ps: [P], k: int) -> [int] <fails> { var t = 0; for i in 0..2 { t += i }; if k == 0 { return g[t] }; if k == 1 { return ps[0].xs }; [t] }
fn backp(ps: [P], a: [int], k: int) -> P <fails> { for i in 0..2 { if i == k { return ps[i] } }; P { n: k, xs: a, ok: true, fs: [] } }
fn backe(es: [E], k: int) -> E <fails> { for i in 0..k { push(es, es[i]) }; es[k] }
fn backg(g: [[int]], a: [int], k: int) -> [[int]] { let r: [[int]] = []; for i in 0..k { push(r, a); push(r, [i]) }; if k == 2 { return g }; r }
`;
const SHOWS = `fn showp(p: P) { print(p.n, p.xs, p.ok, p.fs) }
fn showe(e: E) { match e { None => { print("none") }, Some(xs, k) => { print("some", xs, k) }, Pair(a, on) => { print("pair", on); showp(a) } } }
fn show() { print(a, b, f, o, g); for x in ps { showp(x) }; for e in es { showe(e) }; showp(p); showp(q.p); print(q.g, q.w) }
fn poke() { push(a, 101); push(b, 102); try { push(g[0], 103); push(q.g[1], 104) } else { }; push(p.xs, 105); push(q.p.xs, 106); try { push(ps[0].xs, 107) } else { }; for x in ps { push(x.fs, 9.5) }; push(f, 8.5) }
`;
function program() {
  const F = 3, src = [HEAD, HELP];
  for (let i = 0; i < F; i++) src.push(`fn t${i}(${PARAMS}) -> int <fails> {\n  var t = 0\n  for i in 0..${1 + rnd(3)} {\n    ${Array.from({ length: 2 + rnd(3) }, () => safe(2)).join('\n    ')}\n  }\n  t\n}`);
  src.push(`var a = [3, 1, 2]\nvar b = [5, 4]\nvar f = [2.5, 0.0, -0.0, 1.0]\nvar o = [true, false, true]\nvar g = [a, b, ${pick(['a', '[9, 8]', 'b'])}]
var p = P { n: 1, xs: ${pick(['a', 'b', '[1, 2]'])}, ok: true, fs: ${pick(['f', '[0.5]'])} }
var ps = [p, P { n: 2, xs: ${pick(['a', 'b', '[]'])}, ok: false, fs: f }]
var es = [E.Some(a, 1), E.None, E.Pair(p, true), E.Some(b, 2)]
var q = Q { p: p, g: ${pick(['g', '[a, b]', '[[1], a]'])}, w: 0.5 }`, SHOWS);
  for (let k = 0; k < 4; k++) {
    const call = `t${rnd(F)}(${rnd(5) ? ARGS : ARGS.replace('a, b', pick(['a, a', 'b, b']))}, ${rnd(6)})`;
    src.push(rnd(4) ? `print(${call} or -1)` : `try { a[0] = 50; print(${call}); push(ps, p); fail } else { print("undone") }`, 'show()', 'poke()', 'show()');
    src.push(pick([() => `try { let r = back(g, ps, ${rnd(3)}); push(r, 77); print(r) } else { }`, () => `try { var r = backp(ps, a, ${rnd(3)}); push(r.xs, 78); r.n = 9; showp(r) } else { }`, () => `try { let r = backe(es, ${rnd(3)}); showe(r); match r { Some(xs, k) => { push(xs, 79) }, _ => { } } } else { }`, () => `try { let r = backg(g, a, ${rnd(4)}); push(r[0], 80); print(r); push(r, a) } else { }`])(), 'show()');
  }
  return src.join('\n');
}
const CASES = {
  'one array as two types': `struct T { xs: [int], ys: [float] }\nfn f(t: T, n: int) -> float { var k = 0; for i in 0..n { push(t.ys, 0.5) }; for x in t.xs { k += x }; float(k + len(t.xs)) }\nfn any() { [] }\nlet e = any()\nlet t = T { xs: e, ys: e }\ntry { print(f(t, 2)); print(e) } else { print("failed", e) }`,
  'sort after memory grew': `fn f(n: int) -> int { var xs: [int] = []; for i in 0..n { push(xs, (i * 7919) % 1000003) }; sort(xs); xs[5] or -1 }\nprint(f(700000))`,
  'an inner array makes memory grow': `struct T { k: int, xs: [int] }\nfn f(ts: [T]) -> int { var t = 0; for a in ts { t += a.k * 1000 + len(a.xs); for x in a.xs { t += x } }; t }\nlet ts: [T] = []\nfor i in 0..8 { push(ts, T { k: i, xs: array(60000 * i, i) }) }\nprint(f(ts))`,
  'an inner array makes memory grow, in an enum': `enum E { None, Some(xs: [int], k: int) }\nfn f(ts: [E]) -> int { var t = 0; for a in ts { match a { None => { t += 1 }, Some(xs, k) => { t += k * 1000 + len(xs); for x in xs { t += x } } } }; t }\nlet ts: [E] = []\nfor i in 0..8 { push(ts, E.Some(array(60000 * i, i), i)) }\nprint(f(ts))`,
  'enums that hold arrays, compared': `enum E { None, Some(xs: [int], k: int) }\nfn f(a: E, b: E, n: int) -> int { var t = 0; for i in 0..n { if a == b { t += 1 } }; t }\nlet xs = [1, 2]\nprint(f(E.Some(xs, 1), E.Some(xs, 1), 3), f(E.Some(xs, 1), E.Some([1, 2], 1), 3), f(E.Some(xs, 1), E.Some([1, 3], 1), 3))`,
  'a rerun undoes the inner arrays': `fn f(g: [[int]], n: int) -> int { var t = 9007199254740000; for r in g { push(r, n); push(r, 3); t += n }; t }\nlet g = [[1], [2]]\nprint(f(g, 1), g)\nprint(f(g, 800), g)`,
};
(async () => {
  let ran = 0, bad = 0, invalid = 0, onJs = 0; const why = {}, stats = { calls: 0, bails: 0 };
  const run = async (src, o) => { const L = []; try { const r = await S.run(src, { out: (s) => { L.push(s); }, host: { wasmStats: o.wasm === false ? {} : stats }, ...o }); if (r.errors.length) return null; } catch (e) { L.push('STOP ' + e.message); } return L.join('\n'); };
  for (const name in CASES) {
    const w = S.compile(CASES[name], { wasm: 'always' }).wasm; if (w && w.error) { bad++; console.log(`WRONG case: ${name}: ${w.error}`); }
    const js = await run(CASES[name], { wasm: false });
    for (const o of [{ wasm: 'always' }, {}]) { const got = await run(CASES[name], o); if (got !== js || js === null) { bad++; console.log(`WRONG case: ${name} ${JSON.stringify(o)}\nwant ${js}\ngot  ${got}`); } }
    if (process.env.SHOW) console.log(name, js);
  }
  while (ran < N) {
    const src = program(), c = S.compile(src, { wasm: 'always' });
    if (c.errors.length) { why[c.errors[0].message] = (why[c.errors[0].message] || 0) + 1; if (++invalid > 20 * N + 100) { console.log('the generator makes too few valid programs', why); process.exit(1); } continue; }
    if (c.wasm.error) { bad++; console.log(c.wasm.error); }
    const stay = c.wasm.skipped.filter((s) => !/^(show|poke)/.test(s.name)); if (stay.length) { onJs++; if (process.env.SHOW) stay.forEach((s) => console.log(s.name, s.reason)); }
    ran++; const js = await run(src, { wasm: false });
    for (const o of [{ wasm: 'always' }, {}, { wasm: 'always', wasmNoChunk: true }]) {
      const got = await run(src, o); if (got === js) continue;
      if (bad++ < 2) { const x = js.split('\n'), y = got.split('\n'), i = x.findIndex((l, j) => l !== y[j]); console.log(`WRONG ${JSON.stringify(o)}\n${src}\nline ${i + 1}: want ${x[i]}\ngot  ${y[i]}`); } break;
    }
  }
  const done = { ...stats };
  // One row of a big grid, thousands of times: copying the grid in for each call would be ruinous, so
  // after a few of them the rest must run on JavaScript. And one long call must still use WebAssembly.
  const grid = `fn row(g: [[int]], i: int) -> int <fails> { var t = 0; for x in g[i] { t += x }; t }\nlet g: [[int]] = []\nfor i in 0..20000 { push(g, [i, 1]) }\nvar t = 0\nfor i in 0..5000 { t += row(g, i) or 0 }\nprint(t)`;
  const long = `fn all(g: [[int]], n: int) -> int { var t = 0; for k in 0..n { for r in g { for x in r { t += x } } }; t }\nlet g: [[int]] = []\nfor i in 0..2000 { push(g, [i, 1]) }\nfor i in 0..5 { print(all(g, 300)) }`;
  for (const [src, ok] of [[grid, (st) => st.calls > 0 && st.calls < 1000], [long, (st) => st.calls === 5]]) {
    stats.calls = stats.bails = 0; const js = await run(src, { wasm: false }), got = await run(src, {});
    if (got !== js || !ok(stats)) { bad++; console.log(`WRONG: WebAssembly ran ${stats.calls} calls of\n${src}\nwant ${js}\ngot  ${got}`); }
  }
  if (process.env.SHOW) console.log(why);
  console.log(`nested: ${Object.keys(CASES).length} cases and ${ran} programs, ${bad} wrong; ${onJs} kept a function on JavaScript; WebAssembly finished ${done.calls} calls and handed ${done.bails} back (${invalid} generated programs weren't valid)`);
  process.exit(bad ? 1 : 0);
})();
