// Random programs whose numbers travel: through lists (two names for one list, lists in lists), maps, fields, enum values, parameters, results,
// variables that everyone sees and a module. Natively a program is all there is, so ranges.js works out from the whole of it what can be in
// each of those (`V.ranges(prog, true)`), and checks are left out because of that. Here every whole number that's ever worked out has to lie in
// the range that's claimed for it there, and the native program has to print what JavaScript prints.
//   node tests/whole_fuzz.js [programs] [seed]    NATIVE=0: only the ranges. NATIVE=n: every n-th program natively too (default 6).
//   VALGRIND=1 checks memory as well. SPROUT=folder tests the compiler in another folder. FILE.spr ...: the ranges of these programs.
// First come cases written by hand, one for each way that a number can take: count 0 does only those.
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process'), home = process.env.SPROUT || path.join(__dirname, '..');
const S = require(path.join(home, 'src/load.js')), { buildNative } = require(path.join(home, 'src/native.js'));
const FILES = process.argv.slice(2).filter((x) => x.endsWith('.spr')), N = FILES.length ? 0 : +(process.argv[2] ?? 300), EACH = process.env.NATIVE === undefined ? 6 : +process.env.NATIVE; let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)], one = (a) => { const f = pick(a); return typeof f === 'function' ? f() : f; };

