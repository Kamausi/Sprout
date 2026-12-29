// Data kept in WebAssembly memory between calls (src/live.js): random calls on nested lists, structs
// and enums, against the same calls run by JavaScript. Memory is cleaned up before nearly every call.
//   node tests/live.js [rounds] [seed]
const S = require('../src/load.js'), fs = require('fs'), os = require('os'), path = require('path');
const N = +(process.argv[2] || 60); let seed = +(process.argv[3] || 1), bad = 0, done = 0;
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
const src = `
struct P { a: int, xs: [float] }
enum E { None, Some(at: int, ys: [int]), Flag(on: bool) }
struct W { empty: [int], ns: [int], bs: [bool], ps: [P], grid: [[int]], es: [E], fs: [float], late: [bool], all: [[P]] }
fn make(n: int) -> W {
  let w = W { empty: [], ns: [], bs: [], ps: [], grid: [], es: [], fs: [], late: [], all: [] }
  for i in 0..n { push(w.ns, i * 3); push(w.bs, i % 3 == 0); push(w.grid, []); push(w.fs, float(i) / 2.0) }
  w
}
fn add(w: W, i: int, x: int) <fails> {
  push(w.ps, P { a: x, xs: [float(x)] })
  push(w.grid[i], x)
  push(w.late, x % 2 == 0)
  push(w.es, if x % 3 == 0 { E.None } else if x % 3 == 1 { E.Some(x, [x, i]) } else { E.Flag(x % 2 == 0) })
  push(w.all, w.ps)
  if x % 5 == 4 { fail }
}
fn change(w: W, i: int, x: float) <fails> { w.fs[i] = x; push(w.ps[i].xs, x); w.ns[i + 1] += 1; w.bs[i] = !w.bs[i]; w.ns[i * 2] = i }
fn sorted(w: W) { sort(w.fs); sort(w.ns) }
fn drop(w: W) <fails> { pop(w.late); pop(w.fs); w.grid[0] = []; pop(w.es); pop(w.ps); pop(w.ns) }
fn share(w: W, i: int, row: [int]) <fails> { w.grid[i] = row; w.grid[i + 1] = row }
fn row(w: W, i: int) -> [int] <fails> { w.grid[i] }
fn one(w: W, i: int) -> P <fails> { w.ps[i] }
fn bump(p: inout P, by: int) { p.a += by; push(p.xs, 0.5) }
fn two(p: inout P, q: inout P) { p.a += 1; q.a += 2 }
fn busy(n: int) -> int { let xs: [int] = []; for i in 0..n { push(xs, i) }; len(xs) }
fn total(xs: [float], bs: [bool]) -> float { var t = 0.0; for x in xs { t += x }; for b in bs { if b { t += 1.0 } }; t }
fn part(e: E) -> int { match e { None => 0, Some(at, ys) => at + len(ys), Flag(on) => if on { -1 } else { -2 } } }
`;
// Called from outside, a kept call that fails is undone; for JavaScript that takes a try.
const tries = [['add', 'i: int, x: int', 'i, x'], ['change', 'i: int, x: float', 'i, x'], ['drop', '', ''], ['share', 'i: int, row: [int]', 'i, row']]
  .map(([f, ps, as]) => `fn try_${f}(w: W${ps && ', ' + ps}) -> bool { try { ${f}(w${as && ', ' + as}); true } else { false } }`).join('\n');
