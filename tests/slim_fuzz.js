// Tests slim.js, which makes finished WebAssembly functions shorter: random functions have to do exactly the same afterwards.
//   node tests/slim_fuzz.js [rounds] [seed]     (40 functions a round; 0 rounds: only the cases, one for each rule, with what has to come out)
//   SPROUT=folder tests the compiler in another folder; SHOW=1 shows the first function that goes wrong, before and after
// A function may call another one, write to memory and to a variable outside it; all of that has to be the same too, and so does stopping with an error.
'use strict';
const path = require('path'), S = require(path.join(process.env.SPROUT || path.join(__dirname, '..'), 'src', 'load.js'));
const rounds = process.argv[2] === undefined ? 150 : +process.argv[2], seed0 = +(process.argv[3] || 1);
const I32 = 0x7f, I64 = 0x7e, F64 = 0x7c, V128 = 0x7b, NAME = { [I32]: 'i32', [I64]: 'i64', [F64]: 'f64', [V128]: 'v128' }, TYPE = 2 ** 20, HELP = 0;   // HELP: the number of the function that all may call
const uleb = (n) => { const o = []; do { let b = n & 127; n = Math.floor(n / 128); if (n) b |= 128; o.push(b); } while (n); return o; };
const sleb = (v) => { let n = BigInt(v); const o = []; for (;;) { const b = Number(n & 127n); n >>= 7n; if ((n === 0n && !(b & 64)) || (n === -1n && b & 64)) { o.push(b); return o; } o.push(b | 128); } };
const f64 = (x) => [...new Uint8Array(new Float64Array([x]).buffer)], str = (s) => [s.length, ...Buffer.from(s)], vec = (l) => [...uleb(l.length), ...l.flat()], section = (id, b) => [id, ...uleb(b.length), ...b];

// ---- a module with these functions: { name, params, results, code }. Types a function mentions stand in `types`, by their number from TYPE on
const kinds = [], kindOf = (params, results) => { const k = JSON.stringify([params, results]); let i = kinds.indexOf(k); if (i < 0) i = kinds.push(k) - 1; return i; };
const FUEL = 0, NOTE = 1;      // variables outside: how many rounds loops may still do, and one to write to
function moduleOf(fns) {
  const own = fns.map((f) => kindOf(f.params, f.results)), help = kindOf([I32], [I32]), code = (c) => { const o = []; for (const b of c) if (b < 0) o.push(0x10, ...uleb(-1 - b)); else if (b >= TYPE) o.push(...sleb(b - TYPE)); else o.push(b); return [...uleb(o.length), ...o]; };
  // it notes that it was called, and hands back something else than it got
  const helper = [0, 0x23, NOTE, 0x41, 31, 0x6c, 0x20, 0, 0x6a, 0x24, NOTE, 0x20, 0, 0x41, 3, 0x6c, 0x41, 1, 0x6a, 0x0b];
  return new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, ...section(1, vec(kinds.map((k) => { const [p, r] = JSON.parse(k); return [0x60, ...vec(p.map((t) => [t])), ...vec(r.map((t) => [t]))]; }))), ...section(3, vec([help, ...own].map((k) => uleb(k)))),
    ...section(5, vec([[0, 1]])), ...section(6, vec([[I32, 1, 0x41, 0, 0x0b], [I32, 1, 0x41, 0, 0x0b]])),
    ...section(7, vec([[...str('mem'), 2, 0], [...str('fuel'), 3, FUEL], [...str('note'), 3, NOTE], ...fns.map((f, i) => [...str(f.name), 0, ...uleb(i + 1)])])), ...section(10, vec([code(helper), ...fns.map((f) => code(f.code))]))]);
}