// Each list, field and variable gets numbers from its own zone, so that a number that got somewhere on a way nobody knew of stands out.
const ZONES = [[0, 9], [100, 163], [-50, -1], [1000, 1999], [70000, 70100], [-3, 3], [250, 255], [0, 1], [2147483000, 2147483647], [40, 47]];
const T = ['int', 'L', 'LL', 'M', 'ML', 'P', 'Q', 'E', 'PS', 'QS', 'ES'], TYPES = { int: 'int', L: '[int]', LL: '[[int]]', M: 'map[int]', ML: 'map[[int]]', P: 'P', Q: 'Q', E: 'E', PS: '[P]', QS: '[Q]', ES: '[E]' };
let made = 0, fns = [], me = 0, pools = {}, loops = 0, depth = 0, mod = null;
const ONE = { L: 'int', LL: 'L', QS: 'Q', ES: 'E' }, neat = (n) => (n < 0 ? `(${n})` : String(n));       // (a line that starts with a minus goes on with the one before it)
const name = (w) => `${w}${made++}`, zoneOf = new Map(), zone = (x) => { if (!zoneOf.has(x)) zoneOf.set(x, pick(ZONES)); return zoneOf.get(x); };
const has = (t) => pools[t].length > 0, v = (t) => pick(pools[t]), some = (t, d) => (has(t) && rnd(5) ? v(t).n : one([() => X(t, d - 1)]));
const vars = (t) => pools[t].filter((x) => x.w), add = (t, n, w) => pools[t].push({ n, w });
const inside = (f) => { const had = {}; for (const t of T) had[t] = pools[t].length; depth++; const r = f(); depth--; for (const t of T) pools[t].length = had[t]; return r; };
const at = () => pick(['0', '0', '1', '2', '3', '9', '-1', `(${X('int', 0)} & 3)`]), key = () => `"${pick(['a', 'b', 'c'])}"`;
const put = (x, d = 1) => {       // a number for x, from its zone
  const [lo, hi] = zone(x), k = Math.floor(Math.log2(hi - lo + 1));
  return one([() => neat(lo + rnd(hi - lo + 1)), () => neat(pick([lo, hi])), () => `(${lo} + (${X('int', d)} & ${2 ** k - 1}))`, () => `min(max(${X('int', d)}, ${lo}), ${hi})`, () => `(if ${C()} { ${lo + rnd(hi - lo + 1)} } else { ${lo} })`, () => `(${lo} + max(${X('int', d)}, 0) % ${hi - lo + 1})`]);
};
const call = (t) => {      // a function that comes later: so they always end
  const fs = fns.filter((f) => f.k > me && f.ret === t); if (!fs.length) return null;
  const f = pick(fs); return `${f.n}(${f.params.map((p) => (p.t === 'int' ? (rnd(4) ? put(p.n, 0) : X('int', 0)) : some(p.t, 0))).join(', ')})`;
};
const C = () => { const d = rnd(4) ? 0 : 1; return `(${X('int', d)} ${pick(['<', '<=', '>', '>=', '==', '!='])} ${X('int', d)})`; };
const val = (b) => `{ ${b} }`;
const cases = (t, d) => {      // a match with a value
  const e = some('E', 1), [n, l, m, p] = [name('n'), name('l'), name('m'), name('p')];
  return `(match (${e}) { A => ${val(X(t, d - 1))} B(${n}) => ${val(inside(() => { add('int', n); return t === 'int' ? pick([n, X(t, d - 1)]) : X(t, d - 1); }))} C(${l}, ${m}) => ${val(inside(() => { add('L', l); add('int', m); return t === 'L' ? l : t === 'int' ? m : X(t, d - 1); }))} D(${p}) => ${val(inside(() => { add('P', p); return t === 'P' ? p : t === 'int' ? `${p}.y` : X(t, d - 1); }))} })`;
};
function X(t, d) {      // an expression
  const own = () => (has(t) ? v(t).n : null), f = d > 0 && rnd(3) === 0 && call(t); if (f) return f;
  const both = [() => `(if ${C()} { ${X(t, d - 1)} } else { ${X(t, d - 1)} })`, () => cases(t, d), () => `(try { if ${C()} { fail }\n${X(t, d - 1)} } else { ${X(t, d - 1)} })`, () => { const q = name('t'); return `{ let ${q}: ${TYPES[t]} = ${X(t, d - 1)}; ${q} }`; }];
  if (t === 'int') {
    if (d <= 0) return own() || String(rnd(9));
    return one([() => own() || X(t, 0), () => own() || X(t, 0), () => put('any', d - 1), () => `(${some('L', d)}[${at()}] or ${X(t, 0)})`, () => `(${some('L', d)}[${at()}] or ${X(t, 0)})`, () => `(${some('LL', d)}[${at()}][${at()}] or ${X(t, 0)})`, () => `(${some('M', d)}[${key()}] or ${X(t, 0)})`, () => `(${some('ML', d)}[${key()}][${at()}] or ${X(t, 0)})`,
      () => (has('P') ? `${v('P').n}.${pick(['x', 'y'])}` : X(t, 0)), () => (has('Q') ? `${v('Q').n}.${pick(['n', 'p.x', 'p.y'])}` : X(t, 0)), () => (has('Q') ? `(${v('Q').n}.l[${at()}] or ${X(t, 0)})` : X(t, 0)), () => `(${some('PS', d)}[${at()}].${pick(['x', 'y'])} or ${X(t, 0)})`, () => `(${some('QS', d)}[${at()}].${pick(['n', 'p.x', 'l[0]'])} or ${X(t, 0)})`,
      () => `len(${some(pick(['L', 'LL', 'M', 'PS']), d)})`, () => (has('L') ? `(pop(${v('L').n}) or ${X(t, 0)})` : X(t, 0)), () => `(${X(t, d - 1)} % ${pick([2, 3, 7, 10, 64, 100, 1000])})`, () => `(${X(t, d - 1)} / ${pick([2, 3, 7, 10, 64, 100, 1000])})`, () => `(${X(t, d - 1)} ${pick(['+', '-'])} ${X(t, d - 1)})`, () => `(-${own() || X(t, 0)})`,
      () => `((${X(t, d - 1)} % ${pick([7, 100, 1000])}) * (${X(t, d - 1)} % ${pick([7, 100, 1000])}))`, () => `(${X(t, d - 1)} ${pick(['&', '|', '^'])} ${X(t, d - 1)})`, () => `(${X(t, d - 1)} ${pick(['>>', '<<', '>>>'])} ${rnd(9)})`, () => `${pick(['min', 'max'])}(${X(t, d - 1)}, ${X(t, d - 1)})`, () => `(${X(t, d - 1)} ${pick(['/', '%'])} (${X(t, d - 1)} + 0) or ${X(t, 0)})`,
      ...(mod ? [() => mod.int(d)] : []), ...both]);
  }
  if (t === 'M' || t === 'ML') return own() || (d > 1 ? one(both) : `{ let ${'dd'}: ${TYPES[t]} = dict(); dd }`);
  if (d <= 0 && has(t)) return own();
  const few = (f) => Array.from({ length: 1 + rnd(3) }, f).join(', ');
  const make = {
    L: () => { const z = name('z'); return `[${few(() => put(z, d - 1))}]`; }, LL: () => `[${few(() => X('L', d - 1))}]`, P: () => `P{ x: ${put('P.x', d - 1)}, y: ${put('P.y', d - 1)} }`, Q: () => (rnd(3) ? `Q{ n: ${put('Q.n', d - 1)}, l: ${X('L', d - 1)}, p: ${X('P', d - 1)} }` : `Q{ p: ${X('P', d - 1)}, l: ${X('L', d - 1)}, n: ${put('Q.n', d - 1)} }`),
    E: () => one(['E.A', () => `E.B(${put('E.B', d - 1)})`, () => `E.C(${X('L', d - 1)}, ${put('E.C', d - 1)})`, () => `E.D(${X('P', d - 1)})`]), PS: () => `[${few(() => X('P', d - 1))}]`, QS: () => `[${few(() => X('Q', d - 1))}]`, ES: () => `[${few(() => X('E', d - 1))}]`,
  }[t];
  if (d <= 0) return make();
  const more = {
    L: [() => (has('Q') ? `${v('Q').n}.l` : make()), () => `(${some('LL', d)}[${at()}] or ${X(t, 0)})`, () => `(${some('ML', d)}[${key()}] or ${X(t, 0)})`, () => `(slice(${X(t, d - 1)}, 0, ${rnd(3)}) or ${X(t, 0)})`, () => `concat(${X(t, d - 1)}, [${X(ONE[t], d - 1)}])`, () => `values(${some('M', d)})`, () => `array(${1 + rnd(4)}, ${put(name('z'), d - 1)})`, () => (has('LL') ? `(pop(${v('LL').n}) or ${X(t, 0)})` : make()), ...(mod ? [() => mod.list(d)] : [])],
    LL: [() => `values(${some('ML', d)})`, () => `(slice(${X(t, d - 1)}, 0, ${rnd(3)}) or ${X(t, 0)})`, () => `concat(${X(t, d - 1)}, [${X(ONE[t], d - 1)}])`, () => `array(${1 + rnd(3)}, ${X('L', d - 1)})`],
    P: [() => (has('Q') ? `${v('Q').n}.p` : make()), () => `(${some('PS', d)}[${at()}] or ${X(t, 0)})`], Q: [() => `(${some('QS', d)}[${at()}] or ${X(t, 0)})`], E: [() => `(${some('ES', d)}[${at()}] or ${X(t, 0)})`],
    PS: [() => `(slice(${X(t, d - 1)}, 0, ${rnd(3)}) or ${X(t, 0)})`, () => `array(${1 + rnd(3)}, ${X('P', d - 1)})`], QS: [() => `concat(${X(t, d - 1)}, [${X(ONE[t], d - 1)}])`], ES: [() => `concat(${X(t, d - 1)}, [${X(ONE[t], d - 1)}])`],
  }[t];
  return one([() => own() || make(), make, ...more, ...more, ...both]);
}
const block = (n) => inside(() => Array.from({ length: n }, line).join('\n'));
const safe = (s) => `try { ${s} } else { }`, room = (l, s) => `if len(${l}) < 12 { ${s} }`;
function line() {      // a statement
  const t = pick(T), w = (k) => { const a = vars(k); return a.length ? pick(a).n : null; };
  if (rnd(5) === 0) { const n = name('v'), k = rnd(4) > 0, e = t === 'int' ? put(n, 2) : X(t, 2); add(t, n, k); return `${k ? 'var' : 'let'} ${n}: ${TYPES[t]} = ${e}`; }
  const L = () => (has('L') ? v('L').n : null), or = (x, f) => (x ? f(x) : `print(${X('int', 1)})`);
  return one([
    () => or(w('int'), (x) => `${x} = ${rnd(3) ? put(x, 2) : X('int', 2)}`), () => or(w('int'), (x) => (depth > 3 || loops > 1 ? `${x} = ${put(x, 2)}` : `${x} ${pick(['+=', '-='])} ${put(name('z'))}`)), () => or(w('int'), (x) => `${x} *= ${pick([0, 1, -1])}`),
    () => or(w('L'), (x) => `${x} = ${X('L', 2)}`), () => or(w('LL'), (x) => `${x} = ${X('LL', 2)}`), () => or(w('Q'), (x) => `${x} = ${X('Q', 2)}`), () => or(w('E'), (x) => `${x} = ${X('E', 2)}`), () => or(w('P'), (x) => `${x} = ${X('P', 2)}`), () => or(w('M'), (x) => `${x} = ${X('M', 2)}`), () => or(w('ML'), (x) => `${x} = ${X('ML', 2)}`), () => or(w('PS'), (x) => `${x} = ${X('PS', 2)}`), () => or(w('ES'), (x) => `${x} = ${X('ES', 2)}`), () => or(w('QS'), (x) => `${x} = ${X('QS', 2)}`),
    () => or(L(), (x) => safe(`${x}[${at()}] = ${put(x)}`)), () => or(L(), (x) => safe(`${x}[${at()}] ${pick(['+=', '-=', '*='])} ${pick([1, 2, 3])}`)), () => or(L(), (x) => room(x, `push(${x}, ${put(x)})`)), () => or(L(), (x) => room(x, `push(${x}, ${put(name('z'))})`)), () => or(L(), (x) => `sort(${x})`), () => or(L(), (x) => safe(`pop(${x})`)),
    () => or(has('LL') && v('LL').n, (x) => safe(`${x}[${at()}] = ${X('L', 1)}`)), () => or(has('LL') && v('LL').n, (x) => safe(`${x}[${at()}][${at()}] = ${put(x)}`)), () => or(has('LL') && v('LL').n, (x) => room(x, `push(${x}, ${X('L', 1)})`)), () => or(has('LL') && v('LL').n, (x) => safe(`let gl = ${x}[${at()}]\n${room('gl', `push(gl, ${put(x)})`)}`)),
    () => or(has('M') && v('M').n, (x) => `${x}[${key()}] = ${put(x)}`), () => or(has('M') && v('M').n, (x) => safe(`${x}[${key()}] += ${rnd(3)}`)), () => or(has('M') && v('M').n, (x) => `remove(${x}, ${key()})`), () => or(has('ML') && v('ML').n, (x) => `${x}[${key()}] = ${X('L', 1)}`), () => or(has('ML') && v('ML').n, (x) => safe(`${x}[${key()}][${at()}] = ${put(x)}`)),
    () => or(w('P'), (x) => `${x}.${pick(['x', 'y'])} = ${put(`P.${pick(['x', 'y'])}`)}`), () => or(w('P'), (x) => `${x}.x ${pick(['+=', '-='])} ${rnd(3)}`), () => or(w('Q'), (x) => `${x}.l = ${X('L', 1)}`), () => or(w('Q'), (x) => `${x}.n = ${put('Q.n')}`), () => or(w('Q'), (x) => `${x}.p = ${X('P', 1)}`), () => or(w('Q'), (x) => `${x}.p.y = ${put('P.y')}`), () => or(w('Q'), (x) => safe(`${x}.l[${at()}] = ${put('Q.l')}`)),
    () => or(has('PS') && v('PS').n, (x) => safe(`${x}[${at()}] = ${X('P', 1)}`)), () => or(has('PS') && v('PS').n, (x) => safe(`${x}[${at()}].y = ${put('P.y')}`)), () => or(has('PS') && v('PS').n, (x) => room(x, `push(${x}, ${X('P', 1)})`)), () => or(has('QS') && v('QS').n, (x) => safe(`${x}[${at()}].l = ${X('L', 1)}`)), () => or(has('QS') && v('QS').n, (x) => safe(`${x}[${at()}].l[0] = ${put('Q.l')}`)), () => or(has('QS') && v('QS').n, (x) => room(x, `push(${x}, ${X('Q', 1)})`)), () => or(has('ES') && v('ES').n, (x) => room(x, `push(${x}, ${X('E', 1)})`)),
    () => or(w('P'), (x) => `${pick(['bump', 'swap'])}(&${x})`), () => or(w('Q'), (x) => `${pick(['bump', 'swap'])}(&${x}.p)`), () => or(w('Q'), (x) => `fill(&${x}, ${X('L', 1)})`), () => or(has('PS') && v('PS').n, (x) => safe(`bump(&${x}[${at()}])`)),
    () => call('int') || `print(${X('int', 2)})`, () => { const f = call('void'); return f || `print(${X('int', 2)})`; }, () => { const f = call('void'); return f || `print(${X('L', 1)})`; }, () => `print(${X(t, 1)})`, ...(mod ? [() => mod.line()] : []),
    ...(depth > 2 ? [] : [
      () => `if ${C()} {\n${block(1 + rnd(2))}\n} else {\n${block(1)}\n}`, () => `try {\n${block(2)}\nif ${C()} { fail }\n${block(1)}\n} else {\n${block(1)}\n}`, () => { const n = name('n'), k = pick(['L', 'LL', 'PS', 'QS', 'ES', 'M', 'ML']); return or(has(k) && v(k).n, (x) => `if let ${n} = ${x}[${k[0] === 'M' ? key() : at()}] {\n${inside(() => { add({ L: 'int', LL: 'L', PS: 'P', QS: 'Q', ES: 'E', M: 'int', ML: 'L' }[k], n); return block(2); })}\n} else {\n${block(1)}\n}`); },
      () => { const n = name('i'), k = pick(['L', 'LL', 'PS', 'QS', 'ES', 'M']); return or(has(k) && loops < 2 && v(k).n, (x) => { loops++; const r = `for ${n} in ${x} {\n${inside(() => { if (k !== 'M') add({ L: 'int', LL: 'L', PS: 'P', QS: 'Q', ES: 'E' }[k], n); return block(1 + rnd(2)); })}\n}`; loops--; return r; }); },
      () => { if (loops > 1) return `print(${X('int', 1)})`; loops++; const n = name('i'), r = `for ${n} in ${rnd(3)}..${pick([3, 5, 9, `min(len(${some('L', 1)}), 6)`, `${rnd(3)} + (${X('int', 1)} & 3)`])} {\n${inside(() => { add('int', n); return block(1 + rnd(2)); })}\n}`; loops--; return r; },
      () => { if (loops > 1) return `print(${X('int', 1)})`; loops++; const n = name('w'), r = `var ${n} = ${rnd(5)}\nwhile ${n} < ${5 + rnd(9)} {\n${inside(() => { add('int', n); return block(1 + rnd(2)); })}\n${n} += ${1 + rnd(3)}\n}`; loops--; return r; },
      () => { const n = name('s'); return or(has('PS') && v('PS').n, (x) => `for &${n} in ${x} { ${n}.${pick(['x', 'y'])} ${pick(['=', '=', '+='])} ${rnd(2) ? put('P.y') : `${n}.x`} }`); }, () => { const n = name('s'); return or(has('QS') && v('QS').n, (x) => `for &${n} in ${x} { ${n}.l = ${X('L', 1)}; ${n}.n = ${put('Q.n')} }`); },
      () => { const [n, l, m, p] = ['n', 'l', 'm', 'p'].map(name); return `match (${X('E', 1)}) {\nA => { ${block(1)} }\nB(${n}) => { ${inside(() => { add('int', n); return block(1); })} }\nC(${l}, ${m}) => { ${inside(() => { add('L', l); add('int', m); return block(2); })} }\nD(${p}) => { ${inside(() => { add('P', p); return block(1); })} }\n}`; },
    ]),
  ]);
}
// A module with a variable of its own, that keeps what it's given
const stock = () => {
  const [a, b, c] = [pick(ZONES), pick(ZONES), pick(ZONES)], extra = rnd(3) === 0;
  mod = {
    int: (d) => one([() => `stock.last(${put('stock.k')})`, () => `stock.keep(${X('L', d - 1)}, ${put('stock.k')})`, () => `(stock.item(${put('stock.n')}, ${X('L', d - 1)}).n)`]), list: (d) => one([() => 'stock.all()', () => `stock.item(${put('stock.n')}, ${X('L', d - 1)}).l`]), line: () => `stock.keep(${X('L', 1)}, ${put('stock.k')})`,
    text: `struct Item { n: int, l: [int] }\nstruct P { x: int, z: int }\nvar kept: [int] = [${a[0]}, ${a[1]}]\nvar most = ${b[0]}\nvar here = P{ x: ${c[1]}, z: 5 }\nfn keep(l: [int], k: int) -> int { ${extra ? '' : 'kept = l\n'}if k > most { most = k }\n${rnd(2) ? 'here.x = k' : `here = P{ x: 1, z: ${c[0]} }`}\nlen(kept) }\nfn last(k: int) -> int { (kept[0] or k) + most + here.x }\nfn all() -> [int] { kept }\nfn item(n: int, l: [int]) -> Item { Item{ n: n, l: l } }\nfn unused(n: int) -> int { kept = [123456789]\nmost = 987654321\nn }\n`,
  };
};
function program() {
  made = 0; fns = []; zoneOf.clear(); pools = Object.fromEntries(T.map((t) => [t, []])); loops = depth = 0; mod = null; if (rnd(3) === 0) stock();
  const out = [mod ? 'import stock' : '', 'struct P { x: int, y: int }', 'struct Q { n: int, l: [int], p: P }', 'enum E { A, B(n: int), C(l: [int], m: int), D(p: P) }'];
  out.push(`fn bump(p: inout P) { p.x = ${put('P.x', 0)}; p.y += ${rnd(3)} }`, 'fn swap(p: inout P) { let t = p.x; p.x = p.y; p.y = t }', 'fn fill(q: inout Q, l: [int]) { q.l = l; q.n = len(l) }');
  const F = 3 + rnd(3); fns = Array.from({ length: F }, (_, k) => ({ k, n: `f${k}`, ret: pick(['int', 'int', 'L', 'void', ...T]), params: Array.from({ length: 1 + rnd(3) }, () => ({ t: pick(['int', 'L', ...T]), n: name('a') })) }));
  me = -1; for (const t of ['int', 'L', ...T.filter(() => rnd(2))]) { const n = name('g'); const had = fns; fns = []; out.push(`var ${n}: ${TYPES[t]} = ${t === 'int' ? put(n, 0) : t === 'M' || t === 'ML' ? 'dict()' : X(t, 1)}`); fns = had; add(t, n, true); }
  for (const f of fns) {
    me = f.k; const body = inside(() => { for (const p of f.params) add(p.t, p.n); const b = Array.from({ length: 1 + rnd(4) }, line).join('\n'); return `${b}${rnd(4) || f.ret === 'void' ? '' : `\nif ${C()} { return ${X(f.ret, 1)} }`}${f.ret === 'void' ? '' : `\n${X(f.ret, 2)}`}`; });
    out.push(`fn ${f.n}(${f.params.map((p) => `${p.n}: ${TYPES[p.t]}`).join(', ')})${f.ret === 'void' ? '' : ` -> ${TYPES[f.ret]}`} {\n${body}\n}`);
  }
  me = -1; const again = name('r'), z = put(name('z'), 0), top = fns.find((f) => f.ret === 'L'); out.push(`fn ${again}(d: int, l: [int]) -> [int] { if d <= 0 { return l }\n${safe(`l[d % 2] = ${z}`)}\n${again}(d - 1, l) }`);
  for (let k = 5 + rnd(6); k > 0; k--) out.push(line());
  out.push(`print(${again}(${rnd(5)}, ${X('L', 1)}))`); for (const t of T) for (const x of pools[t]) if (t !== 'M' && t !== 'ML') out.push(`print("${x.n}", ${x.n})`);
  return out.join('\n');
}

