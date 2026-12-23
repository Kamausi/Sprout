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
    if (c.can) all.push(() => `${l.name}[${idx(c)}] = ${ex(t, c)}`, () => `let ${name('q')} = pop(${l.name})`);
  }
  if (deep) {
    all.push(() => `try ${block(down({ can: true }), 1 + rnd(3))} else ${block(down(), 1)}`, () => `try { ${st(down({ can: true }))}; if ${ex('bool', c, 1)} { fail } } else ${block(down(), 1)}`);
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
  let tries = 0;
  for (let k = 0; k < 9 && tries < 60; tries++) {
    const f = { name: `f${k}`, params: [], ret: often(75) ? pick([...structs.keys(), 'int', 'int', 'float', ...[...structs.keys()].map((s) => `[${s}]`)]) : null, fails: often(30), own: often(65) }, prints = !f.own && often(30), arena = !f.own && often(10);
    const vars = f.own ? [{ name: 'seen', type: 'int', set: true }] : [...none.vars.filter(() => often(40))];
    for (let i = 0; i < 1 + rnd(3); i++) { const s = pick([...structs.keys()]), kind = rnd(5), p = { name: `p${i}`, type: kind < 2 ? s : kind < 4 ? `[${s}]` : pick(['int', 'float', ...enums.keys()]), inout: kind === 0 }; f.params.push(p); vars.push({ name: p.name, type: p.type, part: p.inout, ref: p.inout }); }
    const c = { vars, can: f.fails, own: f.own, deep: 0, loops: 0, prints }, body = f.own ? ['var seen = 0'] : []; for (let i = 0; i < 2 + rnd(4); i++) body.push(st(c));
    if (f.ret) body.push(`return ${ex(f.ret, c)}`); else if (f.own) { const p = f.params.find((x) => x.inout), l = p && paths(p.type, 'int'); if (l && l.length) body.push(`${p.name}${l[0]} = seen`); }
    const code = `fn ${f.name}(${f.params.map((p) => `${p.name}: ${p.inout ? 'inout ' : ''}${p.type}`).join(', ')})${f.ret ? ` -> ${f.ret}` : ''}${f.fails ? ' <fails>' : ''} {\n  ${arena ? `arena { ${body.slice(0, -1).join('; ')} }\n  ${body[body.length - 1]}` : body.join('\n  ')}\n}`;
    const errs = ok(head() + '\n' + code); if (errs.length) { why[errs[0].message] = (why[errs[0].message] || 0) + 1; continue; }
    lines.push(code); fns.push(f); k++;
  }
  const show = `print(${none.vars.map((v) => v.name).join(', ')})`; lines.push(show);
  for (let i = 0; i < 26; i++) {
    const c = { ...none, can: true, vars: [...none.vars] }, f = pick(fns), code = often(70) && f ? call(c, f, 2) : null, line = !code ? `try { ${st(c)}; ${often(50) ? `print(${ex(someType(), c)}, ${ex(someType(), c)}, ${ex('bool', c)})` : st(c)} } else { print("undone") }` : f.ret ? `try { print(${ex(someType(), c, 1)}, ${code}, ${ex(someType(), c, 1)}) } else { print("failed") }` : `try { ${code}; if ${ex('bool', c, 1)} { fail } } else { print("failed") }`;
    const errs = ok(head() + '\n' + line); if (errs.length) { why[errs[0].message] = (why[errs[0].message] || 0) + 1; continue; }
    lines.push(line, show);
  }
  return { src: head(), why };
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'structs-')), exe = path.join(dir, 'x'), why = {}, stats = { calls: 0, bails: 0 }; let ran = 0, wrong = 0, long = 0, flat = 0, boxes = 0, inWeb = 0, onJs = 0, failed = 0, stopped = 0, left = 0;
  const TOO_LONG = new Error('too long');
  const run = async (src, o) => { const L = []; try { await S.run(src, { steps: 400000, out: (s) => { L.push(s); if (L.length > 4000) throw TOO_LONG; }, ...o, host: { wasmStats: o.wasm === false ? {} : stats, $tooLong() { throw TOO_LONG; } } }); } catch (e) { if (e === TOO_LONG) return null; L.push(e.message); } return L.join('\n').trim(); };
  const tell = (what, src, want, got) => {
    const x = want.split('\n'), y = got.split('\n'), i = x.findIndex((l, j) => l !== y[j]), file = `/tmp/structs_bad${wrong}.sp`; fs.writeFileSync(file, src);
    if (wrong++ < 3) console.log(`WRONG ${what}, program ${ran} (in ${file}), line ${i + 1}:\n  want ${x[i]}\n  got  ${y[i]}`);
  };
  while (ran + long < N) {
    const p = program(); for (const k in p.why || {}) why[k] = (why[k] || 0) + p.why[k]; if (!p.src) { why[p.bad] = (why[p.bad] || 0) + 1; continue; }
    const js = await run(p.src, { wasm: false }); if (js === null) { long++; continue; }
    ran++; failed += (js.match(/^(failed|undone)$/gm) || []).length; if (/integer overflow|contract|can't be/.test(js.split('\n').pop())) stopped++;
    const c = S.compile(p.src, { wasm: 'always' }); if (c.wasm.error) { wrong++; console.log(`WRONG: ${c.wasm.error}`); } inWeb += c.wasm.fns.length; onJs += c.wasm.skipped.length;
    for (const o of [{ wasm: 'always' }, {}]) { const got = await run(p.src, o); if (got !== null && got !== js) { tell(JSON.stringify(o), p.src, js, got); break; } }
    if (!native) continue;
    S.boxStructs = ran % 4 === 0; const f = S.flatStructs ? S.flatStructs(c.ast).size : 0; if (!S.boxStructs) { flat += f; boxes += structs.size - f; }
    const r = S.nativeReport(c.ast); S.boxStructs = false; if (!r.ok) { if (/printing any/.test(r.reason)) { left++; continue; } wrong++;      // ([] == [] has no type)
      console.log(`WRONG: not native: ${r.reason}`); fs.writeFileSync(`/tmp/structs_bad${wrong}.sp`, p.src); continue; }
    try { buildNative(S, r, exe, mem ? { portable: true, check: true } : {}); } catch (e) { tell('native doesn\'t build: ' + e.message.split('\n').slice(0, 3).join(' '), p.src, '-', ''); continue; }
    const x = mem ? cp.spawnSync('valgrind', ['-q', '--error-exitcode=9', '--leak-check=full', '--errors-for-leak-kinds=definite', exe], { encoding: 'utf8', timeout: 60000, maxBuffer: 1e9 }) : cp.spawnSync(exe, { encoding: 'utf8', timeout: 20000, maxBuffer: 1e9 });
    const got = (x.stdout.trim() + '\n' + x.stderr.trim()).trim(); if (got !== js) tell(`native${ran % 4 ? '' : ' with boxes'}${x.signal ? ` (${x.signal})` : ''}`, p.src, js, got);
  }
  fs.rmSync(dir, { recursive: true, force: true });
  if (process.env.SHOW) console.log(why);
  console.log(`structs: ${ran} programs (${long} went on for too long, ${stopped} stopped early), ${failed} failures caught, ${inWeb} functions in WebAssembly and ${onJs} not, ${flat} kinds of struct flat and ${boxes} in boxes, ${left} not native, ${wrong} wrong`);
  process.exit(wrong ? 1 : 0);
})();