// ---- as text, for the cases and for showing: `f64; get 0; set 1; ...`: the types of the variables, then the instructions
const OPS = { unreachable: 0, nop: 1, block: 2, loop: 3, if: 4, else: 5, end: 0x0b, br: 0x0c, br_if: 0x0d, br_table: 0x0e, return: 0x0f, drop: 0x1a, select: 0x1b, get: 0x20, set: 0x21, tee: 0x22, gget: 0x23, gset: 0x24, i32: 0x41, i64: 0x42, f64: 0x44, load: 0x28, store: 0x36, eqz: 0x45, lt: 0x48, add: 0x6a, sub: 0x6b, and: 0x71, mul: 0x6c, wrap: 0xa7, extend: 0xac, 'f64.add': 0xa0, 'f64.mul': 0xa2, 'f64.lt': 0x63, 'i64.add': 0x7c, 'i64.mul': 0x7e, 'f64.convert': 0xb7, 'i64.lt': 0x53, trunc: 'fc6', div: 0x6d, 'i32.trunc': 0xab, 'f64.load': 0x2b, 'f64.store': 0x39, splat: 'fd20', lane: 'fd33', 'v.add': 'fd240', call: -1 };
const byName = Object.fromEntries(Object.entries(OPS).map(([k, v]) => [v, k])), typeByName = Object.fromEntries(Object.entries(NAME).map(([k, v]) => [v, +k]));
function assemble(text) {
  const [vars, ...ops] = text.split(';').map((s) => s.trim()), types = vars ? vars.split(' ').map((t) => typeByName[t]) : [], out = [...vec(types.map((t) => [1, t]))];
  for (const o of ops) {
    const [name, ...a] = o.split(' '), c = OPS[name]; if (c === undefined) throw new Error('no such instruction: ' + o);
    if (name === 'call') out.push(-1 - HELP); else if (typeof c === 'string') { out.push(parseInt(c.slice(0, 2), 16), ...uleb(+c.slice(2)), ...a.map(Number)); } else {
      out.push(c); if (['block', 'loop', 'if'].includes(name)) out.push(a[0] ? typeByName[a[0]] : 0x40); else if (name === 'br_table') out.push(...uleb(a.length - 1), ...a.flatMap((x) => uleb(+x))); else if (name === 'i32' || name === 'i64') out.push(...sleb(a[0])); else if (name === 'f64') out.push(...f64(+a[0])); else if (name === 'load' || name === 'store' || name.startsWith('f64.') && /load|store/.test(name)) out.push(name.startsWith('f64') ? 3 : 2, ...uleb(+(a[0] || 0))); else if (a.length) out.push(...uleb(+a[0]));
    }
  }
  return out;
}
function show(code) {
  let p = 0; const num = () => { let r = 0, m = 1, b; do { b = code[p++]; r += (b & 127) * m; m *= 128; } while (b & 128); return r; }, big = () => { let r = 0n, k = 0n, b; do { b = code[p++]; r |= BigInt(b & 127) << k; k += 7n; } while (b & 128); return b & 64 ? r - (1n << k) : r; };
  const vars = [], out = []; for (let g = num(); g > 0; g--) { const n = num(), t = code[p++]; for (let k = 0; k < n; k++) vars.push(NAME[t]); }
  while (p < code.length) {
    const c = code[p++]; if (c < 0) { out.push('call'); continue; } if (c === 0xfc || c === 0xfd) { const k = num(), nm = byName[c.toString(16) + k] || c.toString(16) + k; if (c === 0xfd && k === 12) { p += 16; out.push('v.const'); } else out.push(k === 33 ? nm + ' ' + code[p++] : nm); continue; }
    const nm = byName[c] || '0x' + c.toString(16);
    if (c >= 2 && c <= 4) { const t = code[p++]; out.push(t === 0x40 ? nm : `${nm} ${NAME[t] || 'type'}`); } else if (nm === 'br_table') { const l = []; for (let n = num() + 1; n > 0; n--) l.push(num()); out.push(nm + ' ' + l.join(' ')); } else if (nm === 'i32' || nm === 'i64') out.push(`${nm} ${big()}`); else if (nm === 'f64') { out.push('f64 ' + new Float64Array(new Uint8Array(code.slice(p, p + 8)).buffer)[0]); p += 8; }
    else if (c >= 0x28 && c <= 0x3e) { num(); const a = num(); out.push(a ? `${nm} ${a}` : nm); } else if (['br', 'br_if', 'get', 'set', 'tee', 'gget', 'gset'].includes(nm)) out.push(`${nm} ${num()}`); else out.push(nm);
  }
  return `${vars.join(' ')}; ${out.join('; ')}`;
}

