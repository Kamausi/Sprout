// How JavaScript puts things back when something fails (the notes in the runtime of src/jsgen.js), against a model that copies everything.
// Random changes to lists, structs, maps and variables, in failure contexts inside each other. When one fails, all has to be as it was when it
// began: what's in every list, which struct stands where, the order of a map's keys, and what loops over that map still have to go through.
// And while one goes on and on, the notes must not take more room than what they're about.
//   node tests/notes.js [rounds=400] [seed=1]
'use strict';
if (require.main !== module) { module.exports = { often: [...OFTEN(), OVER()] }; return; }
const S = require('../src/load.js'), rounds = +(process.argv[2] || 400); let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)];
// the runtime as it is, and one that throws notes away all the time, however few there are (also for NOTES=1 in stress.js)
// (and in the end, none may be left)
function OVER() { return ['Promise.all($tasks)).catch(', "Promise.all($tasks)).then(() => { if ($D || $S.length || $L.length || $K || $B || $E) throw new Error('something still counts as inside a try: ' + [$D, $S.length, $L.length, $K, $B, $E]); }).catch("]; }
function OFTEN() { return [['$N = 4096; const $L', '$N = 0; const $L'], ['$K = 0; $N = 4096; return; }', '$K = 0; $N = 0; return; }'], ['$N = ($B = $E = $M + $K) + 4096;', '$N = $B = $E = $M + $K;'], ['$N = $E + 4096; if', '$N = $E; if'], ['$N = ($E = $L.length + $K) + 4096; };', '$N = $E = $L.length + $K; };'],
  ['if (2 * since < own) {', 'if ($T % 5 === 0) {'], ['s.n > 3 && (x.$s !== undefined || 4 * s.n >= x.length)', 's.n > $T % 3']]; }
const make = (change) => {
  let text = S.JS_RUNTIME; for (const [a, b] of change) { if (text.split(a).length !== 2) throw new Error('not found once in the runtime: ' + a); text = text.replace(a, () => b); }
  return new Function('$out', '$host', '$fs', `${text}\nreturn { $new, $enter, $ok, $undo, $logs, $save, $lg, $lv, $set, $setf, $remove, $walk, $b, $L, whole: (x) => $L.some((y, i) => i >= $M && y === $Uall && $L[i + 1] === x), depth: () => $D, number: () => $TX, room: () => { let n = 0; for (let i = 0; i < $L.length; i += 4) if ($L[i] === $Uall) n += $size($L[i + 3]); return $L.length + n; }, FAIL: $FAIL };`)(() => {}, {}, { read: () => null });
};
const kinds = [['as it is', make([])], ['all the time', make(OFTEN())]];
let bad = 0, undone = 0, kept = 0, steps = 0, loops = 0, most = 0; const wrong = (at, what) => { if (bad++ < 5) console.log(`WRONG, ${at}: ${what}`); };

