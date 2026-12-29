// Random programs about variables that stand for what's somewhere else too: texts, lists, structs and trees, read out of lists, fields,
// maps and each other, and used while the program puts others in their place, lets go of them or hands them on. Native code leaves out
// the reference such a variable would have where src/lent.js says it needs none. If it does, whatever is still used after it's gone turns
// into garbage at once (see gone.js), and the program doesn't print what it prints as JavaScript.
//   node tests/lent_fuzz.js [programs] [seed]        VALGRIND=1 also looks for memory that's never given back; QUICK=1 leaves out the ordinary build;
//   SPROUT=folder tests the compiler in another folder
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process'), home = process.env.SPROUT || path.join(__dirname, '..');
const S = require(path.join(home, 'src/load.js')), { buildNative } = require(path.join(home, 'src/native.js')), { gone } = require('./gone.js');
const N = +(process.argv[2] || 20), mem = process.env.VALGRIND === '1'; let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)], often = (k) => rnd(100) < k;

// ---- types ----
const HEAD = `struct P { name: str, tags: [str], n: int }
struct Q { p: P, s: str, kids: [P] }
enum T { Leaf, Word(s: str), Two(l: T, r: T), Many(ts: [str], p: P, t: T) }
fn mks(k: int) -> str { if k % 4 == 0 { str(k) } else { "text " + k + ", long enough for a block" } }
fn mkl(k: int) -> [str] { [mks(k), mks(k + 1), mks(k + 2)] }
fn mkll(k: int) -> [[str]] { [mkl(k), mkl(k + 5)] }
fn mkp(k: int) -> P { P { name: mks(k), tags: mkl(k + 3), n: k } }
fn mkq(k: int) -> Q { Q { p: mkp(k), s: mks(k + 7), kids: [mkp(k + 8), mkp(k + 9)] } }
fn mkt(k: int) -> T { if k % 5 == 0 { return T.Leaf }; if k % 5 == 1 { return T.Word(mks(k)) }; if k % 5 == 2 { return T.Many(mkl(k), mkp(k + 1), mkt(k / 2)) }; T.Two(mkt(k / 2), mkt(k / 3)) }
fn size(t: T) -> int { match t { Leaf => 1, Word(s) => 1, Two(l, r) => size(l) + size(r), Many(ts, p, u) => 1 + size(u) } }
fn two(l: T, r: T) -> T { if size(l) + size(r) > 60 { T.Leaf } else { T.Two(l, r) } }
fn cat(a: str, b: str) -> str { if len(a) + len(b) > 300 { "too long" } else { a + b } }
fn mklp(k: int) -> [P] { [mkp(k), mkp(k + 1)] }
fn mklt(k: int) -> [T] { [mkt(k), mkt(k + 1), mkt(k + 2)] }
fn mkms(k: int) -> map[str] { var m: map[str] = dict(); m["a"] = mks(k); m["b" + k] = mks(k + 1); m["a text that is longer"] = mks(k + 2); m }
fn mkmp(k: int) -> map[P] { var m: map[P] = dict(); m["a"] = mkp(k); m["b" + k] = mkp(k + 1); m }
fn mkmt(k: int) -> map[T] { var m: map[T] = dict(); m["a"] = mkt(k); m["b" + k] = mkt(k + 1); m }`;
const MAKE = { str: 'mks', '[str]': 'mkl', '[[str]]': 'mkll', P: 'mkp', Q: 'mkq', T: 'mkt', '[P]': 'mklp', '[T]': 'mklt', 'map[str]': 'mkms', 'map[P]': 'mkmp', 'map[T]': 'mkmt' };
const FIELDS = { P: [['name', 'str'], ['tags', '[str]'], ['n', 'int']], Q: [['p', 'P'], ['s', 'str'], ['kids', '[P]']] };
const KINDS = [['Leaf'], ['Word', 'str'], ['Two', 'T', 'T'], ['Many', '[str]', 'P', 'T']];
const listOf = (t) => (t[0] === '[' ? t.slice(1, -1) : null), mapOf = (t) => (t.startsWith('map[') ? t.slice(4, -1) : null);
const TYPES = Object.keys(MAKE), SOME = ['str', 'str', 'str', '[str]', 'P', 'P', 'Q', 'T', 'T', 'T', '[P]', '[T]', '[[str]]', 'map[str]', 'map[P]', 'map[T]'];

// ---- what code can use ----
// vars: { name, type, set: it can be given another value, part: so can its fields, ref: handed over by reference }
// can: a failure is caught. deep, loops: how deep it is. ret: what the function returns
let fns, count, arenas; const name = (p) => p + count++, inner = (c, more = {}) => ({ ...c, vars: [...c.vars], deep: c.deep + 1, ...more });
// every place where a value of type t is, or (change) can be put: { at, fails }
function places(c, t, change) {
  const out = [];
  const go = (v, at, type, fails, depth) => {
    if (type === t && (!change || at !== v.name || v.set || v.ref)) out.push({ at, fails, v });
    if (depth > 2) return;
    if (FIELDS[type]) { if (!change || at !== v.name || v.part || v.set || v.ref) for (const [f, ft] of FIELDS[type]) go(v, `${at}.${f}`, ft, fails, depth + 1); }
    else if (listOf(type)) go(v, `${at}[${index(c)}]`, listOf(type), true, depth + 1);
    else if (mapOf(type)) go(v, `${at}[${key(c)}]`, mapOf(type), true, depth + 1);
  };
  for (const v of c.vars) go(v, v.name, v.type, false, 0);
  return out;
}
const isPlace = (c, x) => c.vars.some((v) => x === v.name || x.startsWith(v.name + '.') || x.startsWith(v.name + '['));
const whole = (c, d = 1) => (d > 0 && often(25) ? (() => { const v = c.vars.filter((x) => listOf(x.type) || mapOf(x.type) || x.type === 'str'); return v.length ? `len(${pick(v).name})` : '2'; })() : often(15) && c.busy ? `stir(${rnd(40)})` : often(20) ? 'k' : String(rnd(20)));
function index(c) { return often(75) ? String(rnd(3)) : often(50) ? 'k % 3' : c.busy ? `stir(${rnd(40)})` : '1'; }      // (stir changes a global, and gives 0, 1 or 2)
const key = (c) => (often(70) ? '"a"' : often(40) ? `mks(${rnd(6)})` : pick(['"b" + k', '"a text that is longer"', '"no"']));
// a value that's certainly there
function sure(c, t, d) {
  if (t === 'int') return whole(c); if (t === 'str' && often(40)) return pick(['""', '"short"', '"a text that is there as long as the program runs"']); if (t === 'T' && often(40)) return 'T.Leaf';
  const l = places(c, t).filter((p) => !p.fails); if (l.length && often(50)) return pick(l).at;
  if (d > 0 && FIELDS[t] && often(40)) return `${t} { ${FIELDS[t].map(([f, ft]) => `${f}: ${ex(ft, c, d - 1)}`).join(', ')} }`;
  if (d > 0 && t === 'T' && often(60)) { const [k, ...fs] = pick(KINDS); if (k === 'Two') return often(50) ? `two(${ex('T', c, d - 1)}, ${ex('T', c, d - 1)})` : pick([`T.Two(${ex('T', c, d - 1)}, mkt(${rnd(9)}))`, `T.Two(mkt(k), ${ex('T', c, d - 1)})`]); return `T.${k}${fs.length ? `(${fs.map((f) => ex(f, c, d - 1)).join(', ')})` : ''}`; }
  if (d > 0 && listOf(t) && often(40)) return `[${Array.from({ length: 1 + rnd(2) }, () => ex(listOf(t), c, d - 1)).join(', ')}]`;
  return `${MAKE[t]}(${whole(c, 0)})`;
}
const either = (c, p, t, d) => (!p.fails ? p.at : c.can && often(60) ? p.at : `(${p.at} or ${sure(c, t, d)})`);
function call(c, f, d) {
  const args = []; for (const p of f.params) {
    if (p.inout) { const l = places(c, p.type, true).filter((x) => !x.fails || c.can); if (!l.length) return null; args.push('&' + pick(l).at); continue; }
    if (p.name === 'd') { args.push(f === c.self ? 'd - 1' : String(1 + rnd(3))); continue; }
    args.push(p.type === 'int' ? whole(c) : ex(p.type, c, d - 1));
  }
  return `${f.name}(${args.join(', ')})`;
}
const usable = (c) => [...(c.self && c.busy ? [c.self, c.self] : []), ...fns].filter((f) => c.can || !f.fails);
function ex(t, c, d = 2) {
  const have = places(c, t), some = [() => sure(c, t, d)];
  if (have.length) for (let i = 0; i < 6; i++) some.push(() => either(c, pick(have), t, d));
  if (d > 0) {
    const f = usable(c).filter((x) => x.ret === t); if (f.length && c.busy) some.push(() => call(c, pick(f), d) || sure(c, t, d), () => call(c, pick(f), d) || sure(c, t, d));
    some.push(() => `(if ${cond(c)} { ${ex(t, c, d - 1)} } else { ${ex(t, c, d - 1)} })`, () => (often(50) ? `(if ${cond(c)} { ${ex(t, c, d - 1)} } else { ${ex(t, c, d - 1)} })` : `(try { ${ex(t, { ...c, can: true }, d - 1)} } else { ${ex(t, c, d - 1)} })`));
    const l = places(c, `[${t}]`).filter((p) => !p.fails || c.can); if (l.length && t !== 'int' && c.busy) some.push(() => (c.can && often(60) ? `pop(${pick(l).at})` : `(pop(${pick(l).at}) or ${sure(c, t, d)})`));
    if (t === 'int') some.push(() => `(${ex('int', c, d - 1)} + ${ex('int', c, 0)}) % 50`);
    if (listOf(t) && often(50)) { const m = places(c, t).filter((p) => !p.fails); if (m.length) some.push(() => `(slice(${pick(m).at}, ${rnd(2)}, ${1 + rnd(2)}) or ${sure(c, t, d)})`, () => `concat(${pick(m).at}, ${MAKE[t]}(${rnd(9)}))`); }
    if (t === 'str') some.push(() => (often(50) ? `cat(${ex('str', c, d - 1)}, ${ex('str', c, d - 1)})` : `(${ex('str', c, d - 1)} + ${pick(['k', 'mks(k)', '"!"', '"é"'])})`));
    if (t === '[str]') { const m = places(c, 'map[str]').filter((p) => !p.fails); if (m.length) some.push(() => `${pick(['keys', 'values'])}(${pick(m).at})`); }
  }
  return pick(some)();
}
function cond(c) {
  const t = pick(SOME); return pick([() => `k % ${2 + rnd(3)} == ${rnd(2)}`, () => `len(${ex(pick(['str', '[str]', '[T]', 'map[str]']), c, 0)}) > ${rnd(4)}`, () => `${ex(t, c, 0)} == ${ex(t, c, 0)}`, () => `(${cond(c)} ${pick(['&&', '||'])} ${ex('int', c, 1)} > ${rnd(9)})`])();
}

