// Random programs about structs: by value, by `&place`, in lists, in other structs, in enums and maps, as globals; read, written,
// replaced and moved while they're being used, in code that fails halfway. JavaScript, WebAssembly and native must print the same.
// Every program has two or three families of types that have nothing to do with each other: what's done to one of them can make the
// native backend put it in boxes, while the others stay plain numbers side by side (src/flat.js). Every fourth program is built with
// boxes only.
//   node tests/structs_fuzz.js [programs] [seed]        NATIVE=0 leaves native out, VALGRIND=1 also checks its memory; SPROUT=folder tests the compiler in another folder
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process'), home = process.env.SPROUT || path.join(__dirname, '..');
const S = require(path.join(home, 'src/load.js')), { buildNative } = require(path.join(home, 'src/native.js'));
const N = +(process.argv[2] || 20), native = process.env.NATIVE !== '0', mem = process.env.VALGRIND === '1'; let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)], often = (k) => rnd(100) < k;

// ---- types: 'int', 'float', 'bool', 'str', a struct's or an enum's name, '[T]', 'map[T]' ----
let structs, enums, globals, fns, count;
const listOf = (t) => (t[0] === '[' ? t.slice(1, -1) : null), mapOf = (t) => (t.startsWith('map[') ? t.slice(4, -1) : null);
const name = (p) => p + count++;
// every way from a variable of type t to something of type `want` through fields: ['', '.a', '.b.c']
function paths(t, want) {
  const out = t === want ? [''] : [], st = structs.get(t);
  if (st) for (const [f, ft] of st) for (const p of paths(ft, want)) out.push(`.${f}${p}`);
  return out;
}
// What code can use: vars [{ name, type, set: it can be given another value, part: its fields can be, ref: it's handed over by reference }],
// can: a failure is caught, own: no globals (what WebAssembly can do), loops: how deep, prints
const inner = (c, more = {}) => ({ ...c, vars: [...c.vars], ...more });
const idx = (c) => (often(70) ? String(rnd(3)) : often(50) && c.vars.some((v) => v.type === 'int') ? `${pick(c.vars.filter((v) => v.type === 'int')).name} % 3` : pick(['7', '1', '0']));

// ---- expressions ----
function places(c, t, change) {      // where a value of type t is, or (change) can be changed; elements only where a failure is caught
  const out = [];
  for (const v of c.vars) {
    if (!change || v.part) for (const p of paths(v.type, t)) if (!change || p || v.set || v.ref) out.push(v.name + p);
    const of = listOf(v.type) || mapOf(v.type); if (!of || !c.can) continue;
    for (const p of paths(of, t)) out.push(`${v.name}[${mapOf(v.type) ? pick(['"k"', '"k"', '"no"']) : idx(c)}]${p}`);
    // a list in a struct in a list
  }
  if (c.can) for (const v of c.vars) for (const [s] of structs) for (const [f, ft] of structs.get(s)) if (listOf(ft) && v.type === `[${s}]` && often(30)) for (const p of paths(listOf(ft), t)) out.push(`${v.name}[${idx(c)}].${f}[${idx(c)}]${p}`);
  return out;
}
const lists = (c, t) => [...c.vars.filter((v) => v.type === `[${t}]`).map((v) => v.name), ...c.vars.flatMap((v) => (structs.has(v.type) ? paths(v.type, `[${t}]`).map((p) => v.name + p) : []))];
function lit(t, c, d) {
  if (t === 'int') return String(rnd(10)); if (t === 'float') return pick(['0.5', '1.0', '2.5', '0.25', '4.0', '(0.0 / 0.0)', '3.0']); if (t === 'bool') return pick(['true', 'false']); if (t === 'str') return `"${pick(['a', 'bc', ''])}"`;
  if (listOf(t)) return `[${Array.from({ length: rnd(4) }, () => ex(listOf(t), c, d - 1)).join(', ')}]`;
  if (structs.has(t)) { const fs = [...structs.get(t)]; if (often(50)) for (let i = fs.length - 1; i > 0; i--) { const j = rnd(i + 1); [fs[i], fs[j]] = [fs[j], fs[i]]; } return `${t} { ${fs.map(([f, ft]) => `${f}: ${ex(ft, c, d - 1)}`).join(', ')} }`; }
  const v = pick(enums.get(t)); return `${t}.${v.name}${v.fields.length ? `(${v.fields.map((f) => ex(f, c, d - 1)).join(', ')})` : ''}`;
}
function call(c, f, d) {
  const args = []; for (const p of f.params) {
    if (p.inout) { const l = places(c, p.type, true); if (!l.length) return null; args.push('&' + pick(l)); continue; }
    if (listOf(p.type)) { const l = lists(c, listOf(p.type)); args.push(l.length && often(90) ? pick(l) : `[${ex(listOf(p.type), c, 0)}]`); continue; }
    args.push(ex(p.type, c, d - 1));
  }
  return `${f.name}(${args.join(', ')})`;
}
const usable = (c) => fns.filter((f) => (c.can || !f.fails) && (!c.own || f.own));
function ex(t, c, d = 2) {
  const have = places(c, t), some = [];
  if (have.length) for (let i = 0; i < 4; i++) some.push(() => pick(have));
  if (d > 0) {
    const f = usable(c).filter((x) => x.ret === t); if (f.length) some.push(() => call(c, pick(f), d) || lit(t, c, d), () => call(c, pick(f), d) || lit(t, c, d));
    const l = lists(c, t); if (l.length) some.push(() => `(${pick(l)}[${idx(c)}] or ${lit(t, c, d)})`, ...(c.can ? [() => `pop(${pick(l)})`] : [() => `(pop(${pick(l)}) or ${lit(t, c, d)})`]));
    some.push(() => `(if ${ex('bool', c, d - 1)} { ${ex(t, c, d - 1)} } else { ${ex(t, c, d - 1)} })`);
    if (t === 'int') some.push(() => `(${ex('int', c, d - 1)} ${pick(['+', '-'])} ${ex('int', c, d - 1)})`, () => `(${ex('int', c, d - 1)} * ${rnd(9)} % 97)`, () => { const l2 = c.vars.filter((v) => listOf(v.type)); return l2.length ? `len(${pick(l2).name})` : '3'; });
    if (t === 'float') some.push(() => `(${ex('float', c, d - 1)} ${pick(['+', '-', '*'])} ${ex('float', c, 0)})`, () => `float(${ex('int', c, 0)})`);
    if (t === 'bool') { const s = [...structs.keys(), 'int', 'float', ...enums.keys()]; some.push(() => { const x = pick(s); return `(${ex(x, c, d - 1)} ${pick(['==', '!='])} ${ex(x, c, d - 1)})`; }, () => `(${ex('int', c, d - 1)} ${pick(['<', '>', '<='])} ${ex('int', c, 0)})`, () => `!${ex('bool', c, 0)}`); }
  }
  if (structs.has(t) || enums.has(t)) some.push(() => lit(t, c, d), () => lit(t, c, d)); else some.push(() => lit(t, c, d));
  return pick(some)();
}