function round(R, at0) {
  const D = () => R.depth(), TX = () => R.number(), lists = [], structs = [], maps = [], vars = [], keys = new Map(); let names = 0, added = 0;
  // what a map should hold: its keys, in the order they were added, each with a number of its own (a key that went and came back has a new one)
  const set = (m, k, v) => { R.$set(m, k, v); const l = keys.get(m), e = l.find((e) => e[0] === k); if (e) e[1] = v; else l.push([k, v, ++added]); }, remove = (m, k) => { R.$remove(m, k); keys.set(m, keys.get(m).filter((e) => e[0] !== k)); };
  const struct = () => { const s = R.$new({ $s: 'P', id: names++, x: rnd(9), y: 0.5 }); structs.push(s); return s; };
  const value = (l) => (l.of === 'struct' ? struct() : l.of === 'bytes' ? rnd(256) : l.of === 'text' ? 't' + rnd(99) : rnd(1000));
  const list = (n) => { const of = pick(['int', 'int', 'struct', 'text', 'bytes']), l = { of }; const a = R.$new(of === 'bytes' ? new Uint8Array(n) : []); l.a = a; if (of !== 'bytes') for (let i = 0; i < n; i++) a.push(value(l)); lists.push(l); };
  const map = () => { const m = R.$new(new Map()); keys.set(m, []); for (let i = 0; i < rnd(9); i++) set(m, 'k' + rnd(12), rnd(100)); maps.push(m); };
  const variable = () => { const v = { now: rnd(9) }; v.cell = { $tx: TX(), set: (o) => { v.now = o; } }; vars.push(v); };
  for (let i = 0; i < 3; i++) list(rnd(12)); if (!rnd(4)) list(300 + rnd(900)); for (let i = 0; i < 2; i++) map(); for (let i = 0; i < 3; i++) variable(); for (let i = 0; i < 3; i++) struct();
  // everything there is, copied
  const made = (x) => x.$tx >= TX(), copy = () => ({ marks: [...lists.map((l) => l.a), ...structs, ...vars.map((v) => v.cell)].map((x) => [x, made(x)]), lists: lists.map((l) => [l, Array.from(l.a)]), structs: structs.map((s) => [s, s.x, s.y]), maps: maps.map((m) => [m, keys.get(m).map((e) => [...e])]), vars: vars.map((v) => [v, v.now]) });
  const same = (was) => {
    for (const [l, a] of was.lists) if (l.a.length !== a.length || a.some((x, i) => x !== l.a[i])) return `a list of ${l.of} is [${Array.from(l.a, (x) => (x && x.$s ? 'P' + x.id : x)).slice(0, 20)}], and was [${a.map((x) => (x && x.$s ? 'P' + x.id : x)).slice(0, 20)}]`;
    for (const [s, x, y] of was.structs) if (s.x !== x || s.y !== y) return `struct ${s.id} is ${s.x} ${s.y}, and was ${x} ${y}`;
    for (const [m, a] of was.maps) { keys.set(m, a); const x = JSON.stringify([...m]), y = JSON.stringify(a.map(([k, v]) => [k, v])); if (x !== y) return `a map is ${x}, and was ${y}`; }
    for (const [v, x] of was.vars) if (v.now !== x) return `a variable is ${v.now}, and was ${x}`;
    if (D() && was.marks.some(([x, m]) => made(x) !== m && !(made(x) && R.whole(x)))) return 'something counts as made in here and was not, or the other way round';
    return null;
  };
  const write = (a, i, v) => { if (D() && a.$tx !== TX()) R.$lg(a, i); a[i] = v; };       // (as the code of a program does it)
  const change = () => {
    steps++; const l = pick(lists), a = l.a, m = pick(maps), k = 'k' + rnd(12);
    pick([() => { if (a.length) write(a, rnd(a.length), value(l)); }, () => { if (a.length) write(a, rnd(a.length), value(l)); }, () => { if (a.length) R.$set(a, rnd(a.length), value(l)); }, () => { if (l.of !== 'bytes') R.$b.push(a, value(l)); }, () => { if (l.of !== 'bytes' && a.length) R.$b.pop(a); },
      () => { if (l.of === 'int' || l.of === 'text') { R.$b.sort(a); if (D() && !(a.$tx >= TX())) wrong(at0, 'a list that was just remembered whole would get notes'); } }, () => { for (let i = 0; i < a.length; i++) write(a, i, value(l)); },
      () => { if (l.of === 'bytes' && lists.length < 16) { const i = rnd(a.length + 1), j = i + rnd(a.length - i + 1); lists.push({ of: 'bytes', a: R.$b.slice(a, i, j) }); } },       // (a window on the same bytes)
      () => { if (R.$logs(a)) R.$save(a); for (let i = 0; i < a.length; i++) a[i] = value(l); },           // (what WebAssembly changed)
      () => R.$setf(pick(structs), pick(['x', 'y']), rnd(1000)), () => R.$setf(pick(structs), 'x', rnd(1000)), () => { const s = pick(structs); for (let i = 0; i < 5; i++) R.$setf(s, pick(['x', 'y']), rnd(1000)); }, () => { if (l.of === 'struct' && a.length) R.$setf(a[rnd(a.length)], 'x', rnd(1000)); },
      () => set(m, k, rnd(100)), () => set(m, k, rnd(100)), () => remove(m, k), () => { remove(m, k); set(m, k, rnd(100)); }, () => { for (let i = 0; i < 6; i++) { set(m, 'n' + i, i); remove(m, 'n' + i); } },
      ...Array(3).fill(() => { const v = pick(vars); if (D() && v.cell.$tx !== TX()) R.$lv(v.cell, v.now); v.now = rnd(1000); }), () => { if (lists.length < 12) list(rnd(12)); }, () => { if (maps.length < 6) map(); }, () => { if (vars.length < 9) variable(); }])();
  };
  // a loop over a map, that has given some of its keys: it holds its place, and goes on after what's inside it with what was added later than that
  const walk = (inside) => {
    const m = pick(maps), it = R.$walk(m), n = rnd(4); let at = 0;
    for (let i = 0; i < n; i++) { const x = it.next(); if (x.done) return inside(); at = keys.get(m).find((e) => e[0] === x.value)[2]; }
    inside(); const rest = [], want = keys.get(m).filter((e) => e[2] > at).map((e) => e[0]); for (let x; !(x = it.next()).done;) rest.push(x.value); loops++;
    if (String(rest) !== String(want)) wrong(at0, `a loop over a map goes on with ${rest}, not with ${want}`); };
  const context = (deep) => {
    const had = [lists, structs, maps, vars].map((x) => x.length), was = copy(), m = R.$enter(), n = 1 + rnd(pick([3, 9, 40]));
    for (let i = 0; i < n; i++) if (deep && !rnd(4)) (rnd(4) ? context : (d) => walk(() => context(d)))(deep - 1); else { change(); }
    if (rnd(5) < 2) { R.$undo(m); undone++; [lists, structs, maps, vars].forEach((x, i) => { x.length = had[i]; }); const x = same(was); if (x) wrong(at0, x); } else { R.$ok(); kept++; }
  };
  for (let i = 0; i < 6; i++) { context(4); if (D() || R.$L.length || R.room()) wrong(at0, `notes are left when everything is over: ${R.$L.length}, ${R.room()}`); for (let j = 0; j < 3; j++) change(); }
}
for (let i = 0; i < rounds; i++) for (const [name, R] of kinds) { const was = seed; try { round(R, `round ${i}, notes thrown away ${name}`); } catch (e) { wrong(`round ${i} (seed ${was}), notes thrown away ${name}`, e === R.FAIL ? 'a failure' : e.stack); } }