// ---- statements ----
const block = (c, n) => { const l = []; for (let i = 0; i < n; i++) l.push(st(c)); return `{ ${l.join('; ')} }`; };
const few = () => 1 + rnd(3);
// Prints some of what's there: whoever stands for something that's gone gives itself away
const show = (c) => { const v = c.vars.filter((x) => !x.global), l = v.slice(-3); if (v.length > 3 && often(60)) l.push(pick(v)); return `print("${rnd(1000)}", ${(l.length ? l.map((x) => x.name) : ['k']).join(', ')})`; };
function change(c) {
  const t = pick(SOME), l = places(c, t, true), g = pick(['str', 'T', 'P']), xs = places(c, `[${g}]`).filter((p) => !p.fails || c.can), ms = places(c, `map[${g}]`).filter((p) => !p.fails || c.can);
  const some = [() => { const m = usable(c).filter((f) => f.changes); const f = m.length && pick(m), code = f && call(c, f, 1); return code ? (f.ret ? `let ${name('z')} = ${code}` : code) : null; }, () => `let ${name('z')} = stir(${rnd(40)})`];
  if (l.length) for (let i = 0; i < 4; i++) some.push(() => { const p = pick(l), code = `${p.at} = ${ex(t, c)}`; return !p.fails || c.can ? code : `try { ${code} } else { }`; });
  if (t === 'str' && l.length) some.push(() => { const p = pick(l), code = `if len(${p.at}) < 300 { ${p.at} += ${ex('str', c, 1)} }`; return !p.fails || c.can ? code : `try { ${code} } else { }`; });
  if (xs.length) some.push(() => { const p = pick(xs); return `if len(${p.at}) < 6 { push(${p.at}, ${ex(g, c, 1)}) }`; }, () => `let ${name('z')} = (pop(${pick(xs).at}) or ${sure(c, g, 1)})`);
  if (ms.length) some.push(() => `remove(${pick(ms).at}, ${key(c)})`, () => `${pick(ms).at}[${key(c)}] = ${ex(g, c, 1)}`);
  for (let i = 0; i < 5; i++) { const x = pick(some)(); if (x) return x; } return show(c);
}
function st(c) {
  const deep = c.deep < 4, all = [() => show(c), () => show(c), () => show(c), () => change(c), () => change(c), () => change(c), () => change(c)];
  const make = () => { const t = pick(SOME), l = places(c, t), set = often(25), v = name(set ? 'v' : 'a'), code = `${set ? 'var' : 'let'} ${v} = ${l.length && often(75) ? either(c, pick(l), t, 1) : ex(t, c)}`; c.vars.push({ name: v, type: t, set, part: set }); return code; };
  all.push(make, make, make, make);
  if (deep) {
    const t = pick(SOME), l = places(c, t);
    all.push(() => { const f = l.filter((p) => p.fails && !(/\]\.[a-z.]+$/.test(p.at))); if (!f.length) return null; const v = name('b'), i = inner(c), p = pick(f).at; i.vars.push({ name: v, type: t }); return `if let ${v} = ${p} ${block(i, few())} else ${block(inner(c), 1)}`; });
    const trees = places(c, 'T'); if (trees.length) for (let k = 0; k < 2; k++) all.push(() => {
      const subj = either(c, pick(trees), 'T', 1), value = often(25), rt = pick(SOME);
      const arms = KINDS.map(([k, ...fs]) => { const i = inner(c), ns = fs.map(() => (often(8) ? '_' : name('m'))); fs.forEach((f, j) => { if (ns[j] !== '_') i.vars.push({ name: ns[j], type: f }); }); const code = value ? `{ ${st(i)}; ${ex(rt, i, 1)} }` : block(i, often(40) ? 1 : few()); return `${k}${ns.length ? `(${ns.join(', ')})` : ''} => ${code}`; });
      const v = name('w'); if (value) c.vars.push({ name: v, type: rt }); return `${value ? `let ${v} = ` : ''}match ${subj} { ${arms.join(', ')} }`;
    });
    if (c.loops < 2) {
      const lt = pick(['[str]', '[P]', '[T]', '[[str]]', '[str]']), xs = places(c, lt), of = listOf(lt), mt = pick(['map[str]', 'map[P]', 'map[T]']), ms = places(c, mt).filter((p) => !p.fails || c.can);
      if (xs.length) all.push(() => { const v = name('x'), i = inner(c, { loops: c.loops + 1, loop: true }), over = often(15) ? ex(lt, c, 1) : either(c, pick(xs), lt, 0); i.vars.push({ name: v, type: of }); return `for ${v} in ${over} ${block(i, few())}`; });
      const ps = places(c, '[P]').filter((p) => !p.fails || c.can); if (ps.length) all.push(() => { const v = name('r'), i = inner(c, { loops: c.loops + 1, loop: true }); i.vars.push({ name: v, type: 'P', part: true, ref: true }); return `for &${v} in ${pick(ps).at} ${block(i, few())}`; });
      if (ms.length) all.push(() => { const v = name('y'), i = inner(c, { loops: c.loops + 1, loop: true }); i.vars.push({ name: v, type: 'str' }); const m = pick(ms).at; return `for ${v} in ${m} ${block(i, few())}`; });
      all.push(() => { const v = name('i'), i = inner(c, { loops: c.loops + 1, loop: true }); return `for ${v} in 0..${1 + rnd(3)} ${block(i, 1 + few())}`; });
      // one step after the other through a tree
      const roots = places(c, 'T').filter((p) => !p.fails); if (roots.length) all.push(() => {
        const v = name('v'), n = name('n'), i = inner(c, { loops: c.loops + 1, loop: true }), [a, b, s, ts, p, t] = ['m', 'm', 'm', 'm', 'm', 'm'].map(name), arm = (more, last) => { const j = inner(i); j.vars.push(...more); return `{ ${often(50) ? st(j) + '; ' : ''}${last}${often(30) ? '; ' + show(j) : ''} }`; };
        i.vars.push({ name: v, type: 'T', set: true });
        return `var ${v} = ${pick(roots).at}; var ${n} = 0; while ${n} < 6 { ${n} += 1; match ${v} { Leaf => { break }, Word(${s}) => ${arm([{ name: s, type: 'str' }], 'break')}, Two(${a}, ${b}) => ${arm([{ name: a, type: 'T' }, { name: b, type: 'T' }], `${v} = ${pick([a, b])}`)}, Many(${ts}, ${p}, ${t}) => ${arm([{ name: ts, type: '[str]' }, { name: p, type: 'P' }, { name: t, type: 'T' }], `${v} = ${t}`)} } }`;
      });
    }
    all.push(() => `if ${cond(c)} ${block(inner(c), few())} else ${block(inner(c), few())}`);
    all.push(() => `try ${block(inner(c, { can: true }), 1 + few())} else ${block(inner(c), few())}`);
    if (arenas && often(50)) all.push(() => `arena ${block(inner(c), 1 + few())}`);
  }
  if (c.can) all.push(() => `if ${cond(c)} { ${often(50) ? show(c) + '; ' : ''}fail }`);
  if (c.loop) all.push(() => `if ${cond(c)} { ${often(50) ? show(c) + '; ' : ''}${pick(['break', 'continue'])} }`);
  if (c.ret !== undefined && often(30)) all.push(() => `if ${cond(c)} { return${c.ret ? ' ' + ex(c.ret, c, 1) : ''} }`);
  const f = usable(c); if (f.length) all.push(() => { const g = pick(f), code = call(c, g, 1); return code && (g.ret ? `print(${code})` : code); });
  for (let i = 0; i < 9; i++) { const x = pick(all)(); if (x) return x; }
  return show(c);
}