// ---- statements ----
const block = (c, n) => { const l = []; for (let i = 0; i < n; i++) l.push(st(c)); return `{ ${l.join('; ')} }`; };
// a change to something that was there before
function spoil(c) {
  const ls = c.vars.filter((v) => structs.has(listOf(v.type) || '')), t = someType(), put = () => { const l = places(c, t, true); return l.length ? `${pick(l)} = ${ex(t, c, 1)}` : null; }, some = [put, put, put];
  if (ls.length) {
    const l = pick(ls), of = listOf(l.type), v = name('r');
    some.push(() => `${l.name}[${rnd(2)}] = ${ex(of, c, 1)}`, () => `push(${l.name}, pop(${l.name}))`, () => `if len(${l.name}) < 7 { push(${l.name}, ${ex(of, c, 1)}) }`, () => { const p = pick(structs.get(of)); return `${l.name}[${rnd(2)}].${p[0]} = ${ex(p[1], c, 1)}`; });
    if (c.loops < 2) some.push(() => { const p = pick(structs.get(of)); return `for &${v} in ${l.name} { ${v}.${p[0]} = ${ex(p[1], inner(c), 1)} }`; });
  }
  const f = usable(c).filter((x) => x.params.some((p) => p.inout)); if (f.length) some.push(() => { const g = pick(f), code = call(c, g, 1); return code && (g.ret ? `let ${name('z')} = ${code}` : code); });
  for (let i = 0; i < 6; i++) { const x = pick(some)(); if (x) return x; } return st(c);
}
const few = () => 1 + rnd(2), someType = () => pick([...structs.keys(), ...structs.keys(), 'int', 'float']);
function st(c) {
  const deep = c.deep < 3, down = (more) => inner(c, { deep: c.deep + 1, ...more }), all = [];
  const put = () => { const t = someType(), l = places(c, t, true); if (!l.length) return null; const p = pick(l); if (structs.has(t) || often(50)) return `${p} = ${ex(t, c)}`; return `${p} ${pick(['+=', '-=', '+='])} ${ex(t, c, 1)}`; };
  const make = () => { const t = someType(), v = name('v'), set = often(70), code = `${set ? 'var' : 'let'} ${v} = ${ex(t, c)}`; c.vars.push({ name: v, type: t, set, part: set }); return code; };
  const note = () => (c.own ? `seen = (seen * 31 + ${ex('int', c)}) % 1000003` : `note(${ex('int', c)})`);
  all.push(put, put, put, make, make, note);
  const xs = c.vars.filter((v) => structs.has(listOf(v.type) || ''));
  if (xs.length) {
    const l = pick(xs), t = listOf(l.type);
    all.push(() => `if len(${l.name}) < 7 { push(${l.name}, ${ex(t, c)}) }`, () => `if len(${l.name}) < 7 { push(${l.name}, ${ex(t, c)}) }`);
    all.push(() => { const v = name('l'), code = `var ${v} = ${pick([() => `[${ex(t, c, 1)}]`, () => `concat(${l.name}, [${ex(t, c, 1)}])`, () => `array(${1 + rnd(5)}, ${ex(t, c, 1)})`, () => `(slice(${l.name}, ${rnd(2)}, ${1 + rnd(2)}) or [${ex(t, c, 1)}])`, () => l.name])()}`; c.vars.push({ name: v, type: l.type, set: true }); return code; });
    if (deep) {
      all.push(() => { const v = name('b'), i = down(); i.vars.push({ name: v, type: t }); return `if let ${v} = ${pick([`${l.name}[${idx(c)}]`, `pop(${l.name})`])} ${block(i, few())} else ${block(down(), 1)}`; });
      if (c.loops < 2) all.push(() => { const v = name('x'), i = down({ loops: c.loops + 1 }); i.vars.push({ name: v, type: t }); return `for ${v} in ${l.name} ${block(i, few())}`; }, () => { const v = name('r'), i = down({ loops: c.loops + 1 }); i.vars.push({ name: v, type: t, part: true, ref: true }); return `for &${v} in ${l.name} ${block(i, few())}`; });
    }
    if (c.can && deep && c.loops < 2) all.push(() => {
      const v = name('i'), i = down({ loops: c.loops + 1 }), p = pick(structs.get(t)), w = name('w'); i.vars.push({ name: v, type: 'int' }, { name: w, type: t });
      return `for ${v} in 0..${pick([`len(${l.name})`, `len(${l.name})`, `min(len(${l.name}), 3)`, '3'])} { let ${w} = ${l.name}[${v}]; ${pick([() => `${l.name}[${v}].${p[0]} = ${ex(p[1], i, 1)}`, () => `${l.name}[${v}] = ${ex(t, i, 1)}`, () => st(i)])()}; ${often(50) ? st(i) : `${l.name}[${v}].${p[0]} = ${ex(p[1], i, 1)}`} }`;
    });
    if (c.can) all.push(() => `${l.name}[${idx(c)}] = ${ex(t, c)}`, () => `let ${name('q')} = pop(${l.name})`);
  }
  if (deep) {
    all.push(() => `try ${block(down({ can: true }), 1 + rnd(3))} else ${block(down(), 1)}`, () => `try { ${st(down({ can: true }))}; if ${ex('bool', c, 1)} { fail } } else ${block(down(), 1)}`);
    all.push(() => { const i = down({ can: true }), l = []; for (let k = 0; k < 2 + rnd(4); k++) l.push(spoil(i)); return `try { ${l.join('; ')}; ${pick(['fail', 'fail', `if ${ex('bool', c, 0)} { fail }`])} } else ${block(down(), 1)}`; });
    all.push(() => `if ${ex('bool', c)} ${block(down(), few())} else ${block(down(), 1)}`);
    if (c.loops < 2) all.push(() => { const v = name('i'), i = down({ loops: c.loops + 1 }); i.vars.push({ name: v, type: 'int' }); return `for ${v} in 0..${1 + rnd(4)} ${block(i, few())}`; });
    const e = c.vars.filter((v) => enums.has(v.type)); if (e.length) all.push(() => {
      const v = pick(e); return `match ${v.name} { ${enums.get(v.type).map((k) => { const i = down(), ns = k.fields.map(() => name('m')); k.fields.forEach((t, j) => i.vars.push({ name: ns[j], type: t })); return `${k.name}${ns.length ? `(${ns.join(', ')})` : ''} => ${block(i, 1)}`; }).join(', ')} }`;
    });
  }
  if (c.can) all.push(() => `if ${ex('bool', c, 1)} { fail }`);
  const vs = usable(c); if (vs.length) all.push(...[0, 1].map(() => () => { const f = pick(vs), code = call(c, f, 2); return code && (f.ret ? `let ${name('z')} = ${code}` : code); }));
  if (c.prints) all.push(() => `print(${Array.from({ length: 1 + rnd(3) }, () => ex(someType(), c)).join(', ')})`);
  for (let i = 0; i < 9; i++) { const x = pick(all)(); if (x) return x; }
  return note();
}