// Contexts that go on and on: how much room the notes take must have to do with what they're about, not with how long it takes
const R = kinds[0][1], write = (a, i, v) => { if (R.depth() && a.$tx !== R.number()) R.$lg(a, i); a[i] = v; }, inside = (f) => { const m = R.$enter(); f(); if (rnd(3)) R.$ok(); else R.$undo(m); };
// how much the notes hold that nothing else may have any more, 16 elements or letters for one place
const held = () => { const seen = new Set(); let n = 0; for (let i = 0; i < R.$L.length; i += 4) { const o = R.$L[i + 3]; if (o !== null && (typeof o === 'object' || typeof o === 'string') && o.length > 255 && !seen.has(o) && !R.whole(R.$L[i + 1])) { seen.add(o); n += o.length >> 4; } } return n; };
const LONG = 60000, a = Array(100).fill(1), big = Array(20000).fill(1), m = new Map(), s = { $s: 'P', x: 1, y: 2 }, v = { now: 0 }; v.cell = { $tx: 0, set: (o) => { v.now = o; } }; for (let i = 0; i < 50; i++) m.set('k' + i, i);
const many = Array.from({ length: 40 }, () => Array(100).fill(1)), few = new Uint8Array(100), boxes = Array.from({ length: 100 }, () => ({ $s: 'P', x: 1, y: 2 }));
for (const [what, enough, f] of [
  ['writes to one list', 5000, (i) => write(a, i % 100, i)], ['writes to it, in contexts of their own', 9000, (i) => inside(() => write(a, i % 100, i))], ['writes to a long list', 90000, (i) => write(big, (i * 7919) % 20000, i)], ['a few places of a long list', 90000, (i) => write(big, i % 10, i)],
  ['it grows and shrinks', 5000, (i) => (i % 2 ? R.$b.pop(a) : R.$b.push(a, i))], ['sorted again and again, in contexts of their own', 5000, (i) => { if (i % 20 === 0) inside(() => R.$b.sort(a)); }], ['a long list, sorted again and again', 90000, (i) => { if (i % 1000 === 0) inside(() => R.$b.sort(big)); }],
  ['a struct', 5000, (i) => R.$setf(s, 'x', i)], ['a struct, in contexts of their own', 9000, (i) => inside(() => R.$setf(s, 'x', i))], ['a variable', 5000, (i) => inside(() => { if (v.cell.$tx !== R.number()) R.$lv(v.cell, v.now); v.now = i; })],
  ['the keys of a map', 5000, (i) => R.$set(m, 'k' + (i % 50), i)], ['the same, in contexts of their own', 5000, (i) => inside(() => R.$set(m, 'k' + (i % 50), i))], ['keys that come and go', 5000, (i) => { R.$set(m, 'n' + i, i); if (i > 9) R.$remove(m, 'n' + (i - 10)); }], ['a key that goes and comes back', 5000, (i) => { R.$remove(m, 'k' + (i % 50)); R.$set(m, 'k' + (i % 50), i); }],
  ['lists made there, changed in contexts of their own', 5000, (i) => { const l = R.$new([1, 2, 3]); inside(() => { write(l, 1, i); R.$b.sort(l); }); }], ['bytes', 9000, (i) => write(few, i % 50, i % 200)], ['many lists, one after another', 40000, (i) => write(many[i / 1500 | 0], i % 100, i)],
  ['a long list in a struct, made anew every time', 9000, (i) => { if (i % 50 === 0) R.$setf(s, 'x', R.$new(Array(20000).fill(i))); }], ['the same, in contexts of their own', 9000, (i) => { if (i % 50 === 0) inside(() => R.$setf(s, 'x', R.$new(Array(20000).fill(i)))); }],
  ['a long list in a map, made one by one', 9000, (i) => { if (i % 200 === 0) { const l = R.$new([]); for (let k = 0; k < 9000; k++) R.$b.push(l, k); R.$set(m, 'k7', l); } }], ['long texts in a map', 9000, (i) => R.$set(m, 'k7', 'x'.repeat(2000) + i)],
  ['the same, in contexts of their own', 40000, (i) => inside(() => write(many[i / 1500 | 0], i % 100, i))], ['a very long one, in contexts of their own that look through the notes when they\'re nearly over', 26000, (i) => { if (i % 200 === 0) inside(() => R.$setf(s, 'x', R.$new(Array(100000).fill(i)))); }],
  ['the same, deeper', 26000, (i) => { if (i % 200 === 0) { const go = (d) => inside(() => (d ? go(d - 1) : R.$setf(s, 'x', R.$new(Array(100000).fill(i))))); go(5); } }], ['many structs, one after another', 40000, (i) => inside(() => R.$setf(boxes[i / 600 | 0], i % 2 ? 'x' : 'y', i))], ['maps made there', 5000, (i) => { const l = R.$new(new Map()); inside(() => { R.$set(l, 'a', i); }); }]]) {
  const all = () => JSON.stringify([[...m], s.x, s.y, v.now, many, [...few], boxes.map((b) => [b.x, b.y]), a, big]), was = all(), mark = R.$enter(); let top = 0;
  for (let i = 0; i < LONG; i++) { f(i); if (i % 97 === 0 || i < 9000) top = Math.max(top, R.room() + (i % 97 === 0 ? held() : 0)); }
  R.$undo(mark); most = Math.max(most, top); if (top > enough) wrong(what, `room for ${top} notes`);
  if (all() !== was) wrong(what, 'not put back');
}