const plain = (v) => JSON.stringify(v, (k, x) => k === '$tx' || k === '$of' ? undefined : x);   // ($tx: JavaScript's undo log's own mark, $of: what a slice of bytes is cut from)
const wrong = (what, got, want) => { bad++; if (bad < 6) console.log(`WRONG ${what}\nwant ${String(want).slice(0, 600)}\ngot  ${String(got).slice(0, 600)}`); };
const same = (what, got, want) => { done++; if (got !== want) wrong(what, got, want); };
const fails = (what, f, re) => { done++; try { f(); } catch (e) { if (!re.test(e.message || String(e))) wrong(what, e.message, re); return; } wrong(what, 'no error', re); };
(async () => {
  const js = (await S.load(src + tries, { wasm: false })).fns;
  let calls = 0, failed = 0, cleaned = 0;
  for (let r = 0; r < N; r++) {
    const p = await S.open(src, { slack: rnd(4) ? 0 : 5000 }), f = p.fns, n = rnd(9);
    let a = js.make(n), b = f.make(n), log = [`make(${n})`], pa = null, pb = null;
    for (let k = 0; k < 40; k++) {
      const op = rnd(12), i = rnd(10), x = rnd(100), y = (rnd(2000) - 1000) / 8;
      const both = (name, A, B) => { log.push(`${name}(${A.slice(1).join()})`); calls++; let u, v; const t = js['try_' + name]; try { u = [(t || js[name])(a, ...A.slice(1))]; if (t && !u[0]) u = 'failed'; } catch (e) { u = 'failed'; } failed += u === 'failed'; try { v = [f[name](b, ...B.slice(1))]; } catch (e) { v = e === p.FAIL ? 'failed' : 'ERROR ' + (e.message || e); } return [u, v]; };
      let u, v;
      if (op < 4) [u, v] = both('add', [a, i, x], [b, i, x]);
      else if (op < 6) [u, v] = both('change', [a, i, y], [b, i, y]);
      else if (op === 6) [u, v] = both('sorted', [a], [b]);
      else if (op === 7) [u, v] = both('drop', [a], [b]);
      else if (op === 8) { const row = [x, i]; [u, v] = both('share', [a, i, row], [b, i, [...row]]); }
      else if (op === 9) { const j = rnd(10); [u, v] = both('row', [a, i], [b, i]); if (typeof v === 'object') { const w = both('share', [a, j, u[0]], [b, j, v[0]]); same('sharing ' + log.join(' '), typeof w[1] === 'string' ? w[1] : '', typeof w[0] === 'string' ? w[0] : ''); u = v = 'ok'; } }
      else if (op === 10) { [u, v] = both('one', [a, i], [b, i]); if (typeof v === 'object') { if (typeof u !== 'object') wrong('one', v, u); else { pa = { ...u[0] }; pb = v[0]; } u = v = 'ok'; } }
      else { f.busy(rnd(3000)); cleaned += p.collect() > 0; if (pb) { log.push('bump'); pa.a += x; pa.xs.push(0.5); f.bump(pb, x); } }
      same('result of ' + log.join(' '), typeof v === 'string' ? v : 'ok', typeof u === 'string' ? u : 'ok');
      same('after ' + log.join(' '), plain(b.read()), plain(a));
      if (pb) same('a kept struct after ' + log.join(' '), plain([pb.a, pb.xs.read()]), plain([pa.a, pa.xs]));
      if (bad > 5) process.exit(1);
    }
    // reading in place
    same('view', plain([...b.fs.view()]), plain(a.fs)); same('bool view', plain([...b.bs.view()]), plain(a.bs.map(Number)));
    same('length', b.grid.length, a.grid.length); same('at', plain(a.ps.map((_, i) => b.ps.at(i).read())), plain(a.ps));
    same('past the end', b.ps.at(b.ps.length), undefined); same('total', f.total(b.fs, b.bs), js.total(a.fs, a.bs));
    same('enums', plain(a.es.map((_, i) => f.part(b.es.at(i)))), plain(a.es.map((e) => js.part(e))));
  }
  // what isn't used any more is let go
  { const p = await S.open(src, { slack: 0 }), f = p.fns; for (let i = 0; i < 2000; i++) { f.make(50); if (i % 200 === 0) await new Promise((r) => setTimeout(r)); } await new Promise((r) => setTimeout(r)); if (global.gc) global.gc(); done++; if (global.gc && p.collect() > 200000) wrong('memory let go', p.memory.used, 'little'); }
  // ... and right away if somebody says so, also while nothing else gets its turn
  { const p = await S.open(src), f = p.fns; let a = f.make(5); for (let i = 0; i < 3000; i++) { a.free(); a = f.make(300); } same('memory of freed ones', p.memory.used < 200000 && p.memory.size < 2 ** 21, true); same('the last one', a.ns.length, 300);
    for (let i = 0; i < 3000; i++) { const b = f.make(300); a.free(); a = b; } same('memory if the next one is there already', p.memory.size < 2 ** 25, true); same('the last one', a.ns.length, 300);
    const b = f.make(4), ns = a.ns, before = plain(ns.read()); a.free(); a.free(); f.busy(3000); f.make(50); p.collect(); f.make(50); same('a list out of a freed one', plain(ns.read()), before); same('another one', plain(b.read()), plain(js.make(4)));
    fails('a field of a freed one', () => a.ns, /^this W is gone: free\(\) was called for it$/); fails('a copy of a freed one', () => a.read(), /this W is gone/); fails('a freed one handed over', () => f.sorted(a), /this W is gone/); ns.free(); fails('a freed list', () => ns.view(), /this \[int\] is gone/); fails('its length', () => ns.length, /this \[int\] is gone/);
    b.ps.free(); f.busy(10); same('its owner', plain(b.read()), plain(js.make(4))); b.free(); f.make(1).free(); f.busy(1); same('nothing left', p.memory.used < 100000, true); }
  { const q = (await S.open('struct F { free: [int], read: int }\nfn pool() -> F { F { free: [1, 2], read: 3 } }')).fns.pool(); same('fields with those names', plain([q.$free.read(), q.$read]), plain([[1, 2], 3])); }
  // strings: in lists, structs and enums, put together from pieces, and moved when memory is cleaned up
  { const text = `struct P { name: str, tags: [str], n: int }
enum E { None, Named(s: str), Both(a: str, xs: [int]) }
struct W { ps: [P], log: str, es: [E], words: [[str]] }
fn make() -> W { W { ps: [], log: "start", es: [], words: [] } }
fn add(w: inout W, name: str) <fails> { w.log = w.log + "," + name; push(w.ps, P { name: name, tags: [name + "!", "lit"], n: len(name) }); push(w.es, if len(name) % 2 == 0 { E.Named(name) } else { E.Both(name, [1]) }); push(w.words, split(name, "a")); if len(name) % 5 == 4 { fail } }
fn all(w: W) -> str { var s = ""; for p in w.ps { s = s + p.name + join(p.tags, "+") }; s }
fn shout(s: str) -> str { upper(s) + "!" }
fn twice(xs: [str]) -> [str] { let o: [str] = []; for x in xs { push(o, x + x) }; o }`;
    const j = (await S.load(text + '\nfn try_add(w: inout W, s: str) -> bool { try { add(&w, s); true } else { false } }', { wasm: false })).fns;
    for (let r = 0; r < 6; r++) {
      const p = await S.open(text, { slack: r % 2 ? 0 : 3000 }), f = p.fns, b = f.make(); let a = j.make();
      for (let i = 0; i < 60; i++) {
        const n = 'na' + rnd(1000) + 'é😀'.repeat(rnd(4)) + 'x'.repeat(rnd(30) ? 0 : 400), u = j.try_add(a, n); let v = true; try { f.add(b, n); } catch (e) { v = false; }
        if (Array.isArray(u)) a = u[1] || a;
        if (rnd(3) === 0) cleaned += p.collect() > 0;
        if (i % 10 === 9) { same('text', plain(b.read()), plain(a)); same('joined', f.all(b), j.all(a)); same('one', plain(b.ps.at(3).tags.read()), plain(a.ps[3].tags)); same('case', plain(b.es.at(2).read()), plain(a.es[2])); }
        if (bad > 5) process.exit(1);
      }
      same('text in and out', plain([f.shout('hé😀'), f.shout(''), f.twice(['a', 'b']).read(), f.twice(b.words.at(1)).read()]), plain([j.shout('hé😀'), j.shout(''), j.twice(['a', 'b']), j.twice(a.words[1])]));
      const one = b.ps.at(0); one.name = 'new'; p.collect(); same('a field set', one.name, 'new');
      fails('view of text', () => b.words.at(0).view(), /needs a list of numbers/); fails('a number for text', () => f.twice([1]), /takes str/);
    } }
  // long texts that grow: looked at in between, kept in several lengths and as parts, with calls that fail, and moved when memory is cleaned up
  { const text = `struct L { log: str, old: [str], cuts: [str], tail: str }
fn make(s: str) -> L { L { log: s, old: [], cuts: [], tail: "" } }
fn grow(l: inout L, s: str, keep: bool) <fails> {
  l.log = l.log + s
  if !ends_with(l.log, s) { l.log = "wrong" }
  if keep { push(l.old, l.log) }
  if len(s) % 4 == 3 { l.tail = l.log + "?"; if !ends_with(l.tail, s + "?") { l.tail = "wrong" } }
  if len(s) % 7 == 5 { fail }
}
fn cut(l: inout L, a: int, b: int) <fails> { push(l.cuts, slice(l.log, a, b)); l.log = l.log + "|" }
fn from(l: inout L, i: int) <fails> { l.log = l.old[i] }
fn trims(l: inout L) { l.tail = trim("  " + l.log + " ") }
fn seen(l: L) -> int {
  var t = 0; let m: map[int] = dict()
  for s in l.old { m[s] = 1; if starts_with(l.log, s) { t += 1000 }; if ends_with(s, "|") { t += 100000 } }
  for s in l.cuts { m[s] = 2; t += len(s); if ends_with(l.log, s) { t += 10000000 } }
  t * 100 + len(m)
}`, fs2 = [['grow', 's: str, keep: bool', 's, keep'], ['cut', 'a: int, b: int', 'a, b'], ['from', 'i: int', 'i']];
    const j = (await S.load(text + fs2.map(([n, ps, as]) => `\nfn try_${n}(l: inout L, ${ps}) -> bool { try { ${n}(&l, ${as}); true } else { false } }`).join(''), { wasm: false })).fns;
    for (let r = 0; r < 8; r++) {
      const p = await S.open(text, { slack: r % 2 ? 0 : 3000 }), f = p.fns, first = 'ab'.repeat(rnd(200)), b = f.make(first), log = [], a = j.make(first);
      const both = (n, ...as) => { log.push(`${n}(${as.join()})`); calls++; const ok = j['try_' + n](a, ...as); let v = true; try { f[n](b, ...as); } catch (e) { v = false; } failed += !v; same(`${n} works, after ${log.join(' ')}`, v, ok); };
      for (let i = 0; i < 90; i++) {
        const k = rnd(12), n = a.log.length;
        if (k < 7) both('grow', 'xyz 0123'.repeat(5).slice(rnd(8)).slice(0, 1 + rnd(rnd(3) ? 5 : 32)), rnd(3) === 0); else if (k < 9) both('cut', rnd(4) ? rnd(n) : 0, rnd(4) ? n : rnd(n)); else if (k === 9) both('from', rnd(a.old.length + 1)); else { j.trims(a); f.trims(b); log.push('trims'); }
        if (rnd(3) === 0) { cleaned += p.collect() > 0; log.push('clean'); }
        if (rnd(2)) same(`seen, after ${log.join(' ')}`, f.seen(b), j.seen(a)); if (rnd(3) === 0) same(`long texts, after ${log.join(' ')}`, plain(b.read()), plain(a));
        if (bad > 5) process.exit(1);
      }
    } }
  // bytes: kept, cut into slices that share them (also those that only JavaScript still holds), and moved when memory is cleaned up
  { const text = `struct B { own: bytes, cuts: [bytes], old: [bytes], n: int }
fn make(n: int) -> B { B { own: new_bytes(n), cuts: [], old: [], n: n } }
fn put(b: B, i: int, x: int) <fails> { write_i32(b.own, i, x); if x % 7 == 3 { fail }; write_f32(b.own, i + 5, float(x) / 8.0) }
fn cut(b: B, i: int, j: int) <fails> { push(b.cuts, slice(b.own, i, j)) }
fn again(b: B, k: int, i: int, j: int) <fails> { push(b.cuts, slice(b.cuts[k], i, j)) }
fn grow(b: inout B, k: int) <fails> { push(b.old, b.own); b.own = concat(b.own, b.cuts[k]); if k % 5 == 4 { fail } }
fn move(b: B, k: int, i: int, j: int, n: int) <fails> { copy_bytes(b.cuts[k], i, b.own, j, n) }
fn piece(b: B, i: int, j: int) -> bytes <fails> { slice(b.own, i, j) }
fn poke(p: bytes, i: int, x: int) -> int <fails> { let was = p[i]; p[i] = x; was * 1000 + len(p) }
fn sum(ps: [bytes]) -> int { var t = 0; for p in ps { for x in p { t = t * 3 % 1000003 + x } }; t }
fn junk(n: int) -> int { let l: [bytes] = []; for i in 0..n { push(l, new_bytes(i)) }; len(l) }`, how = [['put', 'b: B, i: int, x: int', 'b, i, x'], ['cut', 'b: B, i: int, j: int', 'b, i, j'], ['again', 'b: B, k: int, i: int, j: int', 'b, k, i, j'], ['grow', 'b: inout B, k: int', '&b, k'], ['move', 'b: B, k: int, i: int, j: int, n: int', 'b, k, i, j, n'], ['piece', 'b: B, i: int, j: int', 'b, i, j'], ['poke', 'p: bytes, i: int, x: int', 'p, i, x']];
    const j = (await S.load(text + how.map(([n, ps, as]) => `\nfn try_${n}(${ps}) -> bool { try { ${n}(${as}); true } else { false } }`).join(''), { wasm: false })).fns;
    for (let r = 0; r < 10; r++) {
      const p = await S.open(text, { slack: r % 2 ? 0 : 3000 }), f = p.fns, n = rnd(40), b = f.make(n), log = [`make(${n})`], a = j.make(n), held = [];
      if (r === 0) same('nothing left out', plain(p.skipped), '[]');
      const both = (name, A, B, ...as) => { log.push(`${name}(${as.join()})`); calls++; let u = true, v = true, x, y; const probe = j['try_' + name]; if (name === 'piece' || name === 'poke') { try { x = j[name](A, ...as); } catch (e) { u = false; } } else u = probe(A, ...as); try { y = f[name](B, ...as); } catch (e) { v = false; } failed += !v; same(`${name} works, after ${log.join(' ')}`, v, u); return [x, y]; };
      for (let i = 0; i < 70; i++) {
        const k = rnd(12), m = a.own.length + 2, c = rnd(a.cuts.length + 1);
        if (k < 4) both('put', a, b, rnd(m), rnd(2 ** 30)); else if (k < 6) both('cut', a, b, rnd(m), rnd(m)); else if (k === 6) both('again', a, b, c, rnd(8), rnd(8)); else if (k === 7 && a.own.length < 4000) both('grow', a, b, c); else if (k === 8) both('move', a, b, c, rnd(6), rnd(m), rnd(12));
        else if (k === 9) { const [x, y] = both('piece', a, b, rnd(m), rnd(m)); if (x && y) held.push([x, y]); } else if (held.length) { const [x, y] = held[rnd(held.length)]; const [s, t] = both('poke', x, y, rnd(x.length + 1), rnd(256)); same(`poke, after ${log.join(' ')}`, t, s); }
        f.junk(rnd(20)); if (rnd(3) === 0) { cleaned += p.collect() > 0; log.push('clean'); } if (held.length > 6) held.shift();
        same(`bytes, after ${log.join(' ')}`, plain(b.read()), plain({ $s: 'B', own: a.own, cuts: a.cuts, old: a.old, n: a.n })); for (const [x, y] of held) same(`a slice, after ${log.join(' ')}`, plain([...y.view(), y.length, y.at(1)]), plain([...x, x.length, x[1]]));
        same('sums', f.sum(b.cuts), j.sum(a.cuts)); if (bad > 5) process.exit(1);
      }
      const u = new Uint8Array([5, 6, 7]); same('bytes in and out', plain([f.sum([u, u]), f.poke(u, 1, 9), [...u]]), plain([j.sum([u, u]), 6003, [5, 6, 7]])); b.own = u; p.collect(); same('a field set', plain(b.own.read()), plain(u)); fails('a list for bytes', () => f.poke([1], 0, 1), /takes bytes/);
      b.own.view()[0] = 200; same('writing in place', b.own.at(0), 200); same('past the end', b.own.at(3), undefined);
    } }
  // arrays from JavaScript: typed ones too, and one array passed twice is one list
  { const f = (await S.open(src)).fns; same('typed array', f.total(new Float32Array([1, 2.5]), [true, false]), 4.5);
    const w = f.make(3), o = w.read(); same('a copy goes back in', f.total(o.fs, o.bs), f.total(w.fs, w.bs)); w.fs.view()[0] = 9; same('writing in place', w.fs.at(0), 9);
    fails('a fraction for an int', () => f.make(1.5), /takes int/); fails('the wrong kind', () => f.add([], 1, 2), /takes W/); fails('too few', () => f.make(), /takes 1 value/);
    fails('a plain object changed', () => f.bump({ a: 1, xs: [] }, 1), /takes a kept P/); f.add(w, 0, 1); const one = f.one(w, 0); fails('one struct for two', () => f.two(one, one), /can't be the same/);
    fails('past 2^53', () => { for (let i = 0; i < 2; i++) f.bump(one, 2 ** 53 - 2); }, /2\^53/); same('nothing changed', one.a < 2 ** 53, true); }
  // ints of every size: in and out, read in place, and as part of structs
  { const f = (await S.open(`struct Q { a: int, f: float }
fn ints(xs: [int]) -> [int] { let r: [int] = []; for x in xs { push(r, x); push(r, 0 - x) }; r }
fn qs(xs: [int]) -> [Q] { let r: [Q] = []; for x in xs { push(r, Q { a: x, f: 0.5 }) }; r }
fn sum(qs: [Q]) -> int { var t = 0; for q in qs { t += q.a }; t }`)).fns;
    const xs = [0, 1, 7, 2 ** 31, 2 ** 32, 2 ** 32 * 3 + 5, 2 ** 53 - 1], both = xs.flatMap((x) => [x, 0 - x]), r = f.ints(xs), q = f.qs(both);
    same('ints out', plain(r.read()), plain(both)); same('ints in place', plain([...r.view()].map(Number)), plain(both)); same('int at', plain(both.map((_, i) => r.at(i))), plain(both));
    same('ints in structs', plain(q.read()), plain(both.map((x) => ({ $s: 'Q', a: x, f: 0.5 })))); same('one struct', plain(both.map((_, i) => q.at(i).a)), plain(both)); same('structs in', f.sum(q.read()), 0);
    same('typed ints in', plain(f.ints(new Int32Array([-5, 6])).read()), plain([-5, 5, 6, -6])); fails('view of a mix', () => q.view(), /has ints in it/); fails('not whole', () => f.ints([1, 2.5]), /takes int/); }
  // how bytes are written into such a file: whatever they are, they come out again, and nothing in it could end a text or a script
  { const text = S.webModule(src, { name: 'm.spr' }).text, back = new Function(`${text.match(/^const \$chars=.*$/m)[0]} return $chars;`)(); let r = 7; const rnd = (n) => (r = (r * 48271) % 2147483647) % n;
    const kinds = [[], [0], [34, 60, 92, 127, 255], Array.from({ length: 256 }, (_, b) => b), Array.from({ length: 5000 }, () => rnd(256)), Array.from({ length: 5000 }, () => 128 + rnd(100)), new Array(5000).fill(0), Array.from({ length: 9000 }, (_, i) => i % 95 + 32)];
    for (let k = 0; k < 40; k++) { const some = Array.from({ length: 1 + rnd(200) }, () => rnd(256)); kinds.push(Array.from({ length: rnd(6000) }, () => (rnd(8) ? some[Math.floor(some.length * (rnd(1000) / 1000) ** 3)] : rnd(256)))); }
    kinds.forEach((bytes, k) => { const s = S.wasmChars(Uint8Array.from(bytes)), parts = new Function(`return [${s}]`)(); same(`bytes as letters ${k}`, back(...parts).join(), bytes.join()); if (parts.some((x) => /[^ !#-;=-[\]-~\u0100-\u01ff]/.test(x))) same(`bytes as letters ${k}`, 'a letter that shouldn\'t be there', ''); }); }
  // the same thing as a file for a web page
  { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'live-')), file = path.join(d, 'm.mjs'); fs.writeFileSync(file, S.webModule(src, { name: 'm.spr' }).text);
    const m = await (await import(require('url').pathToFileURL(file).href)).default(); same('web module', plain(m.fns.make(4).read()), plain(js.make(4))); fs.rmSync(d, { recursive: true, force: true }); }
  console.log(`live: ${calls} calls (${failed} failed and were undone), ${cleaned} forced cleanups, ${done} checks, ${bad} wrong`);
  process.exit(bad ? 1 : 0);
})();