// ---- programs ----
const ok = (src) => S.compile(src, { wasm: false }).errors;
// In a calm program, code that would make a struct go in a box is left out.
let calm = 0; const add = (src) => { const c = S.compile(src, { wasm: false }); return c.errors.length ? c.errors : calm && S.flatStructs && S.flatStructs(c.ast).size < calm ? [{ message: 'puts a struct in a box' }] : []; };
function program() {
  structs = new Map(); enums = new Map(); globals = []; fns = []; count = 0; const why = {};
  const lines = [], head = () => lines.join('\n'), fams = [];
  for (let f = 0; f < 2 + rnd(2); f++) {
    const F = 'ABC'[f], mine = [], rich = often(30); fams.push(mine);
    for (let k = 0; k < 1 + rnd(3); k++) {
      const n = 1 + rnd(4), fields = []; for (let i = 0; i < n; i++) fields.push(['abcdef'[i], mine.length && often(35) ? pick(mine) : rich && often(25) ? pick(['str', '[int]', ...(mine.length ? [`[${pick(mine)}]`] : [])]) : pick(['int', 'int', 'float', 'bool'])]);
      structs.set(`${F}${k}`, fields); mine.push(`${F}${k}`); lines.push(`struct ${F}${k} { ${fields.map(([a, t]) => `${a}: ${t}`).join(', ')} }`);
    }
    if (often(50)) { const vs = [{ name: 'None', fields: [] }, { name: 'One', fields: [pick(mine), 'int'] }, { name: 'Two', fields: [pick(mine), pick(mine)] }]; enums.set(`${F}E`, vs); lines.push(`enum ${F}E { ${vs.map((v) => v.name + (v.fields.length ? `(${v.fields.map((t, i) => `${'pq'[i]}: ${t}`).join(', ')})` : '')).join(', ')} }`); }
  }
  lines.push('var total = 0', 'fn note(k: int) { total = (total * 31 + k) % 1000003 }');
  const none = { vars: [{ name: 'total', type: 'int', set: true, part: true }], can: false, deep: 0, loops: 0 };
  const global = (type) => { const g = name('g'); lines.push(`var ${g}: ${type} = ${mapOf(type) ? 'dict()' : lit(type, none, 2)}`); const v = { name: g, type, set: !listOf(type) && !mapOf(type), part: true }; globals.push(v); none.vars.push(v); if (mapOf(type)) lines.push(`${g}["k"] = ${lit(mapOf(type), none, 2)}`); };
  for (const mine of fams) { global(pick(mine)); global(`[${pick(mine)}]`); global(`[${pick(mine)}]`); if (often(15)) global(`map[${pick(mine)}]`); if (often(15)) global(`[[${pick(mine)}]]`); }
  for (const e of enums.keys()) global(e);
  if (ok(head()).length) return { bad: ok(head())[0].message };
  calm = often(60) ? S.flatStructs(S.compile(head(), { wasm: false }).ast).size : 0;
  let tries = 0;
  for (let k = 0; k < 9 && tries < 90; tries++) {
    const f = { name: `f${k}`, params: [], ret: often(75) ? pick([...structs.keys(), 'int', 'int', 'float', ...[...structs.keys()].map((s) => `[${s}]`)]) : null, fails: often(30), own: often(65) }, prints = !f.own && often(30), arena = !f.own && often(10);
    const vars = f.own ? [{ name: 'seen', type: 'int', set: true }] : [...none.vars.filter(() => often(40))];
    for (let i = 0; i < 1 + rnd(3); i++) { const s = pick([...structs.keys()]), kind = rnd(5), p = { name: `p${i}`, type: kind < 2 ? s : kind < 4 ? `[${s}]` : pick(['int', 'float', ...enums.keys()]), inout: kind === 0 }; f.params.push(p); vars.push({ name: p.name, type: p.type, part: p.inout, ref: p.inout }); }
    const c = { vars, can: f.fails, own: f.own, deep: 0, loops: 0, prints }, body = f.own ? ['var seen = 0'] : []; for (let i = 0; i < 2 + rnd(4); i++) body.push(st(c));
    if (f.ret) body.push(`return ${ex(f.ret, c)}`); else if (f.own) { const p = f.params.find((x) => x.inout), l = p && paths(p.type, 'int'); if (l && l.length) body.push(`${p.name}${l[0]} = seen`); }
    const code = `fn ${f.name}(${f.params.map((p) => `${p.name}: ${p.inout ? 'inout ' : ''}${p.type}`).join(', ')})${f.ret ? ` -> ${f.ret}` : ''}${f.fails ? ' <fails>' : ''} {\n  ${arena ? `arena { ${body.slice(0, -1).join('; ')} }\n  ${body[body.length - 1]}` : body.join('\n  ')}\n}`;
    const errs = add(head() + '\n' + code); if (errs.length) { why[errs[0].message] = (why[errs[0].message] || 0) + 1; continue; }
    lines.push(code); fns.push(f); k++;
  }
  const show = `print(${none.vars.map((v) => v.name).join(', ')})`; lines.push(show);
  for (let i = 0; i < 26; i++) {
    const c = { ...none, can: true, vars: [...none.vars] }, f = pick(fns), code = often(70) && f ? call(c, f, 2) : null, line = !code ? `try { ${st(c)}; ${often(50) ? `print(${ex(someType(), c)}, ${ex(someType(), c)}, ${ex('bool', c)})` : st(c)} } else { print("undone") }` : f.ret ? `try { print(${ex(someType(), c, 1)}, ${code}, ${ex(someType(), c, 1)}) } else { print("failed") }` : `try { ${code}; if ${ex('bool', c, 1)} { fail } } else { print("failed") }`;
    const errs = add(head() + '\n' + line); if (errs.length) { why[errs[0].message] = (why[errs[0].message] || 0) + 1; continue; }
    lines.push(line, show);
  }
  return { src: head(), why };
}