// Programs: what the compiler writes for them has to make the notes, and close every context however it's left
const PROGRAMS = [
  ['a variable that a function inside a function changes', 'fn go() -> int { var x = 1; let l = [1, 2]; let bump = fn(n: int) -> int { x += n; x }; try { bump(5); l[0] = bump(1); fail } else { }; x * 10 + (l[0] or 0) }\nprint(go())', '11'],
  ['variables of a module', 'import shop\nshop.sell(3)\ntry { shop.sell(4); shop.sell(5); fail } else { print(shop.total()) }\nlet f = fn() -> int { var y = 2; let g = fn() { y += 1 }; try { g(); g(); fail } else { }; y }\nprint(f())', '3 2', { modules: { shop: 'var sold = 0\nfn sell(n: int) -> int { sold += n; sold }\nfn total() -> int { sold }' } }],
  ['a try that a loop or a function leaves', 'fn find(xs: [int], x: int) -> int { for i in 0..len(xs) { try { if (xs[i] or 0) == x { return i }; xs[0] = 1; if i > 5 { break }; if i % 2 == 0 { continue }; xs[1] = 2 } else { return -2 } }; -1 }\nprint(find([3, 4, 5, 6], 6), find([3, 4], 9), find(array(9, 1), 7), find([], 1))', '3 -1 -1 -1'],
  ['WebAssembly gives up inside a try', 'fn add(m: map[int], n: int) -> int { var t = 0; try { m["a"] = n; try { m["b"] = 1; t = n * 3 } else { }; m["c"] = 2 } else { }; t }\nlet m: map[int] = dict()\nprint(add(m, 5), m, add(m, 4000000000000000), m)', '15 {"a": 4000000000000000, "b": 1, "c": 2} 12000000000000000 {"a": 4000000000000000, "b": 1, "c": 2}', { wasm: 'always' }],
  ['many variables, each changed by a function', 'fn go(n: int) -> int { var t = 0; try { for i in 0..n { var x = i; let bump = fn() { x += 1 }; bump(); bump(); t += x % 7 }; if t > 5 { fail } } else { return t }; t }\nprint(go(100000))', '0', {}, 200],
];
(async () => {
  for (const [what, src, want, opts = {}, enough = 5000] of PROGRAMS) {
    const c = S.compile(src, { wasm: false, ...opts }), out = [], host = { wasmStats: { calls: 0, bails: 0 } }; let js = c.js, got; if (c.errors.length) { wrong(what, c.errors[0].message); continue; }
    for (const [a, b] of [OVER(), ['const $note = (f, a, k, o) => {', 'const $note = (f, a, k, o) => { $host.most = Math.max($host.most || 0, $L.length);']]) { if (js.split(a).length !== 2) throw new Error('not found once in the program: ' + a); js = js.replace(a, () => b); }
    try { await new Function('$out', '$host', '$fs', js)((s) => out.push(s), host, null); got = out.join(' '); } catch (e) { got = e.message; }
    if (got !== want || host.most > enough || (opts.wasm && !host.wasmStats.bails)) wrong(what, `${got} (${host.most || 0} notes, WebAssembly gave up ${host.wasmStats.bails} times)`);
  }
console.log(`notes: ${rounds} rounds in two ways, ${steps} changes, ${undone} contexts undone and ${kept} kept, ${loops} loops over a map around them, at most ${most} notes at once; ${bad} wrong`);
process.exit(bad ? 1 : 0);
})();