// [what it's about, the program, the range that the last print's first argument has to get]
const E1 = 'enum E { A, B(n: int, m: int), C(l: [int], k: int) }\n', P1 = 'struct P { x: int, y: int }\n', Q1 = 'struct Q { n: int, l: [int] }\n', AB = 'let a = [1, 2]\nlet b = [3, 9]\n', SEE = 'print(a[2] or 4)', yes = 'now() > 0.0', no = 'now() < 0.0';
const CASES = [
  ['a list written out', 'print([1, 700][1] or 4)', '1..700'], ['two names', `${AB}let c = a\npush(c, 500)\n${SEE}`, '1..500'], ['the other name', `${AB}var c = b\nc = a\npush(c, 500)\n${SEE}`, '1..500'], ['lists that never meet', `${AB}push(b, 500)\n${SEE}`, '1..4'],
  ['or: the left one', `${AB}let ll = [a]\nlet c = ll[0] or b\npush(c, 500)\n${SEE}`, '1..500'], ['or: the right one', `${AB}let ll = [b]\nlet c = ll[7] or a\npush(c, 500)\n${SEE}`, '1..500'],
  ['if: the first', `${AB}let c = if ${yes} { a } else { b }\npush(c, 500)\n${SEE}`, '1..500'], ['if: the second', `${AB}let c = if ${no} { b } else { a }\npush(c, 500)\n${SEE}`, '1..500'],
  ['match: each arm', `${E1}${AB}let d = [6]\nlet e = if ${yes} { E.C(a, 5) } else { E.A }\nlet c = match e { A => { b } B(n, m) => { d } C(l, k) => { l } }\npush(c, 500)\n${SEE}`, '1..500'], ['match: another arm', `${E1}${AB}let e = if ${no} { E.B(1, 2) } else { E.A }\nlet c = match e { A => { a } B(n, m) => { b } C(l, k) => { b } }\npush(c, 500)\n${SEE}`, '1..500'],
  ['try: the body', `${AB}let c = try { if ${no} { fail }\na } else { b }\npush(c, 500)\n${SEE}`, '1..500'], ['try: what comes instead', `${AB}let c = try { if ${yes} { fail }\nb } else { a }\npush(c, 500)\n${SEE}`, '1..500'], ['a block', `${AB}let c = { print(1); a }\npush(c, 500)\n${SEE}`, '1..500'],
  ['only read: one of two', `let a = [1]\nlet b = [700]\nprint((if ${no} { a } else { b })[0] or 4)`, '1..700'], ['only read: one or the other', 'let a = [[1]]\nlet b = [700]\nprint((a[5] or b)[0] or 4)', '1..700'], ['only read: two together', 'print(concat([1], [700])[1] or 4)', '1..700'], ['only read: what fails', `print((try { if ${yes} { fail }\n[1] } else { [700] })[0] or 4)`, '1..700'], ['only read, with a name', 'let q = [[5]]\nprint((if let l = q[3] { l } else { [700] })[0] or 4)', '4..700'],
  ['a list in a list', `${AB}let ll = [a]\npush(ll[0] or b, 500)\n${SEE}`, '1..500'], ['put in a list', `${AB}let ll = [b]\ntry { ll[0] = a\npush(ll[0], 500) } else { }\n${SEE}`, '1..500'], ['pushed on a list', `${AB}let ll: [[int]] = []\npush(ll, a)\nlet c = pop(ll) or b\npush(c, 500)\n${SEE}`, '1..500'], ['in front of others', `${AB}let ll = [a, b]\nfor l in ll { push(l, 500) }\n${SEE}`, '1..500'],
  ['written through two places', `${AB}let ll = [a]\ntry { ll[0][1] = 500 } else { }\nprint(a[1] or 4)`, '1..500'], ['three deep', `${AB}let l3 = [[a]]\nfor ll in l3 { for l in ll { push(l, 500) } }\n${SEE}`, '1..500'], ['if let', `${AB}let ll = [a]\nif let l = ll[0] { push(l, 500) }\n${SEE}`, '1..500'], ['if let, a number', 'let a = [1, 700]\nif let n = a[1] { print(n) }', '1..700'],
  ['a slice has its own', `${AB}let c = slice(a, 0, 1) or b\npush(c, 500)\nprint(c[1] or 4)`, '1..500'], ['a slice of lists', `${AB}let ll = [a, b]\nlet c = slice(ll, 0, 1) or ll\ntry { push(c[0], 500) } else { }\n${SEE}`, '1..500'], ['two together, of lists', `${AB}let c = concat([b], [a])\ntry { push(c[1], 500) } else { }\n${SEE}`, '1..500'], ['the same list many times', `${AB}let ll = array(3, a)\ntry { push(ll[2], 500) } else { }\n${SEE}`, '1..500'], ['the same number many times', 'print(array(3, 700)[1] or 4)', '4..700'],
  ['a map', 'let m: map[int] = dict()\nm["a"] = 7\nm["b"] = 700\nprint(m["b"] or 4)', '4..700'], ['what is in a map', 'let m: map[int] = dict()\nm["a"] = 7\nm["b"] = 700\nprint(values(m)[1] or 4)', '4..700'], ['a map of lists', `${AB}let m: map[[int]] = dict()\nm["k"] = a\ntry { push(m["k"], 500) } else { }\n${SEE}`, '1..500'], ['all that is in a map', `${AB}let m: map[[int]] = dict()\nm["k"] = a\nfor l in values(m) { push(l, 500) }\n${SEE}`, '1..500'],
  ['put in its place', `${AB}try { a[1] = 700 } else { }\nprint(a[1] or 4)`, '1..700'], ['a bit more', 'fn f() -> int { let a = [10, 20]\ntry { a[1] += 5 } else { }\n(a[1] or 4) % 1000 }\nprint(f())', '0..999'], ['kept small', 'let a = [10, 20]\nfor i in 0..9 { try { a[1] = (a[1] + 77) % 100 } else { } }\nprint(a[1] or 4)', '0..99'], ['every one of them', 'let a = [10, 700]\nfor x in a { print(x) }', '10..700'],
  ['a field', `${P1}fn f() -> int { var p = P{ x: 1, y: 2 }\np.x = 700\np.x }\nprint(f())`, '1..700'], ['a field that everyone sees', `${P1}var p = P{ x: 1, y: 2 }\nfn f() { p.x = 700 }\nf()\nprint(p.x)`, '0..700'], ['the other field', `${P1}fn f() -> int { var p = P{ x: 1, y: 2 }\np.x = 700\np.y }\nprint(f())`, '2..2'], ['a field through a function', `${P1}fn set(p: inout P, k: int) { p.y = k }\nfn f() -> int { var p = P{ x: 1, y: 2 }\nset(&p, 700)\np.y }\nprint(f())`, '2..700'], ['from field to field', `${P1}fn f() -> int { var p = P{ x: 1, y: 700 }\nlet t = p.x\np.x = p.y\np.y = t\np.x }\nprint(f())`, '1..700'],
  ['a field in a list', `${P1}let ps = [P{ x: 1, y: 2 }]\nfor &p in ps { p.x = 700 }\nprint(ps[0].x or 4)`, '1..700'], ['the first field written', `${P1}print(P{ y: 700, x: 1 }.y)`, '700..700'], ['a list in a field', `${Q1}${AB}var q = Q{ n: 1, l: a }\npush(q.l, 500)\n${SEE}`, '1..500'], ['a list put in a field', `${Q1}${AB}var q = Q{ n: 1, l: b }\nq.l = a\npush(q.l, 500)\n${SEE}`, '1..500'], ['a list out of a field', `${Q1}${AB}fn f(q: Q) -> [int] { q.l }\npush(f(Q{ n: 1, l: a }), 500)\n${SEE}`, '1..500'],
  ['with a case of an enum', `${E1}let e = if ${yes} { E.B(1, 700) } else { E.B(2, 800) }\nmatch e { A => { } B(n, m) => { print(m) } C(l, k) => { } }`, '700..800'], ['the first with it', `${E1}let e = if ${yes} { E.B(1, 700) } else { E.B(2, 800) }\nmatch e { A => { } C(l, k) => { } B(n, m) => { print(n) } }`, '1..2'], ['a list with it', `${E1}${AB}let e = E.C(a, 700)\nmatch e { A => { } B(n, m) => { } C(l, k) => { push(l, 500) } }\n${SEE}`, '1..500'], ['next to a list', `${E1}let e = E.C([1], 700)\nmatch e { A => { } B(n, m) => { } C(l, k) => { print(k) } }`, '700..700'],
  ['handed to a function', `${AB}fn f(l: [int]) { push(l, 500) }\nf(a)\n${SEE}`, '1..500'], ['a number handed over', 'fn f(n: int, m: int) -> int { n + m }\nprint(f(3, 700) + f(5, 1))', '8..1410'], ['given back early', `${AB}fn f(l: [int], e: bool) -> [int] { if e { return l }\n[3] }\npush(f(a, true), 500)\n${SEE}`, '1..500'], ['given back at the end', `${AB}fn f(l: [int], e: bool) -> [int] { if e { return [3] }\nl }\npush(f(a, false), 500)\n${SEE}`, '1..500'], ['given back, and read', 'fn f(e: bool) -> [int] { if e { return [700] }\n[3] }\nprint(f(true)[0] or 4)', '3..700'],
  ['by calling itself', `${AB}fn f(d: int, l: [int]) -> [int] { if d <= 0 { return l }\nf(d - 1, l) }\npush(f(3, a), 500)\n${SEE}`, '1..500'], ['kept outside', `${AB}var kept: [int] = [6]\nfn keep(l: [int]) { kept = l }\nfn more() { push(kept, 500) }\nkeep(a)\nmore()\n${SEE}`, '1..500'], ['a number outside', 'var k = 5\nfn f() { k = 700 }\nf()\nprint(k)', '0..700'], ['a number outside, a bit more', 'var k = 5\nfn f() { k = (k + 3) % 800 }\nf()\nprint(k)', '0..799'], ['never called', `${AB}fn never(l: [int]) { push(l, 500) }\nfn nor() { never(a) }\n${SEE}`, '1..4'],
  ['of a module', 'import stock\nlet l = [1, 2]\nstock.keep(l)\nstock.more()\nprint(l[2] or 4)', '1..500'], ['a struct of the same name', `import stock\n${P1}fn f() -> int { let p = P{ x: 3, y: 4 }\nprint(stock.make(700).x)\np.x }\nprint(f())`, '3..3'], ['a number of a module', 'import stock\nprint(stock.make(700).x)', '700..700'], ['a list of a module', 'import stock\nprint(stock.all()[0] or 4)', '4..6'], ['of a module, by a function that nobody calls', 'import stock\nfn f(l: [int]) { stock.keep(l) }\nprint(stock.all()[0] or 4)', '4..6'],
  ['two lists of lists', `${AB}let p = [a]\nlet q = [b]\nvar r = p\nr = q\ntry { push(r[0], 500) } else { }\nprint(b[2] or 4)`, '1..500'], ['two lists of lists, the other way', `${AB}let p = [a]\nlet q = [b]\nvar r = q\nr = p\ntry { push(r[0], 500) } else { }\n${SEE}`, '1..500'], ['a field, a bit more', `${P1}fn f() -> int { var p = P{ x: 10, y: 2 }\np.x += 5\np.x % 1000 }\nprint(f())`, '0..999'],
  ['a number from a match', `${E1}let e = if ${no} { E.B(1, 2) } else { E.A }\nprint(match e { A => { 700 } B(n, m) => { n } C(l, k) => { 3 } })`, '1..700'], ['a counter', 'let a = [3, 9]\nfor i in (a[0] or 1)..(a[1] or 2) { print(i) }', '1..8'], ['how many times', 'var n = 0\nlet a = [1, 2]\nfor x in a { if x > 1 { n = 1 } }\nprint(n)', '0..1'],
];
const STOCK = 'struct P { x: int, w: int }\nvar kept: [int] = [6]\nfn keep(l: [int]) { kept = l }\nfn more() { push(kept, 500) }\nfn all() -> [int] { kept }\nfn make(k: int) -> P { P{ x: k, w: 9000 } }\nfn never() { push(kept, 99999) }\n';