// ---- what the rules in flat.js, and those about flat structs in llvm.js, are there for ----
// [what it's about, how the structs must be kept (+ side by side, - in boxes), program]. All of them make one program: in names, _ becomes the number of the case.
const P = 'struct V_ { x: int, y: int }\n', W = P + 'struct W_ { n: int, v: V_, b: bool }\nfn w_(k: int) -> W_ { W_ { n: k, v: V_ { x: k + 1, y: k + 2 }, b: k % 2 == 0 } }\n';
const B = P + 'struct B_ { s: str, v: V_, n: int, ks: [int] }\nfn b_(k: int) -> B_ { B_ { s: str(k), v: V_ { x: k + 1, y: k + 2 }, n: k + 3, ks: [k] } }\n';
const CASES = [
  // a struct that's being used through a reference while another is put in its place
  ['through another reference', 'V- W-', `${W}fn f_(v: inout V_, w: inout W_) -> int { w.v = V_ { x: 50, y: 60 }; v.x += 1; v.x }\nvar a_ = w_(1)\nprint(f_(&a_.v, &a_), a_)`],
  ['with what it is in', 'V- W-', `${W}fn f_(v: inout V_, w: inout W_) -> int { w = w_(60); v.x += 1; v.x }\nvar a_ = w_(1)\nprint(f_(&a_.v, &a_), a_)`],
  ['the global itself', 'V-', `${P}var g_ = V_ { x: 1, y: 2 }\nfn f_(v: inout V_) -> int { g_ = V_ { x: 50, y: 60 }; v.x += 1; v.x }\nfn h_(v: inout V_) -> int { f_(&v) }\nprint(f_(&g_), g_)\nprint(h_(&g_), g_)`],
  ['in the list, by a function further on', 'V-', `${P}fn set_(xs: [V_]) { try { xs[0] = V_ { x: 50, y: 60 } } else { } }\nfn f_(v: inout V_, xs: [V_]) -> int { set_(xs); v.x += 1; v.x }\nlet xs_ = [V_ { x: 1, y: 2 }, V_ { x: 3, y: 4 }]\nprint(f_(&xs_[0], xs_) or -1, xs_)`],
  ['the list grows', 'V-', `${P}fn f_(v: inout V_, xs: [V_]) -> int { for i in 0..40 { push(xs, V_ { x: i, y: i }) }; v.x += 100; v.x }\nlet xs_ = [V_ { x: 1, y: 2 }, V_ { x: 3, y: 4 }]\nprint(f_(&xs_[1], xs_) or -1, xs_)`],
  ['the list shrinks, and another comes in its place', 'V-', `${P}fn f_(v: inout V_, xs: [V_]) -> int <fails> { let l = pop(xs); push(xs, V_ { x: 70, y: 70 }); v.x += 1; v.x + l.x }\nlet xs_ = [V_ { x: 1, y: 2 }, V_ { x: 3, y: 4 }]\nprint(f_(&xs_[1], xs_) or -1, xs_)`],
  ['in a loop over references', 'V-', `${P}fn f_(xs: [V_]) { for &v in xs { try { xs[0] = V_ { x: 9, y: 9 } } else { }; v.x += 1 } }\nlet xs_ = [V_ { x: 1, y: 2 }, V_ { x: 3, y: 4 }]\nf_(xs_)\nprint(xs_)`],
  ['in a loop over references to a list that grows', 'V-', `${P}fn f_(xs: [V_]) { for &v in xs { if len(xs) < 40 { push(xs, v) }; v.x += 1 } }\nlet xs_ = [V_ { x: 1, y: 2 }, V_ { x: 3, y: 4 }]\nf_(xs_)\nprint(xs_)`],
  // what a failure puts back
  ['parts of elements', 'V+ W+', `${W}let ws_ = [w_(1), w_(4)]\ntry { ws_[1].v.y = 60; ws_[0].b = true; ws_[1].n += 40; ws_[0].v = V_ { x: 20, y: 30 }; ws_[1].v.x *= 10; print(ws_); fail } else { print("undone") }\nprint(ws_)`],
  ['whole elements, in a list that moves afterwards', 'V+ W+', `${W}fn more_(ws: [W_], n: int) { for i in 0..n { push(ws, w_(i)) } }\nlet ws_ = [w_(1), w_(4), w_(6)]\ntry { ws_[1] = ws_[0]; ws_[0].v.y = 9; ws_[2] = w_(30); more_(ws_, 50); print(len(ws_), ws_[0], ws_[1]); fail } else { print("undone") }\nprint(ws_)`],
  ['what a loop over references changed, in a list that moves afterwards', 'V+ W+', `${W}fn more_(ws: [W_], n: int) { for i in 0..n { push(ws, w_(i)) } }\nfn f_(ws: [W_], n: int) -> int <fails> { for &w in ws { w.v.y = 9; w.n += 1; w.b = !w.b; if w.n > n { fail } }; for &w in ws { w = w_(w.n); w.v = V_ { x: 5, y: 6 } }; more_(ws, 60); if n < 100 { fail }; len(ws) }\nlet ws_ = [w_(1), w_(4), w_(6)]\nprint(f_(ws_, 5) or -1, ws_)\nprint(f_(ws_, 50) or -1, ws_)\nprint(f_(ws_, 100) or -1, ws_[0] or w_(0), ws_[2] or w_(0))\ntry { for &w in ws_ { w.v.x = 8; w.v.y = 9; w.b = true; w.n = 0 }; fail } else { }\nprint(ws_[0] or w_(0), ws_[1] or w_(0))`],
  ['a global', 'V+ W+', `${W}var g_ = w_(1)\nfn set_(n: int) { g_.v.y = 99; g_.b = !g_.b; if n > 0 { g_ = w_(n) }; g_.v = V_ { x: n, y: g_.n } }\ntry { set_(0); print(g_); fail } else { print("undone") }\nprint(g_)\ntry { set_(7); print(g_); fail } else { print("undone") }\nprint(g_)`],
  ['one that is handed over', 'V+ W+', `${W}fn f_(w: inout W_, n: int) -> int <fails> { w.n = 50; w.v.y = 60; w.b = !w.b; if n > 0 { fail }; if n < 0 { w = w_(9) }; w.n }\nfn own_(n: int) -> W_ { var w = w_(3); let r = f_(&w, n) or 7; w.n += r; w }\nlet ws_ = [w_(1), w_(4)]\nvar g_ = w_(8)\nprint(f_(&ws_[1], 1) or -1, ws_, f_(&g_, 1) or -1, g_, own_(1), own_(0), own_(-1))\ntry { print(f_(&ws_[1], 0), f_(&ws_[0], -1), f_(&g_, -1), ws_, g_); fail } else { print("undone") }\nprint(ws_, g_, f_(&g_, 0) or -1, g_)`],
  ['one that is handed on', 'V+ W+', `${W}fn in_(v: inout V_, n: int) -> int <fails> { v.x = 70; v = V_ { x: v.x + 1, y: 71 }; if n > 0 { fail }; v.y }\nfn f_(w: inout W_, n: int) -> int { w.n = 5; let r = in_(&w.v, n) or -7; w.b = r < 0; r }\nlet ws_ = [w_(1), w_(4)]\nprint(f_(&ws_[1], 1) or -1, ws_, f_(&ws_[0], 0) or -1, ws_)\ntry { print(f_(&ws_[1], 0), ws_); fail } else { print("undone", ws_) }`],
  ['inside a function it was handed to', 'V+', `${P}fn f_(v: inout V_, n: int) -> int { try { v.x = 9; v = V_ { x: 7, y: 8 }; if n > 0 { fail }; 1 } else { 0 } }\nvar g_ = V_ { x: 1, y: 2 }\nlet xs_ = [V_ { x: 3, y: 4 }]\nprint(f_(&g_, 1), g_, f_(&xs_[0], 1) or -1, xs_, f_(&g_, 0), g_, f_(&xs_[0], 0) or -1, xs_)`],
  ['written through the reference and by its own name', 'V+', `${P}let xs_ = [V_ { x: 3, y: 4 }]\nfn f_(v: inout V_, n: int) -> int { try { v.x = 9; xs_[0].x = 10; v.y = 11; xs_[0].y += 1; if n > 0 { fail }; v.x } else { v.x } }\nprint(f_(&xs_[0], 1) or -1, xs_, f_(&xs_[0], 0) or -1, xs_)`],
  ['what is past the end of a list', 'V+ W+', `${W}fn f_(ws: [W_], n: int) -> int <fails> { let a = pop(ws); let b = pop(ws); push(ws, w_(70)); push(ws, a); push(ws, b); ws[0].n = b.n; if n > 0 { fail }; a.n }\nlet ws_ = [w_(1), w_(4), w_(6)]\nprint(f_(ws_, 1) or -1, ws_, f_(ws_, 0) or -1, ws_)`],
  ['one in a box that is written over', 'V+ B-', `${B}fn f_(b: inout B_, n: int) -> int <fails> { b = b_(50); b.v.y = 5; if n > 0 { fail }; b.n }\nvar g_ = b_(1)\nprint(f_(&g_, 1) or -1, g_, f_(&g_, 0) or -1, g_)`],
  ['a box of its own', 'V+ B-', `${B}fn f_(n: int) -> B_ { var b = b_(n); try { b.n = 9; b.v.x = 8; b.v = V_ { x: b.v.x, y: 1 }; push(b.ks, 5); if n > 0 { fail } } else { }; b }\nprint(f_(1), f_(0))`],
  ['a box handed over', 'V+ B-', `${B}fn f_(b: inout B_, n: int) -> int { try { b.n = 9; b.v.x = 8; if n > 0 { fail }; 1 } else { 0 } }\nvar g_ = b_(1)\nlet bs_ = [b_(2)]\nprint(f_(&g_, 1), g_, f_(&bs_[0], 1) or -1, bs_, f_(&g_, 0), g_, f_(&bs_[0], 0) or -1, bs_)`],
  ['a box handed over, written over as a whole', 'V+ B-', `${B}fn f_(b: inout B_, n: int) -> int { try { b = b_(50); if n > 0 { fail }; 1 } else { 0 } }\nvar g_ = b_(1)\nlet bs_ = [b_(2)]\nprint(f_(&g_, 1), g_, f_(&bs_[0], 1) or -1, bs_, f_(&g_, 0), g_, f_(&bs_[0], 0) or -1, bs_)`],
  // loops that look at all the places first, and remember a list as a whole
  ['in loops by index', 'V+ W+', `${W}fn f_(ws: [W_], n: int) -> int <fails> { for i in 0..len(ws) { ws[i].v.x += i; ws[i].n = ws[i].v.y * 2; ws[i].b = !ws[i].b }; for i in 0..n { let w = ws[i]; ws[i] = W_ { n: i + w.v.x, v: ws[n - 1 - i].v, b: true } }; if n == 2 { fail }; n }\nlet ws_ = [w_(1), w_(4), w_(6), w_(9), w_(12)]\nprint(f_(ws_, 3) or -1, ws_)\nprint(f_(ws_, 99) or -1, ws_)\nprint(f_(ws_, 2) or -1, ws_)\nlet bs_ = array(300, w_(3))\nprint(f_(bs_, 200) or -1, bs_[7] or w_(0), bs_[199] or w_(0), bs_[299] or w_(0))\nprint(f_(bs_, 301) or -1, f_(bs_, 2) or -1, bs_[7] or w_(0), bs_[199] or w_(0), bs_[299] or w_(0))`],
  // kept alive for as long as it's used
  ['the list goes during the call', 'V+', `${P}fn new_(k: int) -> [V_] { [V_ { x: k, y: 2 }] }\nvar xs_ = new_(1)\nfn f_(v: inout V_) -> int { xs_ = []; let ys = [V_ { x: 5, y: 5 }]; let zs = [V_ { x: 6, y: 6 }]; v.x += 1; v.x + v.y * 10 + len(ys) * 100 + len(zs) }\nprint(f_(&xs_[0]) or -1, xs_)`],
  ['the list goes before the call', 'V+', `${P}fn new_(k: int) -> [V_] { [V_ { x: k, y: 2 }] }\nvar xs_ = new_(1)\nfn other_() -> int { xs_ = [V_ { x: 7, y: 7 }, V_ { x: 8, y: 8 }]; 1000 }\nfn f_(v: inout V_, n: int) -> int { v.x += 1; v.x + v.y * 10 + n }\nprint(f_(&xs_[0], other_()) or -1, xs_)`],
  ['the box goes during the call', 'V+ B-', `${B}var g_ = b_(1)\nlet bs_ = [b_(2)]\nfn f_(v: inout V_) -> int { g_ = b_(50); let c = b_(60); try { bs_[0] = c } else { }; let d = b_(61); v.x += 1; v.x + v.y * 10 + d.n * 1000 }\nprint(f_(&g_.v), g_, f_(&bs_[0].v) or -1, bs_)`],
  ['what is in a field goes while it is used', 'V+ B-', `${B}fn f_(b: inout B_, ks: [int]) -> int { b.ks = [9]; let more = [7]; (ks[0] or -1) * 10 + len(more) }\nvar g_ = b_(1)\nprint(f_(&g_, g_.ks), g_)`],
  // the order in which things are done
  ['looked up when all is known', 'V+', `${P}fn longer_(xs: [V_], n: int) -> int { for i in 0..n { push(xs, V_ { x: i, y: i }) }; len(xs) }\nfn f_(v: inout V_, n: int) -> int { v.x += n; v.x }\nlet xs_ = [V_ { x: 1, y: 2 }]\nprint(f_(&xs_[0], longer_(xs_, 50)) or -1, xs_[0] or V_ { x: 0, y: 0 }, f_(&xs_[51], longer_(xs_, 1)) or -1, len(xs_), f_(&xs_[99], longer_(xs_, 1)) or -1, len(xs_))\ntry { xs_[1].x += longer_(xs_, 200); xs_[2].y = longer_(xs_, 400); xs_[0] = V_ { x: longer_(xs_, 800), y: xs_[1].x } } else { print("no") }\nprint(xs_[0] or V_ { x: 0, y: 0 }, xs_[1] or V_ { x: 0, y: 0 }, xs_[2] or V_ { x: 0, y: 0 }, len(xs_))`],
  ['a value from before it changed', 'V+ W+', `${W}fn up_(w: inout W_) -> int { w.n += 1; w.v.x += 10; w.n }\nfn two_(a: W_, n: int, b: W_) -> int { a.n * 100 + n * 10 + b.n + a.v.x + b.v.x }\nvar g_ = w_(1)\nlet ws_ = [w_(2)]\nprint(two_(g_, up_(&g_), g_), g_ == g_, two_(ws_[0], up_(&ws_[0]), ws_[0]) or -1, ws_)\nprint(g_, up_(&g_), g_, g_.v, g_ == ws_[0] or false)`],
  // lists of them
  ['lists that start empty, or have a 0 first', 'V+ W+', `${W}let es_: [W_] = []\nlet ws_ = [w_(1), w_(4)]\nprint(concat([], ws_), concat(es_, ws_), concat(ws_, es_), concat(es_, es_), array(3, V_ { x: 0, y: 5 }), array(2, V_ { x: 0, y: 0 }))\npush(es_, w_(2)); print(es_, concat(es_, ws_)); let fs_ = slice(ws_, 2, 2) or ws_\npush(fs_, w_(5)); push(fs_, w_(6)); print(fs_, fs_[1] or w_(0), [true, false, true], [true, false, true][2] or false)`],
  ['in enums, boxes and lists of lists', 'V+ W+ C-', `${W}enum E_ { None, One(w: W_, n: int), Two(a: V_, s: str, b: V_) }\nstruct C_ { e: E_, w: W_, ls: [[W_]], z: int }\nlet c_ = C_ { z: 5, ls: [[w_(1)], [], [w_(2), w_(3)]], w: w_(4), e: E_.Two(V_ { x: 1, y: 2 }, "t", V_ { x: 3, y: 4 }) }\nprint(c_, c_ == c_, c_.e == E_.Two(V_ { x: 1, y: 2 }, "t", V_ { x: 3, y: 4 }), c_.e == E_.Two(V_ { x: 1, y: 2 }, "t", V_ { x: 3, y: 5 }), E_.One(w_(1), 2) == E_.One(w_(1), 3))\nfn sum_(e: E_) -> int { match e { None => 0, One(w, n) => w.v.y * 10 + n, Two(a, s, b) => a.x + b.y * 100 + len(s) * 1000 } }\nprint(sum_(c_.e), sum_(E_.One(c_.w, 7)), sum_(E_.None), c_.ls[2][1].v or V_ { x: 0, y: 0 })`],
];

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'structs-')), exe = path.join(dir, 'x'), why = {}, stats = { calls: 0, bails: 0 }; let ran = 0, wrong = 0, long = 0, flat = 0, boxes = 0, inWeb = 0, onJs = 0, failed = 0, stopped = 0, left = 0;
  const TOO_LONG = new Error('too long');
  const run = async (src, o) => { const L = []; try { await S.run(src, { steps: 400000, out: (s) => { L.push(s); if (L.length > 4000) throw TOO_LONG; }, ...o, host: { wasmStats: o.wasm === false ? {} : stats, $tooLong() { throw TOO_LONG; } } }); } catch (e) { if (e === TOO_LONG) return null; L.push(e.message); } return L.join('\n').trim(); };
  const tell = (what, src, want, got) => {
    const x = want.split('\n'), y = got.split('\n'), i = x.findIndex((l, j) => l !== y[j]), file = `/tmp/structs_bad${wrong}.spr`; fs.writeFileSync(file, src);
    if (wrong++ < 3) console.log(`WRONG ${what}, ${ran > 0 ? `program ${ran}` : `case "${cases[+(/^---- (\d+)$/.exec(x.slice(0, i + 1).reverse().find((l) => /^---- \d+$/.test(l)) || '') || [0, 0])[1]].what}"`} (in ${file}), line ${i + 1}:\n  want ${x[i]}\n  got  ${y[i]}`);
  };
  const cases = CASES.map(([what, kept, code], i) => ({ what, kept: kept.replace(/\w+/g, (n) => n + i), src: `print("---- ${i}")\n` + code.replace(/\b([A-Za-z]\w*)_\b/g, `$1${i}`) }));
  // ran 0 and -1: the cases, side by side and in boxes
  for (ran = -2; ran < N;) {
    const p = ran < 0 ? { src: cases.map((k) => k.src).join('\n') } : program(); for (const k in p.why || {}) why[k] = (why[k] || 0) + p.why[k]; if (!p.src) { why[p.bad] = (why[p.bad] || 0) + 1; continue; }
    const js = await run(p.src, { wasm: false }); if (js === null) { if (++long > 3 * N + 9) break; continue; }
    ran++; failed += (js.match(/^(failed|undone)$/gm) || []).length; if (/integer overflow|contract|can't be/.test(js.split('\n').pop())) stopped++;
    const c = S.compile(p.src, { wasm: 'always' }); if (c.wasm.error) { wrong++; console.log(`WRONG: ${c.wasm.error}`); } inWeb += c.wasm.fns.length; onJs += c.wasm.skipped.length;
    for (const o of [{ wasm: 'always' }, {}]) { const got = await run(p.src, o); if (got !== null && got !== js) { tell(JSON.stringify(o), p.src, js, got); break; } }
    if (!native) continue;
    if (ran === -1) for (const k of cases) for (const w of k.kept.split(' ')) if (S.flatStructs(c.ast).has(w.slice(0, -1)) !== (w.slice(-1) === '+')) { wrong++; console.log(`WRONG: case \"${k.what}\": ${w.slice(0, -1)} is${w.slice(-1) === '+' ? "n't" : ''} kept side by side`); }
    S.boxStructs = ran % 4 === 0; const f = S.flatStructs ? S.flatStructs(c.ast).size : 0; if (!S.boxStructs) { flat += f; boxes += c.ast.structs.size - f; }
    const r = S.nativeReport(c.ast); S.boxStructs = false; if (!r.ok) { if (/printing any/.test(r.reason)) { left++; continue; } wrong++;      // ([] == [] has no type)
      console.log(`WRONG: not native: ${r.reason}`); fs.writeFileSync(`/tmp/structs_bad${wrong}.spr`, p.src); continue; }
    try { buildNative(S, r, exe, mem ? { portable: true, check: true } : {}); } catch (e) { tell('native doesn\'t build: ' + e.message.split('\n').slice(0, 3).join(' '), p.src, '-', ''); continue; }
    const x = mem ? cp.spawnSync('valgrind', ['-q', '--error-exitcode=9', '--leak-check=full', '--errors-for-leak-kinds=definite', exe], { encoding: 'utf8', timeout: 60000, maxBuffer: 1e9 }) : cp.spawnSync(exe, { encoding: 'utf8', timeout: 20000, maxBuffer: 1e9 });
    const got = (x.stdout.trim() + '\n' + x.stderr.trim()).trim(); if (got !== js) tell(`native${ran % 4 ? '' : ' with boxes'}${x.signal ? ` (${x.signal})` : ''}`, p.src, js, got);
  }
  fs.rmSync(dir, { recursive: true, force: true });
  if (process.env.SHOW) console.log(why);
  console.log(`structs: ${cases.length} cases and ${ran} programs (${long} went on for too long, ${stopped} stopped early), ${failed} failures caught, ${inWeb} functions in WebAssembly and ${onJs} not, ${flat} kinds of struct flat and ${boxes} in boxes, ${left} not native, ${wrong} wrong`);
  process.exit(wrong ? 1 : 0);
})();
