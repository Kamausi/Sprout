// Random functions that fail and are caught: `f(x) or y`, `if let`, try, inside each other, through
// several calls, out of loops, with every kind of result. WebAssembly must agree with JavaScript on
// the results and on everything a failure undoes.
//   node tests/fails_fuzz.js [programs] [seed]        SHOW=1 prints what stays on JavaScript
const S = require('../src/load.js');
const toJS = S.toJS; S.toJS = (...a) => { const t = toJS(...a), end = '.then(() => Promise.all($tasks))'; if (t.split(end).length !== 2) throw new Error('where does a program end?'); return t.replace(end, () => `${end}.then(() => { if ($D) $out('a context for undoing stays open'); })`); };
const N = +(process.argv[2] || 400); let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)];
const TYPES = ['int', 'float', 'bool', 'str', '[int]', 'P', 'E', 'void'];
const PARAMS = 'xs: [int], fs: [float], bs: [bool], ps: [P], m: map[int], p: inout P, n: int';
const HEAD = `struct P { a: int, b: float, xs: [int] }\nenum E { None, One(k: int), Arr(xs: [int], f: float) }\n`;
const PAIR = `fn pair(x: inout P, y: inout P, k: int) -> int <fails> { for i in 0..2 { x.a += 1; y.a = x.a % 1000 + i }; if k == 2 { fail }; x.b = y.b; y.a }\n`;
let below = [], ret = 'int';   // the functions this one may call; what it returns
const args = () => `xs, fs, bs, ps, m, ${rnd(25) ? pick(['&p', '&p', '&q']) : `&ps[${ix()}]`}, ${pick(['n - 1', 'n', 'i', 't % 7', String(rnd(9))])}`;
const ix = () => pick(['0', '1', '2', 'i % 3', 'n % 4', '9']);
const calls = (ty) => below.filter((f) => f.ty === ty);
const int = (d = 1) => pick([() => String(rnd(20) ? rnd(9) : 9007199254740989), () => 'n', () => 't', () => 'i', () => `xs[${ix()}]`, () => `ps[${ix()}].a`, () => 'p.a', () => 'len(xs)', () => `m["k${rnd(3)}"]`, () => `(t / ${pick(['n', 'i', '2'])})`,
  ...(d && calls('int').length ? Array(4).fill(() => call('int')) : [])])();