let bad = 0, invalid = 0, looked = 0, ends = 0, all = 0, hits = 0, stops = 0, built = 0; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whole-'));
const wrong = (at, what, src) => { if (bad++ < 12) { const f = path.join(os.tmpdir(), `whole_bad${bad}.spr`); fs.writeFileSync(f, src); console.log(`WRONG, ${typeof at === 'number' ? 'seed ' : ''}${at}: ${what}   (${f})`); } };
// The program as JavaScript, with a look at every whole number
const text = (e) => (e.kind === 'Ident' ? e.name : e.kind === 'Index' ? `${text(e.obj)}[..]` : e.kind === 'Field' ? `${text(e.obj)}.${e.name}` : e.kind === 'Call' ? `${text(e.callee)}(..)` : e.kind === 'Bin' ? `${text(e.l)} ${e.op} ${text(e.r)}` : e.kind);
let R = null, sites = [], claim = ''; const toJS = S.toJS;
S.toJS = (ast, steps) => {
  if (!R || !ast.body) return toJS(ast, steps);
  return S.withNumbers(ast, () => S.withMiddles(ast, () => {
    const r = S.withOwn(ast, () => S.ranges(ast, true)), at = new Map(); sites = [];
    let l = null; S.laneWalk({ kind: 'Block', stmts: ast.body }, (n) => { if (n.kind === 'Call' && n.callee.builtin && n.callee.name === 'print') l = n.args[0]; }); claim = l && l.ty && l.ty.k === 'int' ? r.of(l).join('..') : '';
    S.watch = (e, js) => { let k = at.get(e); if (k === undefined) { const [lo, hi] = r.of(e); at.set(e, k = sites.length); sites.push({ e, lo, hi, min: Infinity, max: -Infinity }); } return `$site(${k}, ${js})`; };
    try { return `const $site = (k, x) => globalThis.$whole(k, x);\n${toJS(ast, steps)}`; } finally { S.watch = null; }
  }));
};
async function look(src, at, opts) {
  let out = [], stop = ''; const over = new Set(); R = true;
  globalThis.$whole = (k, x) => { const s = sites[k], n = Number(x); looked++; if (n < s.min) s.min = n; if (n > s.max) s.max = n; if (!(n >= s.lo && n <= s.hi) && !over.has(k)) { over.add(k); wrong(at, `line ${s.e.line}: ${text(s.e)} is ${x}, but its range is ${s.lo} .. ${s.hi}`, src); } return x; };
  let r = null; try { r = await S.run(src, { ...opts, wasm: false, out: (t) => out.push(t) }); } catch (e) { stop = String(e.message || e).split('\n')[0]; } finally { R = null; }
  if (r && r.errors && r.errors.length) return { errors: r.errors };
  for (const s of sites) if (s.min <= s.max) { all++; if (s.lo > -Infinity && s.hi < Infinity) { ends++; if (s.min === s.lo || s.max === s.hi) hits++; } }
  return { errors: [], out: out.join('\n'), stop };
}
(async () => {
  for (const f of FILES) { const r = await look(fs.readFileSync(f, 'utf8'), f, { official: true }); if (r.errors.length) console.log(`${f} isn't a program: ${r.errors[0].message}`); }
  for (let i = FILES.length ? 0 : -CASES.length; i < N; i++) {
    const mine = i < 0 ? CASES[i + CASES.length] : null; if (mine) mod = mine[1].includes('import stock') ? { text: STOCK } : null;
    const at = mine ? `case '${mine[0]}'` : seed, src = mine ? mine[1] : program(), opts = mod ? { modules: { stock: mod.text } } : {}, whole = mod ? `${src}\n# stock: ${mod.text.replace(/\n/g, '\n# ')}` : src; if (process.env.SHOW) console.log(whole);
    const got = await look(src, at, opts); if (got.errors.length) { const e = got.errors[0]; if (invalid++ < 3) console.log(`not a program (${mine ? at : `seed ${at}`}): line ${e.line}: ${e.message}\n   ${src.split('\n')[e.line - 1]}`); continue; }
    if (mine && claim !== mine[2]) wrong(at, `its range is ${claim}, not ${mine[2]}`, whole);
    if (got.stop) stops++; if (!EACH || (!mine && i % EACH)) continue;
    const c = S.compile(src, opts), n = S.nativeReport(c.ast), exe = path.join(dir, 'p'); if (!n.ok) { wrong(at, `not native: ${n.reason}`, whole); continue; }
    const V = !!process.env.VALGRIND; buildNative(S, n, exe, V ? { portable: true, check: true } : {}); const x = V ? cp.spawnSync('valgrind', ['-q', '--leak-check=full', exe], { encoding: 'utf8', maxBuffer: 2 ** 27 }) : cp.spawnSync(exe, { encoding: 'utf8', timeout: 20000, maxBuffer: 2 ** 27 }); built++;
    if (/^==\d+==/m.test(x.stderr)) wrong(at, `memory: ${x.stderr.split('\n').slice(0, 3).join(' ')}`, whole);
    if (x.stdout.trim() !== got.out.trim()) { const a = got.out.trim().split('\n'), b = x.stdout.trim().split('\n'), k = a.findIndex((l, j) => l !== b[j]); wrong(at, `line ${k + 1} of what it prints is ${a[k]} on JavaScript, ${b[k]} natively`, whole); }
    else if (!!got.stop !== (x.status !== 0)) wrong(at, `${got.stop || 'no stop'} on JavaScript, ${x.stderr.slice(0, 100) || 'no stop'} natively`, whole);
  }
  fs.rmSync(dir, { recursive: true });
  console.log(`${N || FILES.length} programs, ${built} of them natively: ${looked} numbers looked at in ${all} places, ${ends} of those with a range of two ends (${hits} times one end was reached), ${stops} stopped, ${invalid} not programs, ${bad} wrong`);
  process.exitCode = bad || invalid || (N > 20 && (ends < all / 3 || stops > N / 3)) ? 1 : 0;
})();
