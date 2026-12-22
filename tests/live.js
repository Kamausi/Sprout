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
const plain = (v) => JSON.stringify(v, (k, x) => k === '$tx' ? undefined : x);   // ($tx: JavaScript's undo log's own mark)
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
  // the same thing as a file for a web page
  { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'live-')), file = path.join(d, 'm.mjs'); fs.writeFileSync(file, S.webModule(src, { name: 'm.sp' }).text);
    const m = await (await import(require('url').pathToFileURL(file).href)).default(); same('web module', plain(m.fns.make(4).read()), plain(js.make(4))); fs.rmSync(d, { recursive: true, force: true }); }
  console.log(`live: ${calls} calls (${failed} failed and were undone), ${cleaned} forced cleanups, ${done} checks, ${bad} wrong`);
  process.exit(bad ? 1 : 0);
})();