// ---- programs ----
// a promise about what a parameter still is when the function is over
const ends = (f) => { const l = f.params.filter((p) => !p.inout && ['str', '[str]', 'P', 'Q'].includes(p.type)); if (!l.length || !often(25)) return ''; const p = pick(l), x = { str: 'len(#)', '[str]': 'len(#)', P: 'len(#.name)', Q: 'len(#.p.name) + len(#.s)' }[p.type].replace(/#/g, p.name); return ` ensures ${x} >= 0`; };
// a module with types that are called like the program's own, and print alike, but have other things in them
const modules = { shapes: 'enum Kind { Flat, Deep(s: str, n: int, more: Kind) }\nstruct Point { name: str, kind: Kind }\nfn make(n: int) -> Point { Point { name: "shape " + n + ", long enough for a block", kind: kinds(n) } }\nfn kinds(n: int) -> Kind { if n == 0 { Kind.Flat } else { Kind.Deep("a kind of shape, number " + n, n, kinds(n - 1)) } }' };
const errorsOf = (src) => S.compile(src, { wasm: false, modules }).errors;
const GLOBALS = [['gs', 'str'], ['gl', '[str]'], ['gll', '[[str]]'], ['gp', 'P'], ['gq', 'Q'], ['gt', 'T'], ['gps', '[P]'], ['gts', '[T]'], ['gms', 'map[str]'], ['gmp', 'map[P]'], ['gmt', 'map[T]']];
function program(why) {
  fns = []; count = 0; arenas = often(30); const globals = GLOBALS.filter(() => often(55)); if (!globals.length) globals.push(GLOBALS[5]);
  const lines = [HEAD, ...globals.map(([n, t], i) => `var ${n} = ${MAKE[t]}(${i})`), `fn reset(k: int) { ${globals.map(([n, t], i) => `${n} = ${MAKE[t]}(k + ${i})`).join('; ')} }`];
  const vars = globals.map(([n, t]) => ({ name: n, type: t, set: true, part: true, global: true }));
  // changes one thing or another, and gives 0, 1 or 2
  const c0 = { vars, can: false, deep: 3, loops: 2 }; let stir = null;
  for (let i = 0; !stir && i < 20; i++) { const l = `fn stir(k: int) -> int { ${Array.from({ length: 3 }, (_, j) => `if k % 3 == ${j} { ${globalChange(c0)} }`).join('; ')}; k % 3 }`; const e = errorsOf(lines.join('\n') + '\n' + l); if (e.length) why[e[0].message] = (why[e[0].message] || 0) + 1; else stir = l; }
  if (!stir) return null; lines.push(stir);
  const head = lines.join('\n');
  for (let tries = 0; fns.length < 8 && tries < 80; tries++) {
    const f = { name: `f${fns.length}`, params: [{ name: 'k', type: 'int' }], ret: often(70) ? pick(SOME) : null, fails: often(30), changes: true }, self = often(25); if (self) f.params.push({ name: 'd', type: 'int' });
    for (let i = 0; i < rnd(4); i++) { const t = pick(SOME); f.params.push({ name: `p${i}`, type: t, inout: !!FIELDS[t] && often(40) }); }
    const c = { vars: [...vars.filter(() => often(60)), ...f.params.filter((p) => p.type !== 'int').map((p) => ({ name: p.name, type: p.type, part: p.inout, ref: p.inout }))], can: f.fails, deep: 0, loops: 0, busy: true, ret: f.ret, self: self ? f : null };
    const body = []; if (self) body.push(`if d < 1 { ${f.ret ? `return ${ex(f.ret, { ...c, self: null }, 1)}` : 'return'} }`);
    for (let i = 0; i < 3 + rnd(5); i++) body.push(st(c));
    if (f.ret) body.push(often(60) ? ex(f.ret, c) : `return ${ex(f.ret, c)}`);
    const code = `fn ${f.name}(${f.params.map((p) => `${p.name}: ${p.inout ? 'inout ' : ''}${p.type}`).join(', ')})${f.ret ? ` -> ${f.ret}` : ''}${f.fails ? ' <fails>' : ''}${ends(f)} {\n  ${body.join('\n  ')}\n}`;
    const errs = errorsOf(`${head}\n${fns.map((g) => g.stub).join('\n')}\n${code}`); if (errs.length) { why[errs[0].message] = (why[errs[0].message] || 0) + 1; continue; }
    f.code = code; f.stub = `${code.slice(0, code.indexOf('{\n'))}{ ${f.ret ? `${MAKE[f.ret]}(k)` : ''} }`; fns.push(f);
  }
  const last = `fn show() { print(${globals.map(([n]) => n).join(', ')}) }`, stubs = [...lines, ...fns.map((f) => f.stub), last]; lines.push(...fns.map((f) => f.code), last);
  // Inside a `try` nearly everything stays until it's over, so only what can fail is called in one
  const c = { vars, can: false, deep: 3, loops: 2, busy: true }, body = [];
  for (let i = 0; i < 24; i++) {
    const f = fns[i % fns.length]; if (!f) break; const can = f.fails || often(15), code = call({ ...c, can }, f, 1); if (!code) continue; const does = f.ret ? `print(${code})` : code;
    body.push(`reset(${rnd(30)}); if true { let k = ${rnd(9)}; ${can ? `try { ${does} } else { print("failed") }` : does} }; show()`);
  }
  const good = (l) => !errorsOf([...stubs, ...l].join('\n')).length;
  return [...lines, ...(good(body) ? body : body.filter((l) => good([l])))].join('\n');
}
function globalChange(c) { const v = pick(c.vars), of = listOf(v.type) || mapOf(v.type); return !of || often(50) ? `${v.name} = ${MAKE[v.type]}(k)` : listOf(v.type) ? pick([`let z = pop(${v.name}) or ${MAKE[of]}(k)`, `try { ${v.name}[k % 2] = ${MAKE[of]}(k) } else { }`, `if len(${v.name}) < 9 { push(${v.name}, ${MAKE[of]}(k)) }`]) : pick([`remove(${v.name}, "a")`, `${v.name}["a"] = ${MAKE[of]}(k)`]); }

// ---- one small program for each rule in lent.js, and for what llvm.js does with such a variable ----
// In names, _ becomes the number of the case. What's kept in a variable at the top or made there stays until the end, so everything happens in functions.
const NEW = 'var g_ = mkl(1)\nfn new_(k: int) -> int { g_ = mkl(k); k }\n', NEWP = 'var g_ = mkp(1)\nfn new_(k: int) -> int { g_ = mkp(k); k }\n';
// (Where a program has an `arena`, the runtime makes all of its boxes. So the cases run a second time, together with those that have one.)
const CASES = [
  // what may take away what a variable stands for
  ['a global gets another text', `var g_ = mks(1)\nfn f_() -> int { let a = g_; g_ = mks(2); let b = mks(3); print(a, b); len(a) }\nprint(f_())`],
  ['a global gets another list, and what was in the old one goes too', `var g_ = mkl(1)\nfn f_() -> int { let a = g_[1] or ""; g_ = mkl(5); print(a); len(a) }\nprint(f_())`],
  ['the same for structs, and what is in their fields', `var g_ = mkq(1)\nfn new_(k: int) -> int { g_ = mkq(k); k }\nfn f_() -> int { let a = g_.p.tags; let b = g_.p.name; let n = new_(5); print(a, b); len(a) }\nprint(f_())`],
  ['the same for trees', `var g_ = mkt(4)\nfn new_(k: int) -> int { g_ = mkt(k); k }\nfn f_() -> int { match g_ { Two(l, r) => { g_ = mkt(7); print(l, r); 1 }, Leaf => 2, Word(s) => 3, Many(ts, p, t) => { let n = new_(5); print(ts, p); n } } }\nprint(f_())\nprint(f_())`],
  ['the same for maps', `var g_ = mkmp(1)\nfn new_(k: int) -> int { g_ = mkmp(k); k }\nfn f_() -> int { let a = g_["a"].name or ""; let n = new_(5); print(a); len(a) }\nprint(f_())`],
  ['an element gets another value', `var g_ = mkl(1)\nfn f_() -> int { let a = g_[1] or ""; try { g_[1] = mks(9) } else { }; print(a); len(a) }\nprint(f_())`],
  ['an element of a list that came in twice', `fn f_(xs: [str], ys: [str]) -> int { let a = xs[1] or ""; try { ys[1] = mks(9) } else { }; print(a); len(a) }\nvar g_ = mkl(1)\nprint(f_(g_, g_))`],
  ['a value in a map', `var g_ = mkms(1)\nfn f_() -> int { let a = g_["a"] or ""; g_["a"] = mks(9); print(a); len(a) }\nprint(f_())`],
  ['a field gets another value', `var g_ = mkp(1)\nfn f_() -> int { let a = g_.name; g_.name = mks(9); print(a); len(a) }\nprint(f_())`],
  ['a field of what was handed over', `fn f_(p: inout P) -> int { let a = p.name; let b = p.tags; p.name = mks(9); p.tags = mkl(5); print(a, b); len(a) }\nvar g_ = mkp(1)\nprint(f_(&g_), g_)`],
  ['all of what was handed over', `fn f_(p: inout P) -> int { let a = p.name; let b = p.tags; p = mkp(5); print(a, b); len(a) }\nvar g_ = mkp(1)\nprint(f_(&g_), g_)`],
  ['through the x of a loop over references', `fn f_(ps: [P]) -> int { for &x in ps { let a = x.name; x = mkp(5); print(a) }; for &x in ps { let a = x.name; x.name = "new"; print(a) }; len(ps) }\nvar g_ = mklp(1)\nprint(f_(g_), g_)`],
  ['taken off a list', `var g_ = mkl(1)\nfn take_(xs: [str]) { let z = pop(xs) or "" }\nfn f_() -> int { let a = g_[2] or ""; take_(g_); print(a); len(a) }\nfn h_() -> int { let a = g_[1] or ""; if len(pop(g_) or "") > 99 { return 0 }; let b = mks(3); print(a, b); len(a) }\nprint(f_(), h_())`],
  ['taken out of a map', `var g_ = mkms(1)\nfn f_() -> int { let a = g_["a"] or ""; remove(g_, "a"); print(a); len(a) }\nprint(f_())\nvar h_ = mkmp(1)\nfn i_() -> int { if let p = h_["a"] { remove(h_, "a"); let b = mkp(3); print(p, b); p.n } else { 0 } }\nprint(i_())`],
  ['the key of what is taken out of a map', `fn new_(k: int) -> map[int] { var m: map[int] = dict(); for i in 0..k { m["the number " + i + " of all these keys"] = i }; m }\nvar g_ = new_(3)\nfn f_() -> int { for k in g_ { remove(g_, k); for i in 0..60 { g_["n" + i] = i; remove(g_, "n" + i) }; print(k); return len(k) }; 0 }\nprint(f_())`],
  ['by a function that a function calls', `${NEW}fn newer_(k: int) -> int { new_(k) + 1 }\nfn f_() -> int { let a = g_[1] or ""; let n = newer_(5); print(a, n); len(a) }\nprint(f_())`],
  ['a parameter, by the function itself', `var g_ = mks(1)\nfn f_(s: str) -> int { g_ = mks(2); let b = mks(3); print(s, b); len(s) }\nprint(f_(g_))`],
  ['a parameter, by a function it calls', `${NEW}fn f_(xs: [str]) -> int { let n = new_(5); print(xs, n); len(xs) }\nprint(f_(g_))`],
  ['a tree that came in', `var g_ = mkt(4)\nfn new_(k: int) -> int { g_ = mkt(k); k }\nfn f_(t: T) -> int { let n = new_(8); print(t, n); n }\nprint(f_(g_))`],
  // what a variable is read out of
  ['the list was made here, and its variable gets another', `fn f_() -> int { var xs = mkl(1); let a = xs[1] or ""; xs = mkl(5); print(a, xs); len(a) }\nprint(f_())`],
  ['a list nobody else can see, and an element gets another value or is taken off', `fn f_() -> int { let xs = [mks(1), mks(2), mks(3)]; let a = xs[1] or ""; let c = xs[2] or ""; try { xs[1] = mks(9) } else { }; let d = pop(xs) or ""; print(a, len(d)); let e = xs[0] or ""; if len(pop(xs) or "") > 99 { return 0 }; if len(pop(xs) or "") > 99 { return 0 }; let b = mks(5); print(e, b); len(a) }\nprint(f_())`],
  ['the list was made here, and an element gets another value', `fn f_() -> int { let xs = mkl(1); let a = xs[1] or ""; try { xs[1] = mks(9) } else { }; print(a, xs); len(a) }\nprint(f_())`],
  ['the list was made here, and the element is taken off', `fn f_() -> int { let xs = mkl(1); let a = xs[2] or ""; if len(pop(xs) or "") > 99 { return 0 }; let b = mks(3); print(a, b, xs); len(a) }\nprint(f_())`],
  ['read out of what was read out of it', `fn f_() -> int { var q = mkq(1); let p = q.p; let a = p.name; q = mkq(5); print(a, q.s); len(a) }\nprint(f_())`],
  ['what comes after or', `fn f_(n: int) -> int { let ys = mkl(1); var xs = mkl(4); let a = ys[n] or (xs[1] or ""); xs = mkl(9); print(a, xs); len(a) }\nprint(f_(7), f_(1))`],
  // a struct is what it was
  ['a field is changed afterwards', `var g_ = mkp(1)\nfn f_() -> int { let p = g_; g_.n = 99; g_.name = "other"; print(p, g_); p.n }\nprint(f_())`],
  ['the whole struct is written over', `var g_ = mkp(1)\nfn new_(p: inout P) { p = mkp(7) }\nfn f_() -> int { let p = g_; new_(&g_); print(p, g_); p.n }\nprint(f_())`],
  ['a struct in it is changed', `var g_ = mkq(1)\nfn f_() -> int { let q = g_; g_.p.n = 99; print(q, g_); q.p.n }\nprint(f_())`],
  ['one that came in by value', `var g_ = mkp(1)\nfn f_(p: P) -> int { g_.n = 99; print(p, g_); p.n }\nprint(f_(g_))`],
  ['the x of a loop', `fn f_(ps: [P]) -> int { var n = 0; for x in ps { for &y in ps { y.n += 50 }; print(x); n += x.n }; n }\nvar g_ = mklp(1)\nprint(f_(g_), g_)`],
  ['a copy of what was handed over', `fn f_(p: inout P) -> int { let was = p; p.n = 50; print(was, p); was.n }\nvar g_ = mkp(1)\nprint(f_(&g_), g_)`],
  ['handed back, and changed there', `var g_ = mkp(1)\nfn f_() -> P { let p = g_; p }\nfn h_() -> P { let p = g_; if p.n > 0 { return p }; mkp(3) }\nfn i_() -> int { var a = f_(); a.n = 50; var b = h_(); b.n = 60; print(a, b, g_); a.n }\nprint(i_())`],
  // when it's still used
  ['only when a failure is dealt with, which does not bring it back', `var none_: [int] = []\nfn f_(n: int) -> int { let xs = [mks(1), mks(2)]; let a = xs[1] or ""; try { xs[1] = mks(9); let b = mks(3); print(len(b), none_[n]) } else { print(a); return len(a) }; 0 }\nprint(f_(3))\nfn h_(n: int) -> int { let xs = [mks(1), mks(2)]; let a = xs[1] or ""; let b = (if len(pop(xs) or "") > 3 { none_[n] } else { 1 }) or len(a + a); b }\nprint(h_(3))\nfn i_(n: int) -> int { let xs = [mks(1), mks(2)]; let a = xs[1] or ""; if len(pop(xs)) + none_[n] > 3 { 1 } else { len(a + a) } }\nprint(i_(3))`],
  ['when a condition ends in a failure', `fn f_(n: int) -> int { for i in 0..2 { let xs = [mks(1), mks(2)]; let a = xs[1] or ""; if (if n > 0 { if n > 2 { if len(pop(xs) or "") > 99 { return 0 }; fail "no" }; n > 0 } else { true }) { return 1 } else { let b = mks(i + 5); print(b, a) } }; 0 }\nprint(f_(3))`],
  ['when something to fall back on ends in a failure', `fn f_(n: int) -> int { for i in 0..2 { let xs = [mks(1), mks(2)]; let a = xs[1] or ""; try { if n > 2 { if len(pop(xs) or "") > 99 { return 0 }; fail "no" }; print("no") } else { let b = mks(i + 5); print(b, a) }; let c = xs[0] or ""; let d = (if n > 0 { if n > 2 { if len(pop(xs) or "") > 99 { return 0 }; fail "no" }; c } else { "x" }) or (mks(i + 6) + c); print(d) }; 0 }\nprint(f_(3))`],
  ['only when nothing is found', `var none_: [str] = []\n${NEW}fn f_(n: int) -> int { let a = g_[1] or ""; let b = new_(5); let c = none_[n] or a; print(c, b); len(c) }\nprint(f_(3))`],
  ['in the next round', `${NEW}fn f_() -> int { let a = g_[1] or ""; var n = 0; for i in 0..3 { print(a); n += new_(i) }; n }\nprint(f_())\nfn h_() -> int { let a = g_[1] or ""; var n = 0; while n < 9 { n += len(a) + 1; let b = new_(n) }; n }\nprint(h_())`],
  ['in the next round, after a continue', `${NEW}fn f_() -> int { let a = g_[1] or ""; var n = 0; for i in 0..3 { print(a); if i < 2 { n += new_(i); continue }; print("end") }; n }\nprint(f_())`],
  ['after the loop, after a break', `${NEW}fn f_() -> int { let a = g_[1] or ""; for i in 0..3 { if i == 1 { let n = new_(5); break }; print("round") }; print(a); len(a) }\nprint(f_())`],
  ['on one side of an if', `${NEW}fn f_(n: int) -> int { let a = g_[1] or ""; let b = new_(5); if n > 3 { print("no") } else { print(a) }; if n > 3 { print(a) } else { print("no") }; b }\nprint(f_(1))\nprint(f_(5))\nfn h_(n: int) -> int { let a = g_[1] or ""; let b = new_(5); if n > 3 { print("no"); 1 } else { len(a + a) } }\nprint(h_(1))\nfn i_(n: int) -> int { let a = g_[1] or ""; let b = new_(5); if n > 3 { len(a + a) } else { 1 } }\nprint(i_(5))`],
  ['in one case of a match', `${NEW}fn f_(t: T) -> int { let a = g_[1] or ""; let b = new_(5); match t { Leaf => { print(a) }, Word(s) => { print(s) }, Two(l, r) => { print(l) }, Many(ts, p, u) => { print(ts) } }; b }\nprint(f_(T.Leaf))\nfn h_(t: T) -> int { let a = g_[1] or ""; let b = new_(5); match t { Leaf => { print("leaf") }, Word(s) => { print(s) }, Two(l, r) => { print(l) }, Many(ts, p, u) => { print(a) } }; b }\nprint(h_(mkt(2)))`],
  ['after a try, when it failed', `var none_: [int] = []\n${NEW}fn f_(n: int) -> int { let a = g_[1] or ""; let b = new_(5); try { print(none_[n]) } else { print(a) }; b }\nprint(f_(3))`],
  ['by a promise about the end', `${NEW}fn f_(s: str) -> int ensures len(s) > 9 { new_(5) }\nprint(f_(g_[0] or ""))`],
  ['by a promise about every round', `${NEW}fn f_() -> int { let a = g_[0] or ""; var i = 0; while i < 3 invariant len(a) > 9 { i += 1; let b = new_(i) }; i }\nprint(f_())`],
  // while a value is worked out
  ['the index puts another list there', `${NEW}fn f_() -> int { var n = 0; for i in 0..3 { let a = g_[new_(i)] or ""; let b = mks(i + 9); print(a, b); n += len(a) }; n }\nprint(f_())`],
  ['the index puts another list there, in a condition', `${NEW}fn f_() -> int { var n = 0; for i in 0..3 { if let a = g_[new_(i)] { let b = mks(i + 9); print(a, b); n += len(a) } else { print("no") } }; n }\nprint(f_())`],
  ['the index puts another list there, in a match', `var g_ = mklt(4)\nfn new_(k: int) -> int { g_ = mklt(k + 4); k }\nfn f_() -> int { var n = 0; for i in 0..2 { match g_[new_(i)] or T.Leaf { Two(l, r) => { let b = mkt(8); print(l, r) }, Many(ts, p, t) => { let b = mkt(8); print(ts, p, t) }, Word(s) => { print(s) }, Leaf => { print("leaf") } }; n += 1 }; n }\nprint(f_())`],
  ['a later argument lets go of an earlier one', `${NEW}fn three_(a: str, n: int, b: str) -> str { a + n + b }\nfn f_() -> int { let a = g_[1] or ""; print(three_(a, new_(5), a), a + new_(6), [a, mks(new_(7))], a == mks(new_(8))); 1 }\nprint(f_())\nfn h_() -> int { let a = g_[1] or ""; print(three_(a, new_(5), "x")); 1 }\nprint(h_())`],
  ['a later argument looks up its place with a call that lets go of earlier ones', `${NEW}var h_ = mklp(1)\nfn three_(a: str, xs: [str], p: inout P) -> int { print(a, xs, p); p.n += len(a); len(a) }\nfn f_() -> int { three_(g_[1] or "", g_, &h_[new_(5) - 5]) or 0 }\nprint(f_(), g_, h_)`],
  ['a later argument looks up its place with a call that puts another text in a new struct', `var h_ = mklp(1)\nfn new_(p: inout P, k: int) -> int { p.name = mks(k); let b = mks(k + 1); if len(b) > 99 { 1 } else { 0 } }\nfn two_(a: str, p: inout P) -> int { print(a, p); p.n += len(a); len(a) }\nfn f_() -> int { try { var q = mkp(3); two_(q.name, &h_[new_(&q, 5)]) } else { 0 } }\nprint(f_(), h_)`],
  ['a later argument gives an earlier one another value while its place is looked up', `var h_ = mklp(1)\nfn two_(a: str, p: inout P) -> int { print(a, p); p.n += len(a); len(a) }\nfn f_() -> int { try { var s = mks(3); two_(s, &h_[if len(s) > 2 { s = mks(5); let b = mks(6); len(b) - len(b) } else { 0 }]) } else { 0 } }\nprint(f_(), h_)`],
  ['the value of a field lets go of the struct', `${NEWP}fn name_() -> str { mks(new_(6) + 3) }\nfn f_(p: inout P) { p.name = name_() }\nfn h_(p: inout P) { p.name += name_() }\nf_(&g_)\nprint(g_)\nh_(&g_)\nprint(g_)`],
  ['a new struct lets go of the one it is put in the place of', `${NEWP}fn make_() -> P { mkp(new_(6) + 3) }\nfn f_(p: inout P) { p = make_() }\nf_(&g_)\nprint(g_)`],
  ['a later argument lets go of what is handed over', `${NEWP}fn in_(p: inout P, n: int) -> int { p.n += n; p.n }\nfn f_(p: inout P) -> int { in_(&p, new_(6)) }\nprint(f_(&g_), g_)`],
  ['numbers in a struct that goes while they are used', `struct V_ { x: int, y: int }\nstruct B_ { s: str, v: V_ }\nfn b_(k: int) -> B_ { B_ { s: mks(k), v: V_ { x: k, y: k + 1 } } }\nvar g_ = b_(1)\nfn in_(v: inout V_) -> int { g_ = b_(5); let z = b_(6); v.x += 1; v.x + v.y * 10 + z.v.x * 1000 }\nfn f_(b: inout B_) -> int { in_(&b.v) }\nprint(f_(&g_), g_)`],
  ['numbers in a list that goes while they are used', `struct V_ { x: int, y: int }\nfn new_(k: int) -> [[V_]] { [[V_ { x: k, y: 2 }, V_ { x: k + 1, y: 3 }]] }\nvar g_ = new_(1)\nfn in_(v: inout V_) -> int { g_ = new_(5); let z = new_(6); v.x += 1; v.x + v.y * 10 + len(z) }\nfn f_(e: [V_]) -> int { let row = g_[0] or e; var n = 0; if len(row) > 0 { try { n = in_(&row[0]) } else { } }; n }\nprint(f_([]), g_)`],
  ['a variable that gets another value later on', `var g_ = mkl(1)\nfn f_() -> int { var a = g_[1] or ""; print(a); a = mks(5); let b = mks(3); print(a, b, g_); a = g_[0] or ""; print(a); len(a) }\nprint(f_(), g_)\nprint(f_(), g_)`],
  // new things only last for as long as the statement
  ['a piece of something new', `fn f_() -> int { var n = 0; for i in 0..3 { let a = mkq(i).s; let b = mks(i + 9); if let c = mkl(i)[1] { let d = mks(i + 5); print(a, b, c, d) } else { }; n += len(a) }; n }\nprint(f_())`],
  ['a piece of something new, in a match and a loop', `fn f_() -> int { var n = 0; for i in 2..5 { match mkt(i) { Two(l, r) => { let b = mkt(8); print(l, r) }, Many(ts, p, t) => { let b = mkt(8); print(ts, p, t) }, Word(s) => { print(s) }, Leaf => { print("leaf") } }; for x in mkq(i).kids { let b = mkp(8); print(x) }; n += 1 }; n }\nprint(f_())`],
  ['the pieces of a text', `fn f_(s: str) -> int { for x in split(s, " ") { if len(x) > 3 { return len(x) }; let b = mks(3); print(x, b) }; for c in s { let b = mks(3); print(c, len(b)); if c == " " { break } }; 0 }\nprint(f_("a bb cccc ddddd"))\nprint(f_("a b"))`],
  ['let go of after its last use, but not before the last use of what was read out of it', `fn f_() -> int { var n = 0; for i in 0..3 { let q = mkq(i); let p = q.p; let a = p.name; let b = mks(i + 9); let c = mkq(i + 5); print(a, b, c.s); n += len(a) }; n }\nprint(f_())`],
  ['one step after the other through a tree', `fn f_(t: T) -> int { var at = t; var n = 0; while n < 20 { n += 1; match at { Leaf => { break }, Word(s) => { print(s); break }, Two(l, r) => { at = l; print(r) }, Many(ts, p, u) => { at = u; print(p.name) } } }; n }\nvar g_ = mkt(28)\nprint(f_(g_), f_(mkt(24)))\nfn h_() -> int { var at = mkt(28); var n = 0; while n < 20 { n += 1; match at { Leaf => { break }, Word(s) => { break }, Two(l, r) => { at = r; print(l) }, Many(ts, p, u) => { at = u; print(ts) } } }; n }\nprint(h_())`],
  // boxes: made, copied and let go of by code of their own (boxes.js)
  ['a case with nothing in it, kept and let go of over and over', `fn f_() -> int { var n = 0; for i in 0..40 { var xs = [T.Leaf, T.Leaf, T.Two(T.Leaf, T.Leaf)]; var t = T.Leaf; if i % 2 == 0 { t = T.Two(t, T.Leaf) }; t = T.Leaf; try { xs[0] = T.Leaf; xs[2] = T.Two(T.Leaf, t) } else { }; n += size(xs[2] or T.Leaf) }; print(T.Leaf, T.Two(T.Leaf, mkt(5))); n }\nprint(f_())`],
  ['each case has a size of its own', `enum E_ { No, D(v: [int], m: map[int], b: bool, x: float, e: E_, z: bytes), A(n: int), B(s: str, n: int), C(l: E_, r: E_, s: str), F(a: str, b: str, c: str, d: str, e: str, f: str, g: str, h: str, i: str, j: str, k: str, l: str, m: str, n: E_), G(a: str, b: int, c: str, d: str, e: str, f: str, g: str, h: str, i: str, j: str, k: str, l: str, m: str, n: E_, o: E_) }
fn mk_(k: int) -> E_ { let s = "text " + k + ", long enough for a block"; if k % 7 == 0 { E_.No } else if k % 7 == 1 { E_.A(k) } else if k % 7 == 2 { E_.B(s, k) } else if k % 7 == 3 { E_.C(mk_(k / 2), mk_(k / 3), s) } else if k % 7 == 4 { var m: map[int] = dict(); m[s] = k; E_.D([k, 1], m, k > 9, 1.5, mk_(k / 2), bytes_of(s)) } else if k % 7 == 5 { E_.F(s, "b", s + 1, "d", "e", "f", "g", "h", "i", "j", "k", "l", s, mk_(k / 2)) } else { E_.G(s, k, s + 2, "d", "e", "f", "g", "h", "i", "j", "k", "l", s, mk_(k / 2), mk_(k / 3)) } }
fn f_() -> int { var xs = [mk_(1)]; for i in 0..60 { let e = mk_(i); try { xs[0] = mk_(i * 5 % 23) } else { }; if i % 9 == 0 { print(e, xs) } }; 1 }\nprint(f_())`],
  ['a box that was used before has nothing left of what was in it', `struct V_ { x: int, y: float }\nstruct A_ { s: str, v: V_, b: bool }\nstruct B_ { a: bool, xs: [int], t: T, n: int }\nfn a_(k: int) -> A_ { A_ { s: mks(k), v: V_ { x: k, y: 0.5 }, b: k > 3 } }\nfn b_(k: int) -> B_ { B_ { a: k > 3, xs: [k], t: mkt(k), n: 0 } }\nfn f_() -> int { var n = 0; for i in 0..9 { let a = a_(i); let b = b_(i); let c = a_(i + 1); if i % 4 == 0 { print(a, b, c) }; n += b.n + a.v.x }; for i in 0..9 { n += len(a_(i).s) + b_(i).n }; n }\nprint(f_())`],
  ['more in it than there are free ones for', `struct B_ { a: str, b: str, c: str, d: str, e: str, f: str, g: str, h: str, i: str, j: str, k: str, l: int, m: str, n: str, o: [str], p: P }\nfn mk_(k: int) -> B_ { let s = "text " + k + ", long enough for a block"; B_ { a: s, b: s, c: "c", d: s, e: s, f: s, g: s, h: s, i: s, j: s, k: s, l: k, m: s, n: s + 1, o: [s], p: mkp(k) } }\nfn f_() -> int { var n = 0; for i in 0..5 { let a = mk_(i); var b = a; b.p.n = 50; b.a = "new"; b.l += 1; if i == 3 { print(a, b) }; n += a.l + b.l + a.p.n }; n }\nprint(f_())`],
  ['a copy has structs of its own, and shares the rest', `struct V_ { x: int, y: float }\nstruct B_ { s: str, v: V_, t: T, p: P, xs: [int], m: map[int], b: bool, z: bytes, q: Q }\nfn mk_(k: int) -> B_ { var m: map[int] = dict(); m[mks(k)] = k; B_ { s: mks(k), v: V_ { x: k, y: 0.5 }, t: mkt(k), p: mkp(k), xs: [k, k], m: m, b: k > 1, z: bytes_of(mks(k)), q: mkq(k) } }\nvar g_ = mk_(2)\nfn f_() -> int { var a = g_; a.p.n = 50; a.p.name = "new"; a.v.x = 9; a.q.p.n = 60; a.b = false; a.t = T.Leaf; a.s = mks(7); try { a.xs[0] = 99; a.z[0] = 65 } else { }; a.m["more"] = 5; print(a, g_); a.v.x + g_.v.x }\nprint(f_(), f_(), g_)\nfn h_() -> int { var n = 0; for i in 0..4 { let b = mk_(i); var c = b; c.q.kids = mklp(3); c.q.p.tags = mkl(4); n += len(c.q.kids) + len(b.q.kids); if i == 2 { print(b, c) } }; n }\nprint(h_())`],
  ['two types that have each other in them', `enum A_ { No, One(b: B_, s: str), Few(l: A_, r: A_) }\nenum B_ { None, Some(n: int, a: A_, p: R_) }\nstruct R_ { s: str, a: A_ }\nfn mk_(n: int) -> A_ { if n == 0 { A_.No } else if n % 3 == 0 { A_.Few(mk_(n / 2), mk_(n - 1)) } else { A_.One(if n % 5 == 0 { B_.None } else { B_.Some(n, mk_(n - 1), R_ { s: mks(n), a: mk_(n / 3) }) }, mks(n)) } }\nfn f_() -> int { var a = mk_(9); let b = mk_(7); a = A_.Few(b, b); let c = mk_(8); print(a, c); 1 }\nprint(f_())`],
  ['a struct changed in a try and then let go of there, before it fails', `var none_: [int] = []\nfn f_(n: int) -> int { try { var q = mkp(3); q.name = mks(5); q.tags = mkl(6); q = mkp(4); let r = mkp(5); print(q, r); none_[n] } else { let r = mkp(6); print(r); 0 } }\nprint(f_(3), f_(4))\nvar g_ = mkq(1)\nfn h_(n: int) -> int { try { g_.p.name = mks(5); g_.p = mkp(9); g_ = mkq(4); g_.p.n = 7; let r = mkq(5); print(g_, r); none_[n] } else { print(g_); 0 } }\nprint(h_(3), h_(4), g_)`],
  ['the same for one in a tree', `var none_: [int] = []\nfn mk_(k: int) -> P { var p = mkp(k); p.name = mks(k + 5); p.tags = mkl(k + 2); p }\nfn f_(n: int) -> int { try { var t = T.Many([], mk_(3), T.Leaf); t = T.Two(t, T.Many(mkl(3), mk_(4), T.Leaf)); t = mkt(28); let r = mkp(5); print(t, r); none_[n] } else { let r = mkp(6); print(r); 0 } }\nprint(f_(3), f_(4))`],
  ['a tree let go of in a try, which fails', `var none_: [int] = []\nvar g_ = mkt(28)\nfn f_(n: int) -> int { var t = mkt(23); try { g_ = mkt(24); t = T.Two(t, g_); let u = mkt(33); t = u; g_ = mkt(5); print(t, u); none_[n] } else { let v = mkt(17); print(g_, t, v); 0 } }\nprint(f_(3), f_(4), g_)`],
  ['two types that are called the same, in two files', `import shapes\nenum Kind { Flat, Deep(xs: [int], a: Kind, b: Kind) }\nstruct Point { name: str, kind: Kind }\nfn make(n: int) -> Point { Point { name: "own " + n + ", long enough for a block", kind: kinds(n) } }\nfn kinds(n: int) -> Kind { if n == 0 { Kind.Flat } else { Kind.Deep([n, n], kinds(n - 1), kinds(n / 2)) } }\nfn f_() -> int { var n = 0; for i in 0..6 { let a = make(i); let b = shapes.make(i); var c = a; c.name = "new"; var d = b; d.name = "new"; let l = [a, make(i + 1)]; let m = [b, shapes.make(i + 1)]; if i == 3 { print(a, b, c, d, l, m) }; n += len(a.name) + len(b.name) }; n }\nprint(f_())`],
  // what goes into one is worked out before there is one
  ['a later part of a new one fails', `var none_: [T] = []\nfn f_(n: int) -> int { var k = 0; for i in 0..3 { try { let t = T.Many(mkl(1), mkp(2), none_[n]); print(t) } else { k += 1 }; try { let p = P { name: mks(3), tags: mkl(i), n: size(none_[n]) }; print(p) } else { k += 1 } }; k }\nprint(f_(3))\nfn h_(n: int) -> T <fails> { T.Two(mkt(n), T.Two(mkt(n + 1), none_[n])) }\nfn i_() -> int { try { size(h_(4)) } else { 0 } }\nprint(i_())`],
  ['the code leaves in the middle of a new one', `fn f_(n: int) -> int { for i in 0..5 { let t = T.Two(mkt(n), if i > 3 { return 7 } else { mkt(i) }); let p = P { name: mks(3), tags: if i == 1 { continue } else { mkl(i) }, n: i }; print(t, p); let u = T.Many(mkl(i), mkp(i), if i == 2 { break } else { T.Leaf }); print(u) }; 0 }\nprint(f_(4))\nfn h_(n: int) -> int { for i in 0..9 { let t = T.Two(mkt(n), if i > 1 { return 7 } else { mkt(i) }); print(t) }; 0 }\nprint(h_(4))`],
  ['a later part of a new one changes what an earlier one was read out of', `var g_ = mkt(28)\nvar p_ = mkp(1)\nfn new_(k: int) -> int { g_ = mkt(k); p_ = mkp(k); k }\nfn f_() -> int { let t = T.Two(g_, if new_(24) > 1 { mkt(3) } else { T.Leaf }); let q = P { name: p_.name, tags: p_.tags, n: new_(5) }; let u = T.Many(p_.tags, p_, if new_(9) > 1 { g_ } else { T.Leaf }); let z = mkt(28); print(t, q, u, z); 1 }\nprint(f_(), f_())`],
  // a value that comes out of an if, a match and so on is handed over with its reference
  ['made on one side, and somebody else\'s on the other', `var g_ = mkt(28)\nvar none_: [T] = []\nfn new_(k: int) -> int { g_ = mkt(k); k }\nfn f_(n: int) -> int { let t = if n > 1 { mkt(n) } else { g_ }; let a = new_(3); let u = match t { Leaf => g_, Word(s) => T.Word(s + "!"), Two(l, r) => l, Many(ts, p, u) => T.Two(u, u) }; let b = new_(9); let w = none_[n] or mkt(7); let x = try { let y = mkt(12); none_[n] } else { mkt(8) }; let z = { let y = mkt(23); if n > 2 { y } else { g_ } }; let c = new_(2); let d = mkt(33); print(t, u, w, x, z, d); size(t) }\nprint(f_(0), f_(24), f_(27), f_(3), f_(6))`],
  ['the same for structs: whoever gets it can change it', `var g_ = mkp(1)\nvar none_: [P] = []\nfn f_(n: int) -> int { var a = if n > 1 { mkp(n) } else { g_ }; a.n = 50; var b = match mkt(n) { Leaf => g_, Word(s) => P { name: s, tags: [], n: 1 }, Two(l, r) => mkp(3), Many(ts, p, u) => p }; b.n += 100; var c = none_[n] or g_; c.name = "new"; var d = try { none_[n] } else { mkp(6) }; d.n = 7; var e = if n > 1 { mkp(n) } else { P { name: mks(n), tags: g_.tags, n: 2 } }; e.n += 1; print(a, b, c, d, e, g_); a.n }\nprint(f_(0), f_(1), f_(2), f_(3))\nfn h_(n: int) -> P { if n > 1 { mkp(n) } else { g_ } }\nfn i_(n: int) -> P { match mkt(n) { Leaf => g_, Word(s) => mkp(n), Two(l, r) => { return g_ }, Many(ts, p, u) => p } }\nfn j_() -> int { var n = 0; for i in 0..4 { var a = h_(i); a.n += 50; var b = i_(i); b.name = "new"; print(a, b); n += a.n }; n }\nprint(j_(), g_)`],
  ['what a function gives back, out of what it made itself', `fn f_(n: int) -> str { let xs = mkl(n); if n > 2 { xs[0] or "" } else { let p = mkp(n); match mkt(n) { Leaf => p.name, Word(s) => s, Two(l, r) => p.name + "!", Many(ts, q, u) => q.name } } }\nfn h_(n: int) -> [str] { let q = mkq(n); if n > 1 { q.p.tags } else { try { q.kids[7].tags } else { q.kids[1].tags or [] } } }\nfn i_() -> int { var n = 0; for i in 0..5 { let a = f_(i); let b = h_(i); let c = mkq(i + 3); print(a, b, c.s); n += len(a) + len(b) }; n }\nprint(i_())`],
  ['in an arena, with what comes from outside it and what goes out', `var g_ = mkt(28)\nvar none_: [int] = []\nfn f_(n: int) -> int { var keep = T.Leaf; var xs = [T.Leaf]; arena { let t = T.Two(mkt(n), g_); keep = t; var p = P { name: mks(3), tags: mkl(2), n: 1 }; push(xs, T.Many([mks(n)], p, t)); let u = if n > 1 { T.Two(t, t) } else { g_ }; let q = p; p.name = mks(9); p.tags = mkl(5); print(t, p, q, u) }; g_ = mkt(9); let z = mkt(28); print(keep, xs, z); size(keep) }\nprint(f_(4), f_(0))\nfn h_(n: int) -> int { try { arena { let t = T.Many(mkl(1), mkp(2), T.Two(mkt(n), if none_[n] > 1 { T.Leaf } else { mkt(3) })); print(t) }; 1 } else { 0 } }\nprint(h_(3))`],
];

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lent-')), exe = path.join(dir, 'x'), why = {}; let ran = 0, wrong = 0, long = 0, notNative = 0, lent = 0;
  const TOO_LONG = new Error('too long');
  const js = async (src) => { const L = []; let n = 0; try { await S.run(src, { wasm: false, modules, steps: 100000, out: (s) => { L.push(s); n += s.length; if (n > 400000) throw TOO_LONG; }, host: { $tooLong() { throw TOO_LONG; } } }); } catch (e) { if (e === TOO_LONG) return null; L.push(e.message); } return L.join('\n').trim(); };
  const cases = CASES.map(([what, code], i) => ({ what, src: `print("---- ${i}")\n` + code.replace(/\b([A-Za-z]\w*)_\b/g, `$1${i}`) }));
  for (const k of cases) { const e = errorsOf(`${HEAD}\n${k.src}`); if (e.length) { wrong++; console.log(`WRONG: case "${k.what}": ${e[0].message}`); } }
  // ran -2 and -1: the cases, without an arena and with one
  for (ran = -2; ran < N;) {
    const src = ran < 0 ? [HEAD, ...cases.filter((k) => ran > -2 || !k.src.includes('arena {')).map((k) => k.src)].join('\n') : program(why); if (!src) continue;
    const want = await js(src); if (want === null) { if (++long > 3 * N + 9) break; continue; }
    ran++; const c = S.compile(src, { wasm: false, modules }), r = S.nativeReport(c.ast); if (!r.ok) { notNative++; fs.writeFileSync(`/tmp/lent_not${notNative}.spr`, src); console.log(`not native: ${r.reason}`); continue; }
    if (S.lentVars) { const of = S.lentVars({ counted: (t) => !['int', 'float', 'bool', 'void'].includes(t.k), structs: c.ast.structs, enums: c.ast.enums }); for (const f of c.ast.body) if (f.kind === 'Fn') lent += of(f).size; }
    const tell = (what, got) => {
      const x = want.split('\n'), y = got.split('\n'), i = x.findIndex((l, j) => l !== y[j]), file = `/tmp/lent_bad${wrong}.spr`; fs.writeFileSync(file, src);
      if (wrong++ < 3) console.log(`WRONG ${what}, ${ran > 0 ? `program ${ran}` : `case "${(cases[+(/^---- (\d+)$/.exec(x.slice(0, i + 1).reverse().find((l) => /^---- \d+$/.test(l)) || '') || [0, 0])[1]] || {}).what}"`} (in ${file}), line ${i + 1}:\n  want ${(x[i] || '').slice(0, 300)}\n  got  ${(y[i] || '').slice(0, 300)}`);
    };
    const far = [...r.ir.matchAll(/@sprout_pool, i64 (\d+)/g)].find((m) => +m[1] > S.POOLED); if (far) tell(`a box of ${far[1]} slots in a row that isn't there`, '');
    // as it is, and with everything that's let go of turned into garbage
    for (const [what, o, start] of [...(process.env.QUICK ? [] : [['native', {}, () => cp.spawnSync(exe, { encoding: 'utf8', timeout: 20000, maxBuffer: 1e9 })]]), ['native, garbage', { portable: true, check: true }, () => (mem ? cp.spawnSync('valgrind', ['-q', '--error-exitcode=9', '--leak-check=full', '--errors-for-leak-kinds=definite', exe], { encoding: 'utf8', timeout: 100000, maxBuffer: 1e9 }) : cp.spawnSync(exe, { encoding: 'utf8', timeout: 20000, maxBuffer: 1e9, env: gone() }))]]) {
      try { buildNative(S, r, exe, o); } catch (e) { tell('native doesn\'t build: ' + e.message.split('\n').slice(0, 3).join(' '), ''); break; }
      const x = start(), got = (x.stdout.trim() + '\n' + x.stderr.trim()).trim(); if (got !== want) { tell(`${what}${x.signal ? ` (${x.signal})` : ''}`, got); break; }
    }
  }
  // rows of a million pieces, with little room for calls inside each other, and little memory (Linux only)
  if (process.platform === 'linux' && !process.env.QUICK) {
    const src = fs.readFileSync(path.join(__dirname, '../examples/long_rows.spr'), 'utf8'), out = []; await S.run(src, { wasm: false, out: (s) => out.push(s) });
    buildNative(S, S.nativeReport(S.compile(src, { wasm: false }).ast), exe); const x = cp.spawnSync('bash', ['-c', `ulimit -s 1024; ulimit -v 300000; exec ${exe}`], { encoding: 'utf8', timeout: 60000 });
    if (x.stdout.trim() !== out.join('\n').trim()) { wrong++; console.log(`WRONG: long rows (${x.signal || x.status}): ${x.stderr.slice(0, 200)}`); }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  if (process.env.SHOW) console.log(why);
  console.log(`lent: ${cases.length} cases and ${ran} programs (${long} went on for too long), ${lent} variables without a reference, ${notNative} not native, ${wrong} wrong`);
  process.exit(wrong ? 1 : 0);
})();