const VALUE = {
  int: () => int(), float: () => pick(['0.5', 'p.b', `fs[${ix()}]`, 'float(t)']), bool: () => pick(['true', `bs[${ix()}]`, 't % 2 == 0']), str: () => pick(['"s"', '"s" + str(t)', 's']),
  '[int]': () => pick(['xs', 'p.xs', `ps[${ix()}].xs`, '[t, 1]']), P: () => pick(['p', `ps[${ix()}]`, `P { a: ${int(0)}, b: 1.5, xs: xs }`]), E: () => pick(['E.None', `E.One(${int(0)})`, 'E.Arr(xs, 2.5)', 'E.Arr([t], p.b)']),
};
const SAFE = { int: ['0', 't', '7'], float: ['0.25', 'p.b'], bool: ['false', 'true'], str: ['"none"', 's'], '[int]': ['[]', 'xs', '[3]'], P: ['p', 'q', 'P { a: 3, b: 0.0, xs: [] }'], E: ['E.None', 'E.One(4)'] };
const USE = { int: (v) => `t += ${v} % 1000`, float: (v) => `p.b = ${v}`, bool: (v) => `if ${v} { t += 1 }`, str: (v) => `s = ${v}`, '[int]': (v) => `let r: [int] = ${v}; push(r, t % 10)`, P: (v) => `q = ${v}`, E: (v) => `match ${v} { None => { t += 1 }, One(k) => { t += k % 50 }, Arr(ys, f) => { push(ys, 1) } }` };
const call = (ty) => { const c = calls(ty); return c.length ? `${pick(c).name}(${args()})` : VALUE[ty](); };
const act = (d) => { const ty = pick(TYPES); return pick([
  () => `xs[${ix()}] ${pick(['=', '+='])} ${int()}`, () => `push(xs, ${int()})`, () => `if let x = pop(xs) { t += x % 9 }`, () => `fs[${ix()}] += 0.5`, () => `bs[${ix()}] = ${VALUE.bool()}`, () => `ps[${ix()}].a = ${int()}`, () => `ps[${ix()}] = ${VALUE.P()}`,
  () => `m["k${rnd(3)}"] = ${int()}`, () => `remove(m, "k${rnd(3)}")`, () => `p.a ${pick(['=', '+='])} ${int()}`, () => `p.xs = ${VALUE['[int]']()}`, () => `s = s + "x"`, () => `t = ${int()}`, () => `sort(xs)`, () => `t += pair(${pick(['&p', '&q', `&ps[${ix()}]`])}, &ps[${ix()}], ${ix()})`, () => `t += pair(&p, &q, i) or 3`,
  () => (ty === 'void' ? (calls('void').length ? call('void') : 'fail') : USE[ty](call(ty))), () => (ty === 'void' ? 'fail' : USE[ty](call(ty))),
  ...Array(3).fill(() => (ty === 'void' ? `try { ${calls('void').length ? call('void') : 'fail'} } else { t += 1 }` : USE[ty](`(${call(ty)} or ${pick(SAFE[ty])})`))),
  ...(d > 0 ? [() => `if ${pick(['t % 2 == 0', 'i == 1', `${int()} > 3`])} { ${acts(d - 1)} }${rnd(2) ? ` else { ${acts(d - 1)} }` : ''}`, ...Array(3).fill(() => `try { ${acts(d - 1)}${rnd(3) ? '' : '; fail'} } else { ${acts(d - 1)} }`),
    () => (ty === 'void' ? `t += 2` : `if let v = ${call(ty)} { ${USE[ty]('v')}; ${acts(d - 1)} } else { ${acts(d - 1)} }`), () => `if t % ${2 + rnd(3)} == 0 { fail }`, () => `for j in 0..${pick(['2', '3', 'n', '12'])} { ${acts(d - 1)}${rnd(3) ? '' : `; if j == ${rnd(4)} { ${pick(['break', 'continue', `return${ret === 'void' ? '' : ' ' + pick(SAFE[ret])}`])} }`} }`,
    () => `for &x in ps { ${pick(['x.a += j0', `ps[${ix()}] = q; x.a += 1`, 'x = q; x.b += 0.5', 'x.xs = [t]', acts(0)])}; x.a += 1 }`.replace('j0', 't % 5'),
    () => `for j in 0..len(xs) { ${pick(['xs[j] += j', 'fs[0] += 0.5; xs[j] = t', 'bs[j % 3] = j > n'])} }`, () => `for a in 0..${pick(['6', 'n'])} { for b in 0..${pick(['5', 'len(xs)'])} { ${pick(['xs[b] = xs[b] % 100 + a', 'fs[b % 4] += float(a)', 'bs[b % 3] = a > 2'])} } }`] : []),
])(); };
const acts = (d) => Array.from({ length: 1 + rnd(3) }, () => act(d)).join('; ');
function program() {
  below = []; const src = [HEAD, PAIR], F = 6;
  for (let k = 0; k < F; k++) {
    ret = k === F - 1 ? 'int' : pick(TYPES);
    const self = { name: `f${k}`, ty: ret };
    if (ret === 'int' && rnd(3) === 0) below.push({ name: `(if n <= 0 { 1 } else { f${k}`, ty: 'never' });
    const rec = ret === 'int' && rnd(2) ? `if n > 0 { t += f${k}(xs, fs, bs, ps, m, &p, n - 1) ${rnd(2) ? 'or 2' : ''} }` : '';
    src.push(`fn f${k}(${PARAMS})${ret === 'void' ? '' : ' -> ' + ret} <fails> {\n  var t = n\n  var s = "a"\n  var q = p\n  for i in 0..${1 + rnd(4)} {\n    ${Array.from({ length: 1 + rnd(3) }, () => act(2)).join('\n    ')}\n  }\n  ${rec}\n${ret === 'void' ? '' : `  ${VALUE[ret]()}\n`}}`);
    below = below.filter((f) => f.ty !== 'never'); below.push(self);
  }
  // one that handles everything, so nothing it calls can throw to JavaScript
  src.push(`fn top(${PARAMS}) -> int {\n  var t = 0\n  for i in 0..3 { t += f${F - 1}(xs, fs, bs, ps, m, &p, i + n) or 1000 }\n  t\n}`);
  src.push(`var xs = [3, 1, 2]\nvar fs = [0.5, 1.5, 2.5, 3.5]\nvar bs = [true, false, true]\nvar ps = [P { a: 1, b: 0.5, xs: xs }, P { a: 2, b: 1.5, xs: [7] }, P { a: 3, b: 2.5, xs: [8, 9] }]\nvar m: map[int] = dict()\nm["k0"] = 5\nm["k1"] = 6\nvar p = P { a: 4, b: 0.25, xs: [1, 2] }
fn show() { print(xs, fs, bs, p.a, p.b, p.xs, has(m, "k0"), m["k1"] or -1, m["k2"] or -1); for x in ps { print(x.a, x.b, x.xs) } }`);
  const by = () => pick(['&p', '&p', '&p', '&ps[0]']);
  for (let k = 0; k < 5; k++) src.push(pick([`print(pair(&ps[${rnd(2)}], &ps[${rnd(2)}], ${rnd(3)}) or -5)`, `print(top(xs, fs, bs, ps, m, ${by()}, ${rnd(4)}))`, `print(f${F - 1}(xs, fs, bs, ps, m, ${by()}, ${rnd(4)}) or -1)`, `try { f${rnd(F)}(xs, fs, bs, ps, m, ${by()}, ${rnd(4)}); print("fine") } else { print("failed") }`]), 'show()');
  return src.join('\n');
}
const CASES = {
  'a list made in a try, changed in one inside it and again after that': `struct A { a: int }\nvar g = 1\nfn f(l: [A]) { try { l[0] = A { a: 5 }; if g > 7 { fail } } else {}; let q = pop(l) or A { a: 1 }; print(q) }\nfn h() { var l = [A { a: 3 }]; f(l) }\ntry { h(); fail } else {}\nprint("done")`,
  'the same, with push and pop': `struct A { a: int }\nvar g = 1\nfn f(l: [A]) { try { push(l, A { a: 5 }); let z = pop(l); push(l, A { a: 6 }); if g > 7 { fail } } else {}; let q = pop(l) or A { a: 1 }; let r = pop(l) or A { a: 1 }; push(l, r); print(q, r, l) }\nfn h() { var l = [A { a: 3 }]; f(l); f(l) }\ntry { h(); try { h(); fail } else {}; fail } else {}\nprint("done")`,
  'the same, with strings and lists': `var g = 1\nfn f(l: [str], m: [[int]]) { try { l[0] = "b" + str(g); push(l, "c" + str(g)); m[0] = [g, 2]; push(m, [g, 3]); if g > 7 { fail } } else {}; let q = pop(l) or ""; let r = pop(l) or ""; push(l, "d" + str(g)); let s = pop(m) or [0]; print(q, r, l, s, m) }\nfn h() { var l = ["a" + str(g)]; f(l, [[1], [2]]) }\ntry { h(); fail } else {}\nprint("done")`,
  'lists made inside a context, changed by one inside it': `fn spoil(a: [int], b: [bool], n: int) <fails> { a[1] = 50; push(a, 9); b[1] = true; for i in 0..n { a[i] = 70 + i }; let old = pop(a); sort(a); fail }\nfn go(z: [int], n: int) -> int <fails> { var t = 0; try { let a = array(n, 3); let b = array(4, false); z[0] = 8; a[0] = 4; try { let c = array(3, 1); spoil(a, b, n); t += c[0] } else { t += 10 }; try { let c = [5, 6]; try { c[0] = 1; a[2] = 1; fail } else { t += c[0] * 100 }; spoil(c, b, 2) } else { t += 1000 }; for x in a { t += x }; if b[1] { t += 100000 }; if n > 30 { fail } } else { t += z[0] * 1000000 }; t }\nlet z = [2]\nprint(go(z, 5) or -1, z)\nprint(go(z, 40) or -1, z)`,
  'an element and its array': `struct P { a: int, b: int }\nfn f(ps: [P], p: inout P, n: int) <fails> { for i in 0..n { ps[0].a += 10; p.a += 1 } }\nfn go(ps: [P], n: int) -> int <fails> { f(ps, &ps[0], n); ps[0].a }\nlet ps = [P { a: 1, b: 1 }]\nprint(go(ps, 3) or -1)\ntry { f(ps, &ps[0], 3) } else { }\nprint(ps[0].a or -1)`,
  'a field of an element and its array': `struct P { a: int }\nstruct Q { n: int, p: P }\nfn f(qs: [Q], p: inout P, n: int) <fails> { for i in 0..n { qs[0].p.a += 10; p.a += 1 } }\nfn go(qs: [Q], n: int) -> int <fails> { f(qs, &qs[0].p, n); qs[0].p.a }\nlet qs = [Q { n: 0, p: P { a: 1 } }]\nprint(go(qs, 3) or -1)\ntry { f(qs, &qs[0].p, 3) } else { }\nprint(qs[0].p.a or -1)`,
  'an element and its array inside a struct': `struct P { a: int }\nstruct W { ps: [P] }\nfn f(w: W, p: inout P, n: int) <fails> { for i in 0..n { w.ps[0].a += 10; p.a += 1 } }\nfn go(w: W, n: int) -> int <fails> { f(w, &w.ps[0], n); w.ps[0].a }\nlet w = W { ps: [P { a: 1 }] }\nprint(go(w, 3) or -1)\ntry { f(w, &w.ps[0], 3) } else { }\nprint(w.ps[0].a or -1)`,
  'one variable twice': `struct P { a: int }\nfn f(p: inout P, q: inout P, n: int) { for i in 0..n { p.a += 1; q.a = p.a * 2 } }\nfn go(n: int) -> int { var x = P { a: 1 }; f(&x, &x, n); x.a }\nprint(go(3))\nvar y = P { a: 1 }\nf(&y, &y, 3)\nprint(y.a)`,
  'a variable and its field': `struct P { a: int }\nstruct Q { n: int, p: P }\nfn f(q: inout Q, p: inout P, n: int) { for i in 0..n { q.p.a += 1; p.a = p.a * 2 } }\nfn go(n: int) -> int { var x = Q { n: 1, p: P { a: 1 } }; f(&x, &x.p, n); x.p.a }\nprint(go(3))\nvar y = Q { n: 1, p: P { a: 1 } }\nf(&y, &y.p, 3)\nprint(y.p.a)`,
  'one element twice': `struct P { a: int }\nfn f(p: inout P, q: inout P, n: int) { for i in 0..n { p.a += 1; q.a = p.a * 2 } }\nfn go(ps: [P], i: int, k: int, n: int) -> int <fails> { f(&ps[i], &ps[k], n); ps[i].a * 100 + ps[k].a }\nlet ps = [P { a: 1 }, P { a: 5 }]\nprint(go(ps, 0, 1, 3) or -1, go(ps, 1, 0, 3) or -1, go(ps, 1, 1, 3) or -1)`,
  'an element and its field': `struct P { a: int }\nstruct Q { n: int, p: P }\nfn f(q: inout Q, p: inout P, n: int) { for i in 0..n { q.p.a += 1; p.a = p.a * 2 } }\nfn go(qs: [Q], i: int, n: int) -> int <fails> { f(&qs[0], &qs[i].p, n); qs[i].p.a }\nlet qs = [Q { n: 1, p: P { a: 1 } }, Q { n: 2, p: P { a: 2 } }]\nprint(go(qs, 0, 3) or -1, go(qs, 1, 3) or -1)`,
  'much written, then undone': `fn f(a: [int], b: [bool], n: int, stop: int) <fails> { for k in 0..n { for i in 0..len(a) { if i == stop { return }; a[i] = a[i] * 3 % 1000 + k; b[i % 8] = k % 2 == 0 } }; push(a, 1); fail }\nfn go(a: [int], b: [bool], n: int, stop: int) -> int <fails> { var t = 0; for r in 0..2 { try { a[0] += 1; f(a, b, n, stop); t += 1 } else { t += 10; a[1] += 1 } }; t }\nlet a = array(3000, 7)\nlet b = array(8, false)\nprint(go(a, b, 100, -1) or -1, a[0] or -1, a[1] or -1, a[2999] or -1, len(a), b)\nprint(go(a, b, 100, 2000) or -1, a[0] or -1, a[1] or -1, a[1999] or -1, a[2000] or -1, b)`,
  'a context opened after much was written': `fn busy(a: [int], n: int) <fails> { var i = 0; while i < n { a[i % 64] = a[i % 64] % 1000 + i; i += 1 } }\nfn go(a: [int]) -> int <fails> { try { busy(a, 200000); a[0] = 1; a[70] = 1; try { a[0] = 2; a[70] = 2; a[5] += 1; fail } else { a[1] = 3 } } else { }; a[0] * 10 + a[70] }\nlet a = array(100, 7)\nprint(go(a) or -1, a[0] or -1, a[1] or -1, a[5] or -1)`,
  'an undone context that wrote much': `fn busy(a: [int], n: int) <fails> { var i = 0; while i < n { a[i % 64] = a[i % 64] % 1000 + i; i += 1 } }\nfn go(a: [int]) -> int <fails> { try { a[9] = 8; try { busy(a, 200000); fail } else { a[3] = 1 }; a[0] = 2; a[5] = 2; fail } else { a[1] = 3 }; a[0] * 10 + a[5] }\nlet a = array(100, 7)\nprint(go(a) or -1, a[0] or -1, a[1] or -1, a[3] or -1, a[9] or -1)`,
  'bools written much, then their neighbours': `fn f(b: [bool], n: int) <fails> { var i = 0; while i < n { b[i % 2 * 8] = i % 3 == 0; i += 1 }; for j in 0..len(b) { b[j] = true }; fail }\nfn go(b: [bool], n: int) -> int { var t = 0; for r in 0..2 { try { f(b, n) } else { t += 1 } }; t }\nlet b = array(16, false)\nprint(go(b, 200000), b)`,
  'much written on both sides of the undo log': `fn f(a: [int], n: int) <fails> { var j = 0; while j < 70000 { a[j % 36000] = a[j % 36000] + 1; j += 1 }; let b: [int] = []; for i in 0..n { push(b, i) }; var k = 0; while k < 8 { for i in 0..n { a[i] = a[i] + k; b[i] = b[i] + a[i] }; k += 1 }; if b[5] > 0 { fail } }\nfn go(a: [int], n: int) -> int <fails> { var t = 0; for r in 0..2 { try { f(a, n) } else { t += 1 } }; var s = 0; for x in a { s += x }; s * 10 + t }\nlet a: [int] = []\nfor i in 0..36000 { push(a, i % 10) }\nprint(go(a, 15000) or -1, a[1] or -1, a[14999] or -1)`,
  'rows written by a loop inside a try': `fn f(a: [int], rows: [[int]], n: int) <fails> { for k in 0..n { for i in 0..len(a) { a[i] = a[i] + k; rows[k % 2][i] = k + i } }; if a[0] > 0 { fail } }\nfn go(a: [int], rows: [[int]], n: int) -> int { var t = 0; for r in 0..2 { try { f(a, rows, n) } else { t += 1 } }; t }\nlet a = array(50, 7)\nlet rows = [array(50, 1), array(50, 2)]\nprint(go(a, rows, 40), a[3] or -1, rows[0][3] or -1, rows[1][49] or -1)`,
  'one struct changed by two contexts': `struct P { a: int, b: int }\nfn bump(p: inout P, n: int) { for i in 0..n { p.a += 1 } }\nfn touch(ps: [P], n: int) { for i in 0..n { try { ps[0].b += 1 } else { } } }\nlet ps = [P { a: 1, b: 1 }, P { a: 2, b: 2 }]\ntry { bump(&ps[0], 5); try { touch(ps, 3); fail } else { print(ps[0].a or -1, ps[0].b or -1) }; fail } else { }\nprint(ps[0].a or -1, ps[0].b or -1)`,
  'a struct held by reference while a new one takes its place': `struct P { a: int }\nfn swap(ps: [P], n: int) <fails> { for i in 0..n { ps[0] = P { a: i * 10 } } }\nfn popper(ps: [P], n: int) <fails> { for i in 0..n { if let x = pop(ps) { push(ps, P { a: i * 10 + 5 }) } } }\nfn hold(ps: [P], p: inout P, n: int) <fails> { swap(ps, n); p.a += 1 }\nfn hold2(ps: [P], p: inout P, n: int) <fails> { print("on JavaScript"); swap(ps, n); p.a += 1 }\nfn outer(ps: [P], n: int) <fails> { swap(ps, n) }\nlet gs = [P { a: 7 }]\nfn hold3(p: inout P, n: int) <fails> { print("global"); outer(gs, n); p.a += 1 }\nfn hold4(p: inout P, n: int) <fails> { print("pop"); popper(gs, n); p.a += 1 }\nlet ps = [P { a: 1 }]\ntry { hold(ps, &ps[0], 3) } else { }\nprint(ps[0].a or -1)\ntry { hold2(ps, &ps[0], 3) } else { }\nprint(ps[0].a or -1)\ntry { hold3(&gs[0], 3) } else { }\nprint(gs[0].a or -1)\ntry { hold4(&gs[0], 3) } else { }\nprint(gs[0].a or -1)\nfor &x in ps { try { swap(ps, 4) } else { }; x.a += 100 }\nprint(ps[0].a or -1)\nfn loop(ps: [P], n: int) <fails> { for i in 0..n { for &x in ps { ps[0] = P { a: 50 + i }; x.a += 1 } } }\ntry { loop(ps, 2) } else { }\nprint(ps[0].a or -1)\nfn loop2(ps: [P], n: int) <fails> { for i in 0..n { for &x in ps { swap(ps, 2); x.a += 1 } } }\ntry { loop2(ps, 2) } else { }\nprint(ps[0].a or -1)\ntry { swap(ps, 6) } else { }\nprint(ps[0].a or -1)\nstruct Q { p: P, n: int }\nfn turn(p: inout P, k: int) { p = P { a: p.a + k } }\nfn fill(ps: [P], n: int) { for i in 0..n { for &x in ps { x = P { a: x.a + i }; turn(&x, 1) } } }\nfill(ps, 3)\nprint(ps[0].a or -1)\nfn nest(qs: [Q], n: int) <fails> { for i in 0..n { qs[0].p = P { a: i } } }\nfn hold5(qs: [Q], p: inout P, n: int) <fails> { print("a field"); nest(qs, n); p.a += 50 }\nlet qs = [Q { p: P { a: 1 }, n: 2 }]\ntry { hold5(qs, &qs[0].p, 3) } else { }\nprint(qs[0].p.a or -1)\nfn whole(q: inout Q, n: int) { for i in 0..n { q = Q { p: P { a: i }, n: i } } }\nvar gq = Q { p: P { a: 1 }, n: 2 }\nfn hold6(p: inout P, n: int) { print("a field of a global"); whole(&gq, n); p.a += 50 }\nhold6(&gq.p, 4)\nprint(gq.p.a, gq.n)`,
  'a field held by reference while its struct is replaced': `struct P { a: int }\nstruct Q { p: P, n: int }\nlet qs = [Q { p: P { a: 1 }, n: 2 }]\nfn renew(qs: [Q], n: int) <fails> { for i in 0..n { qs[0] = Q { p: P { a: i }, n: i } } }\nfn hold7(qs: [Q], p: inout P, n: int) <fails> { print(1); renew(qs, n); p.a += 70 }\ntry { hold7(qs, &qs[0].p, 3) } else { }\nprint(qs[0].p.a or -1)`,
  'structs in structs, changed far away, and then it fails': `struct P { a: int, b: float }\nstruct Q { n: int, p: P }\nstruct R { q: Q, k: int }\nfn far(rs: [R], n: int) { for i in 0..n { for &r in rs { r.q.p.a += i; r.q.p.b += 0.5; r.k += 1; r.q.n -= i } } }
fn one(r: inout R, n: int) { for i in 0..n { r.q.p.a += i; r.q.n += 1 } }
let rs = [R { q: Q { n: 1, p: P { a: 1, b: 1.5 } }, k: 1 }, R { q: Q { n: 2, p: P { a: 2, b: 2.5 } }, k: 2 }]\nvar r = R { q: Q { n: 3, p: P { a: 3, b: 3.5 } }, k: 3 }
try { far(rs, 500); one(&r, 500); one(&rs[1], 500); print(rs, r); fail } else { print(rs, r) }
try { try { far(rs, 500); one(&r, 500); fail } else { print(rs, r) }; far(rs, 300); one(&r, 300); try { far(rs, 200) } else { }; print(rs, r); fail } else { print(rs, r) }`,
  'a loop inside two contexts, that fails to the inner one, and one that fails to the outer one': `fn f(xs: [int], n: int) -> int {
  var t = 0
  try {
    xs[0] += 1
    try { xs[1] += 1; for i in 0..n { xs[2] += 1; if xs[2] > 7 { fail }; for j in 0..n { xs[3] += 1; if xs[3] > 40 { fail } } }; t += 1 } else { try { xs[4] += 1 } else { }; t += 10 }
    for i in 0..n { xs[5] += 1; if xs[5] > 9 { fail } }
    t += 100
  } else { try { xs[6] += 1 } else { }; t += 1000 }
  t
}
let xs = array(7, 0)\nfor n in [1, 2, 3, 5, 12, 2, 1] { print(f(xs, n), xs) }`,
  'out of two loops and two contexts at once, with a map': `fn f(m: map[int], n: int, most: int) -> int <fails> {
  for i in 0..n {
    try {
      m["a"] = i
      for j in 0..n { try { m["b"] = j; if i * j == most { return i * 100 + j }; if j == 4 { fail } } else { m["d"] = i * j } }
      if i == 1 { fail }
    } else { m["c"] = i }
  }
  -1
}
let m: map[int] = dict()
fn go(m: map[int], n: int, most: int) -> int { var r = 0; try { r = f(m, n, most); m["e"] = r; if r > 200 { fail } } else { m["f"] = most }; r }
for n in [1, 3, 5, 6] { for most in [0, 2, 6, 99] { print(go(m, n, most), m) } }`,
  'both sides of an if let can fail and write': `fn few(fs: [float]) -> float <fails> { for i in 0..4 { fs[9] += 0.5 }; 0.25 }
fn f(xs: [int], fs: [float]) -> int <fails> { if let v = few(fs) { fs[1] = few(fs) or 0.5 } else { xs[0] = 7 }; fail }
fn g(xs: [int], fs: [float]) -> int <fails> { var t = 0; if let v = few(fs) { t = int(few(fs) or 0.5) } else { xs[0] = 7; push(xs, 8); try { xs[1] = 9; few(fs) } else { xs[0] = 6 } }; fail }
fn h(xs: [int], fs: [float]) -> int <fails> { for t in 0..3 { if let v = few(fs) { fs[t] = few(fs) or 1.5 } else { xs[0] = t; if t == 1 { continue }; if let v = few(xs2(fs)) { fs[3] = few(fs) or 1.0 } else { xs[1] = t } } }; fail }
fn xs2(fs: [float]) -> [float] { fs }
fn go(xs: [int], fs: [float]) -> int { (f(xs, fs) or 1) + (g(xs, fs) or 10) + (h(xs, fs) or 100) }
let xs = [3, 4]
print(go(xs, []), xs)
let ys = array(10, 0.0)
print(go(xs, ys), xs, ys)`,
  'more distinct writes than the undo log holds': `fn f(a: [int]) <fails> { var i = 0; while i < len(a) { a[i] = a[i] + i; i += 1 }; fail }\nfn go(a: [int], n: int) -> int <fails> { var t = 0; for r in 0..n { try { f(a) } else { t += 1 }; a[r] = 9 }; t }\nlet a = array(300000, 1)\nprint(go(a, 3) or -1, a[0] or -1, a[2] or -1, a[3] or -1, a[299999] or -1)`,
};
(async () => {
  let ran = 0, bad = 0, invalid = 0, onJs = 0; const why = {}, stats = { calls: 0, bails: 0 };
  const run = async (src, o) => { const L = []; try { const r = await S.run(src, { out: (s) => { L.push(s); }, host: { wasmStats: o.wasm === false ? {} : stats }, ...o }); if (r.errors.length) return null; } catch (e) { L.push('STOP ' + e.message); } return L.join('\n'); };
  for (const name in CASES) {
    const c = S.compile(CASES[name], { wasm: 'always' }), js = await run(CASES[name], { wasm: false });
    if (js === null || (c.wasm || {}).error || js.includes('STOP')) { bad++; console.log(`WRONG case: ${name}: ${c.errors.map((e) => e.message)} ${(c.wasm || {}).error} ${js}`); continue; }
    for (const o of [{ wasm: 'always' }, {}]) { const got = await run(CASES[name], o); if (got !== js) { bad++; console.log(`WRONG case: ${name} ${JSON.stringify(o)}\nwant ${js}\ngot  ${got}`); } }
    if (process.env.SHOW) console.log(name, '|', js, '|', c.wasm.skipped.map((s) => s.name).join());
  }
  stats.calls = stats.bails = 0;
  while (ran < N) {
    const src = program(), c = S.compile(src, { wasm: 'always' });
    if (c.errors.length) { const w = c.errors[0].message; why[w] = (why[w] || 0) + 1; if (++invalid > 40 * N + 100) { console.log('the generator makes too few valid programs', why); process.exit(1); } continue; }
    if (c.wasm.error) { if (bad++ < 2) console.log(`WRONG ${c.wasm.error}\n${src}`); ran++; continue; }
    const stay = c.wasm.skipped.filter((s) => s.name !== 'show'); if (stay.length) { onJs++; if (process.env.SHOW) stay.forEach((s) => console.log(s.name, s.reason)); }
    ran++; const js = await run(src, { wasm: false });
    for (const o of [{ wasm: 'always' }, {}, { wasm: 'always', wasmNoChunk: true }]) {
      const got = await run(src, o); if (got === js) continue;
      if (bad++ < 2) { const x = js.split('\n'), y = got.split('\n'), i = x.findIndex((l, j) => l !== y[j]); console.log(`WRONG ${JSON.stringify(o)}\n${src}\nline ${i + 1}: want ${x[i]}\ngot  ${y[i]}`); } break;
    }
  }
  if (process.env.SHOW) console.log(why);
  console.log(`fails: ${Object.keys(CASES).length} cases and ${ran} programs, ${bad} wrong; ${onJs} kept a function on JavaScript; WebAssembly finished ${stats.calls} calls and handed ${stats.bails} back (${invalid} generated programs weren't valid)`);
  process.exit(bad ? 1 : 0);
})();