// ---- running a function, before and after
const texts = (v) => JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? x + 'n' : typeof x === 'number' && (x !== x || Object.is(x, -0)) ? (x !== x ? 'NaN' : '-0') : x));
function run(inst, name, args) {
  const { mem, fuel, note } = inst.exports, m = new Uint8Array(mem.buffer, 0, 256); for (let i = 0; i < 256; i++) m[i] = i * 7; fuel.value = 60; note.value = 1; let r; try { r = inst.exports[name](...args); } catch (e) { if (!(e instanceof WebAssembly.RuntimeError)) throw e; r = 'stopped: ' + e.message; }
  return texts([r === undefined ? null : r, note.value, fuel.value, Buffer.from(m).toString('base64')]);
}
let wrong = 0, ran = 0, before = 0, after = 0; const say = (s) => { wrong++; if (wrong < 7) console.log(s); };
const ARGS = { [I32]: [0, 1, -5, 7, 2147483647], [I64]: [0n, 3n, -9n, 1n << 40n], [F64]: [0, 1.5, -2.25, NaN, 1e300] };
function compare(fns, label) {
  const thin = fns.map((f) => ({ ...f, code: S.slim(f.code, f.params) })), a = moduleOf(fns), b = moduleOf(thin);
  if (!WebAssembly.validate(a)) { let why = ''; try { new WebAssembly.Module(a); } catch (e) { why = e.message; } throw new Error(`${label}: the tester wrote something invalid: ${why}`); }
  let bad = null; try { bad = new WebAssembly.Module(b); } catch (e) { const k = +(/function #(\d+)/.exec(e.message) || [])[1] - 1, f = fns[k]; say(`${label}: what came out isn't valid: ${e.message}${process.env.SHOW && f ? `\n  before: ${show(f.code)}\n  after:  ${show(thin[k].code)}` : ''}`); return; }
  const x = new WebAssembly.Instance(new WebAssembly.Module(a)), y = new WebAssembly.Instance(bad);
  fns.forEach((f, i) => {
    before += f.code.length; after += thin[i].code.length; if (thin[i].code.length > f.code.length) say(`${label}, ${f.name}: it got longer: ${f.code.length} -> ${thin[i].code.length}`);
    for (let k = 0; k < 6; k++) { const args = f.params.map((t, j) => ARGS[t][(k * (j + 2) + j) % ARGS[t].length]), p = run(x, f.name, args), q = run(y, f.name, args); ran++; if (p !== q) { say(`${label}, ${f.name}(${args.join(', ')}): ${p.slice(0, 90)} became ${q.slice(0, 90)}${process.env.SHOW ? `\n  before: ${show(f.code)}\n  after:  ${show(thin[i].code)}` : ''}`); return; } }
  });
}

// ---- the cases: what goes in, what has to come out
const CASES = [
  ['into a variable and out again', [I32], [I32], 'i32; get 0; i32 1; add; set 1; get 1; end', '; get 0; i32 1; add; end'],
  ['it is still needed', [I32], [I32], 'i32; get 0; i32 1; add; set 1; get 1; get 1; mul; end', '; get 0; i32 1; add; tee 0; get 0; mul; end'],
  ['put in, but never looked at', [I32], [I32], 'i32 i32; get 0; set 1; i32 7; set 2; get 0; end', '; get 0; end'],
  ['worked out for nothing: it may still do something', [I32], [I32], 'i32; get 0; call; set 1; get 0; end', '; get 0; call; drop; get 0; end'],
  ['tee for nothing', [I32], [I32], 'i32; get 0; tee 1; i32 2; add; end', '; get 0; i32 2; add; end'],
  ['a copy shares the place of the first', [I32], [I32], 'i32; get 0; set 1; get 1; get 0; add; end', '; get 0; get 0; add; end'],
  ['a copy that changes has its own', [I32], [I32], 'i32; get 0; set 1; get 1; i32 1; add; set 1; get 1; get 1; mul; get 0; add; end', 'i32; get 0; i32 1; add; tee 1; get 1; mul; get 0; add; end'],
  ['the first changes while the copy is needed', [I32], [I32], 'i32; get 0; set 1; get 0; i32 1; add; set 0; get 1; get 0; mul; end', 'i32; get 0; set 1; get 0; i32 1; add; set 0; get 1; get 0; mul; end'],
  ['one after the other: one place', [I32], [I32], 'i32 i32; get 0; i32 3; mul; set 1; get 1; get 1; add; set 2; get 2; get 2; mul; end', '; get 0; i32 3; mul; tee 0; get 0; add; tee 0; get 0; mul; end'],
  ['another type has another place', [I32], [F64], 'i32 f64; get 0; i32 3; mul; set 1; get 1; get 1; add; f64.convert; set 2; get 2; get 2; f64.mul; end', 'f64; get 0; i32 3; mul; tee 0; get 0; add; f64.convert; tee 1; get 1; f64.mul; end'],
  ['what nobody put anything into is 0: not in the place of a parameter', [I32, I32], [I32], 'i32; get 0; drop; loop; get 2; get 1; add; set 2; gget 0; i32 1; sub; gset 0; i32 0; gget 0; lt; br_if 0; end; get 2; end', 'i32; loop; get 2; get 1; add; set 2; gget 0; i32 1; sub; gset 0; i32 0; gget 0; lt; br_if 0; end; get 2; end'],
  ['round and round: what the next round needs', [I32], [I32], 'i32 i32; i32 5; set 1; loop; get 1; get 0; mul; set 2; get 2; i32 1; add; set 1; gget 0; i32 1; sub; gset 0; i32 0; gget 0; lt; br_if 0; end; get 1; get 2; add; end', null, 2],
  ['if and leave', [I32], [I32], '; block; get 0; if; br 1; end; get 0; call; drop; end; get 0; end', '; block; get 0; br_if 0; get 0; call; drop; end; get 0; end'],
  ['if and leave the function', [I32], [], '; get 0; if; br 1; end; get 0; call; drop; end', '; get 0; br_if 0; get 0; call; drop; end'],
  ['if that leaves only itself', [I32], [I32], '; get 0; if; br 0; end; get 0; end', '; get 0; if; br 0; end; get 0; end'],
  ['if with something to work out: no', [I32], [I32], '; block; get 0; if i32; br 1; else; i32 4; end; gset 1; end; get 0; end', '; block; get 0; if i32; br 1; else; i32 4; end; gset 1; end; get 0; end'],
  ['a block that nothing leaves', [I32], [I32], '; block; block; get 0; br_if 1; end; i32 1; gset 1; end; get 0; end', '; block; get 0; br_if 0; i32 1; gset 1; end; get 0; end'],
  ['a loop that never goes round', [I32], [I32], '; loop; get 0; gset 1; end; get 0; end', '; get 0; gset 1; get 0; end'],
  ['a choice of ways out', [I32], [I32], '; block; block; block; block; get 0; br_table 0 1 3; end; i32 1; gset 1; end; i32 2; gset 1; end; end; get 0; end', '; block; block; block; get 0; br_table 0 1 2; end; i32 1; gset 1; end; i32 2; gset 1; end; get 0; end'],
  ['needed on the third way out only', [I32], [I32], 'i32 i32; get 0; call; set 1; block; block; block; get 0; br_table 0 1 2; end; i32 5; return; end; i32 5; set 2; get 2; get 2; mul; return; end; get 1; get 1; add; end', null, 2],
  ['two that are needed at once', [I32], [I32], 'i32 i32; get 0; call; set 1; get 0; call; set 2; get 1; get 2; mul; get 0; add; end', 'i32; get 0; call; set 1; get 0; call; set 2; get 1; get 2; mul; get 0; add; end', 'i32 i32; get 0; call; set 1; get 0; call; set 2; get 1; get 2; mul; get 0; add; end'],
  ['needed on one of two ways', [I32], [I32], 'i32 i32; get 0; call; set 1; i32 9; set 2; get 0; if; get 2; set 1; end; get 1; end', null, 2],
  ['after the end of a way nobody goes', [I32], [I32], 'i32; get 0; return; get 0; set 1; get 1; end', null, 0],
  ['one number of a struct', [I32], [I32], 'i32 i32 i32 i32; get 0; i32 252; and; tee 1; load; get 1; load 4; get 1; load 8; set 4; set 3; set 2; get 3; end', '; get 0; i32 252; and; load 4; end'],
  ['two of them', [I32], [I32], 'i32 i32 i32 i32; get 0; i32 252; and; tee 1; load; get 1; load 4; get 1; load 8; set 4; drop; set 2; get 2; get 4; add; end', '; get 0; i32 252; and; tee 0; load; get 0; load 8; add; end'],
  ['a sum for nothing', [I32], [I32], '; get 0; i32 3; mul; i32 1; add; drop; get 0; end', '; get 0; end'],
  ['a sum for nothing, with a call in it', [I32], [I32], '; get 0; call; i32 3; mul; drop; get 0; end', '; get 0; call; drop; get 0; end'],
  ['one of two for nothing, with calls in it', [I32], [I32], '; get 0; call; get 0; call; get 0; select; drop; get 0; end', '; get 0; call; get 0; call; drop; drop; get 0; end'],
  ['what can stop the program stays', [I32], [I32], '; i32 7; get 0; div; drop; get 0; end', '; i32 7; get 0; div; drop; get 0; end'],
  ['a float that is cut off can stop it too', [F64], [], '; get 0; i32.trunc; drop; end', '; get 0; i32.trunc; drop; end'],
  ['but not the address of a text in a list', [I32], [I32], 'i32; i32 0; f64 3; f64.store; i32 0; f64.load; i32.trunc; set 1; get 0; end', '; i32 0; f64 3; f64.store; get 0; end'],
  ['under something that stays', [I32], [I32], '; get 0; i32 2; mul; get 0; i32 7; add; gset 1; drop; get 0; end', '; get 0; i32 7; add; gset 1; get 0; end'],
  ['under a call', [I32], [I32], '; get 0; i32 2; mul; get 0; call; gset 1; drop; get 0; end', null, 0],
  ['needed in a variable, but not where it lies', [I32], [I32], 'i32; get 0; i32 1; add; tee 1; i32 5; mul; drop; get 1; get 1; mul; end', '; get 0; i32 1; add; tee 0; get 0; mul; end'],
  ['a chain of what nobody needs', [I32], [I32], 'i32 i32 i32; get 0; i32 1; add; set 1; get 1; i32 2; mul; set 2; get 2; get 1; sub; set 3; get 0; end', '; get 0; end'],
  ['writing to memory stays, with what it writes', [I32], [I32], 'i32; get 0; i32 252; and; get 0; i32 3; mul; store; get 0; i32 252; and; load; set 1; get 0; end', '; get 0; i32 252; and; get 0; i32 3; mul; store; get 0; end'],
  ['behind a way out', [I32], [I32], '; get 0; return; add; drop; get 0; end', null, 0],
  ['into itself', [I32], [I32], 'i32; get 0; call; set 1; get 1; set 1; get 1; get 1; add; end', null, 0],
];
function cases() {
  for (const [name, params, results, from, to, most, holds] of CASES) {
    const code = assemble(from), f = { name: 'f', params, results, code }, out = show(S.slim(code, params)); if (show(code) !== from) say(`${name}: the tester doesn't write what it reads: ${show(code)}`);
    compare([f], name); const alone = (t) => typeof t === 'string' && out === t.replace(/^;/, ';'); if (typeof to === 'string' && !alone(to) && !alone(most)) say(`${name}:\n  ${from}\n  came out as\n  ${out}\n  and not as\n  ${typeof most === 'string' ? most : to}`);
    if (typeof most === 'number' && out.split(';')[0].split(' ').filter(Boolean).length > most) say(`${name}: more than ${most} variables: ${out}`); if (holds && !out.includes(holds)) say(`${name}: no ${holds} any more: ${out}`);
  }
}

// ---- random functions
function random(seed) {
  let s = (seed * 2654435761) >>> 0 || 1; const next = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; }; for (let i = 0; i < 5; i++) next();
  const r = (n) => next() % n, pick = (l) => l[r(l.length)], TYPES = [I32, I32, I32, I64, F64, V128];
  const one = (name) => {
    const params = Array.from({ length: r(4) }, () => pick([I32, I32, I64, F64])), results = Array.from({ length: pick([0, 1, 1, 1, 2]) }, () => pick([I32, I64, F64])), vars = Array.from({ length: pick([2, 5, 9, 40]) }, () => pick(TYPES)), all = [...params, ...vars], out = [], labels = [];
    const few = r(3) === 0 ? null : all.map((_, i) => i).filter(() => r(3) > 0), of = (t) => { let l = all.map((x, i) => i).filter((i) => all[i] === t); const m = few && l.filter((i) => few.includes(i)); if (m && m.length) l = m; return l.length ? pick(l) : -1; };      // most functions use only some of their variables
    const op = (...b) => out.push(...b), number = (t) => { if (t === I32) op(0x41, ...sleb(pick([0, 1, 2, -1, 5, 77, 300]))); else if (t === I64) op(0x42, ...sleb(pick([0, 1, -3, 9, 5000000000]))); else if (t === F64) op(0x44, ...f64(pick([0, 1, -2.5, 0.125]))); else { op(0x44, ...f64(pick([0, 3, -1.5]))); op(0xfd, 20); } };
    const spend = () => op(0x23, FUEL, 0x41, 1, 0x6b, 0x24, FUEL), left = () => op(0x41, 0, 0x23, FUEL, 0x48);      // 0 < fuel
    const sum = (t) => { if (t === I32) op(pick([0x6a, 0x6b, 0x6c, 0x71, 0x72, 0x73, 0x48, 0x46])); else if (t === I64) op(pick([0x7c, 0x7d, 0x7e, 0x83, 0x85])); else if (t === F64) op(pick([0xa0, 0xa1, 0xa2, 0xa4])); else op(0xfd, ...uleb(240)); };
    const turn = (t, d) => {      // from another type
      if (t === I32) { const f = pick([I64, F64]); value(f, d); if (f === I64) op(0xa7); else op(0xfc, 2); } else if (t === I64) { const f = pick([I32, F64]); value(f, d); if (f === I32) op(0xac); else op(0xfc, 6); } else if (t === F64) { const f = pick([I32, I64, V128]); value(f, d); if (f === I32) op(0xb7); else if (f === I64) op(0xb9); else op(0xfd, 33, r(2)); } else { value(F64, d); op(0xfd, 20); }
    };
    const inside = (kind, types, body) => { op(kind); if (types.length === 0) op(0x40); else if (types.length === 1) op(types[0]); else op(TYPE + kindOf([], types)); labels.push({ kind, types }); body(); labels.pop(); op(0x0b); };
    const value = (t, d) => {      // code that leaves one value of this type
      const x = of(t), w = d <= 0 ? r(4) : r(16);
      if (w < 3 && x >= 0) return op(0x20, ...uleb(x)); if (w === 3 || d <= 0) return number(t);
      if (w < 7) { value(t, d - 1); value(t, d - 1); return sum(t); } if (w === 7 && x >= 0) { value(t, d - 1); return op(0x22, ...uleb(x)); } if (w === 8 && x >= 0) { value(t, d - 1); op(0x21, ...uleb(x)); if (r(4) === 0) stmt(d - 1); return op(0x20, ...uleb(r(3) ? x : of(t))); }
      if (w === 9) return turn(t, d - 1); if (w === 10 && t !== V128) { value(t, d - 1); value(t, d - 1); value(I32, d - 1); return op(0x1b); } if (w === 11 && t === I32) { value(I32, d - 1); return op(-1 - HELP); } if (w === 12 && t === I32) { value(I32, d - 1); op(0x41, ...sleb(252)); op(0x71, 0x28, 2, 0); return; }
      if (w === 13) { op(...[]); value(I32, d - 1); op(0x04, t); labels.push({ kind: 0x04, types: [t] }); some(d - 1); value(t, d - 1); op(0x05); some(d - 1); value(t, d - 1); labels.pop(); return op(0x0b); }
      if (w === 14) return inside(0x02, [t], () => { some(d - 1); value(t, d - 1); if (r(2)) { value(I32, d - 1); op(0x0d, 0); } if (r(3) === 0) { op(0x1a); value(t, d - 1); } });
      number(t); if (x >= 0) { op(0x21, ...uleb(x)); op(0x20, ...uleb(x)); }
    };
    const away = (d) => {      // leaves a block, with whatever it hands on; a loop only while there's fuel
      const k = r(labels.length + 1), to = labels[labels.length - 1 - k], types = to ? (to.kind === 0x03 ? [] : to.types) : results; if (to && to.kind === 0x03) { spend(); left(); if (r(2)) op(0x0d, ...uleb(k)); else op(0x04, 0x40, 0x0c, ...uleb(k + 1), 0x0b); return; }
      if (types.length === 0 && r(3)) { value(I32, d - 1); if (r(2)) op(0x0d, ...uleb(k)); else op(0x04, 0x40, 0x0c, ...uleb(k + 1), 0x0b); return; }
      for (const t of types) value(t, d - 1); if (r(2)) { value(I32, d - 1); op(0x0d, ...uleb(k)); for (const _ of types) op(0x1a); return; }
      op(to || r(2) ? 0x0c : 0x0f, ...(to || out[out.length - 1] === 0x0c ? uleb(k) : [])); if (r(2)) some(d - 1);      // what stands behind that is never reached
    };
    const stmt = (d) => {
      const w = d <= 0 ? r(5) : r(17), t = pick(TYPES), x = of(t);
      if (w < 3 && x >= 0) { value(t, d - 1); return op(0x21, ...uleb(x)); } if (w === 3 && x >= 0) { const y = of(t); op(0x20, ...uleb(y)); return op(r(5) ? 0x21 : 0x22, ...uleb(x), ...(out.length && out[out.length - 1 - 0] === undefined ? [] : [])); }
      if (w < 5) { value(I32, d - 1); return op(0x24, NOTE); } if (w === 5) { value(t, d - 1); return op(0x1a); } if (w === 6) { value(I32, d - 1); op(0x41, ...sleb(252)); op(0x71); value(I32, d - 1); return op(0x36, 2, 0); }
      if (w === 6 + 1 && r(4) === 0) { const two = [pick([I32, F64]), pick([I32, I64])]; inside(0x02, two, () => { some(d - 1); if (r(2)) away(d - 1); value(two[0], d - 1); value(two[1], d - 1); if (r(2)) { value(I32, d - 1); op(0x0d, 0); } }); for (const u of [two[1], two[0]]) { const y = of(u); if (y >= 0) op(0x21, ...uleb(y)); else op(0x1a); } return; }
      if (w < 9) return inside(0x02, [], () => { some(d - 1); if (r(3)) away(d - 1); some(d - 2); });
      if (w < 11) return inside(0x03, [], () => { some(d - 1); spend(); left(); if (r(2)) { value(I32, d - 1); op(0x72); } if (0) op(0); left(); op(0x71); op(0x0d, 0); });
      if (w < 13) return void (value(I32, d - 1), op(0x04, 0x40), labels.push({ kind: 0x04, types: [] }), some(d - 1), r(2) && (op(0x05), some(d - 1)), labels.pop(), op(0x0b)); if (w < 15) return away(d - 1);
      if (w === 16 && r(3)) {      // several values at once, as when a struct is read: some of them are needed
        const many = Array.from({ length: 2 + r(5) }, () => pick(TYPES)), a = of(I32); if (a >= 0 && r(2)) { value(I32, d - 1); op(0x41, ...sleb(224)); op(0x71); op(0x21, ...uleb(a)); }
        for (const u of many) { if (a >= 0 && r(3)) { op(0x20, ...uleb(a)); op(0x41, ...sleb(224)); op(0x71); if (u === I32) op(0x28, 2, 4 * r(6)); else if (u === I64) op(0x29, 3, 8 * r(3)); else if (u === F64) op(0x2b, 3, 8 * r(3)); else op(0xfd, 0, 3, 8 * r(2)); } else value(u, d - 2); }
        for (const u of many.reverse()) { const y = of(u); if (y >= 0 && r(3) === 0) op(0x21, ...uleb(y)); else op(0x1a); if (r(5) === 0) stmt(d - 2); } return;
      }
      if (w === 15) return inside(0x02, [], () => { inside(0x02, [], () => { inside(0x02, [], () => { some(d - 1); value(I32, d - 1); op(0x41, 3, 0x71, 0x0e, ...vec([[r(3)], [r(3)], [r(3)]]), r(3)); }); some(d - 1); if (r(2)) away(d - 1); }); some(d - 1); });
      value(I32, d - 1); op(-1 - HELP); op(0x1a);
    };
    const some = (d) => { for (let k = r(4); k > 0; k--) stmt(d); };
    const body = 2 + r(6); for (let k = 0; k < body; k++) stmt(4); for (const t of results) value(t, 3); op(0x0b);
    return { name, params, results, code: [...vec(vars.map((t) => [1, t])), ...out] };
  };
  // (a `tee` where nothing takes the value would leave it lying there: only whole functions that are valid count)
  const fns = []; for (let i = 0, tries = 0; fns.length < 40 && tries < 200; tries++) { const f = one('f' + i); if (f.code.length < 6000 && WebAssembly.validate(moduleOf([f]))) { fns.push(f); i++; } } return fns;
}
cases(); const t0 = Date.now(); let done = 0; for (let k = 0; k < rounds; k++) { compare(random(seed0 * 1000003 + k), `seed ${seed0}, round ${k}`); done++; }
console.log(`${CASES.length} cases, ${done} rounds of 40 functions, ${ran} runs: ${wrong} wrong${done ? `; ${before} -> ${after} bytes, ${((Date.now() - t0) / 1000).toFixed(0)} s` : ''}`); process.exit(wrong ? 1 : 0);
