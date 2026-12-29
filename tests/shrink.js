// src/shrink.js leaves out what a built web file doesn't use. Is what's left still the same program?
//   node tests/shrink.js [part] [parts]     # e.g. 0 4, 1 4, 2 4 and 3 4 side by side: the examples take a while
const S = require('../src/load.js'), fs = require('fs'), path = require('path'), zlib = require('zlib');
const part = +(process.argv[2] || 0), parts = +(process.argv[3] || 1), root = path.join(__dirname, '..');
let done = 0, bad = 0;
const same = (what, got, want) => { done++; if (got === want) return; let i = 0; while (got[i] === want[i]) i++; if (bad++ < 6) console.log(`WRONG ${what}\nwant ${want.slice(Math.max(0, i - 40), i + 160)}\ngot  ${got.slice(Math.max(0, i - 40), i + 160)}`); };
const plain = (v) => JSON.stringify(v, (k, x) => x instanceof Map ? ['map', ...x] : k === '$tx' ? undefined : typeof x === 'bigint' ? String(x) : x);

// JavaScript that's easy to read wrongly.
const tricky = [
  ['const $a = 1, $b2 = 2; return $a;', '1'],
  ['const f = (a, b) => a + +b - -a; return f(1, "2");', '4'],
  ['let i = 1; const j = i++ + ++i; return [i, j];', '[3,4]'],
  ['const s = "a//b" + \'/*"*/\' + `x${"}" + `y${1 / 2 / 1}`}/`; return s;', '"a//b/*\\"*/x}y0.5/"'],
  ['const t = "a/b/c".split(/[/]/g).length / 3; return t;', '1'],
  ['const r = (s) => s.replace(/\\/\\*"/g, "q"); return r("/*\\"z");', '"qz"'],
  ['const o = { get x() { return 1 }, in: 2, async: 3 }; return o.x + o.in + o.async;', '6'],
  ['const a = 1 // a comment; const b = 2\n  , c = 3; /* and\n one more */ return a + c', '4'],
  ['const n = 5..toFixed(1) + 5 .toFixed(0) + 0x1f + 1e-3 + .5; return n;', '"5.05310.0010.5"'],
  ['const g = (x) => {\n  if (x) return x\n  return typeof /x/ + !/y/.test("y")\n}; return g(0);', '"objectfalse"'],
  ['const q = (s) => { return /["]  \'/.test(s); }; return q(\'"  \\\'\');', 'true'],
  ['const k = 3\n  * 2; let z = k\n++z; return z;', '7'],
  ['const $b = { one: () => $b.two(), two() { return this.three; }, three: 3, four: missing.thing }; return $b.one();', '3'],
  ['const $b = { a: 1, b: 2 }; const all = $b; return Object.keys(all).length;', '2'],
  ['const $b = { a: () => 7, b: missing.thing }; return `${$b.a()}`;', '"7"'],
  ['const unused = missing.thing, used = 1; return used;', '1'],
];
// One small program for each kind of data, since the code for the other kinds is left out: [source, calls].
const kinds = {
  numbers: ['fn f(a: int, b: float, c: bool) -> float { if c { float(a) + b } else { b } } fn g(n: int) -> int <fails> { if n < 0 { fail }; n * 2 } fn h(a: float) -> bool { a > 0.0 } fn v(a: int) { }',
    [['f', 2, 0.5, true], ['f', 2, 0.5, false], ['g', 4], ['g', -1], ['g', 5], ['h', 1], ['h', -1], ['v', 1], ['f', 0.5, 1, true], ['f', 1, 'x', true], ['f', 1, 1, 0], ['f', 1]]],
  bigInts: ['fn f(a: int) -> int { a * a }', [['f', 3], ['f', 2 ** 40]]],
  scratch: ['fn f(n: int) -> int { let xs: [int] = []; for i in 0..n { push(xs, i * 7 % 5) }; sort(xs); xs[n / 2] or -1 }', [['f', 10], ['f', 5000], ['f', 0], ['f', 9]]],
  undo: ['fn t(xs: [int], n: int) <fails> { for i in 0..n { xs[i % len(xs)] = i }; fail } fn f(n: int) -> int { let xs = [1, 2, 3, 4]; try { t(xs, n) } else { }; xs[0] + 10 * xs[3] or -1 }', [['f', 4], ['f', 200000]]],
  bigUndo: ['fn f(n: int) -> int { let xs = array(n, 5); try { for i in 0..n { xs[i * 7 % n] = i }; fail } else { }; var s = 0; for x in xs { s += x }; s }', [['f', 4], ['f', 300000]]],
  text: ['fn f(a: str, n: int) -> str { upper(a) + str(n) } fn g(a: str) -> int <fails> { to_int(a) } fn h(a: str) -> str <fails> { slice(a, 1, 3) }', [['f', 'ab', 3], ['g', ' 42 '], ['g', 'x'], ['h', 'abcd'], ['h', 'a'], ['f', 1, 2]]],
  maps: ['fn f(m: map[int], k: str) -> int <fails> { m[k] += 1; m[k] } fn g(m: map[int], k: str) <fails> { m[k] = 9; fail } fn n(m: map[int]) -> int { len(m) }', [['f', new Map([['a', 1]]), 'a'], ['f', new Map(), 'a'], ['g', new Map([['a', 1]]), 'a'], ['g', new Map(), 'b'], ['n', new Map([['a', 1]])], ['n', {}]]],
  structs: ['struct P { a: int, b: float, c: bool } fn f(p: P) -> P { P { a: p.a + 1, b: p.b, c: !p.c } } fn g(p: P) -> int { p.a }', [['f', { $s: 'P', a: 1, b: 2, c: true }], ['g', { $s: 'P', a: 7, b: 2, c: true }]]],
  enums: ['enum E { None, Some(at: int, by: float) } fn f(e: E) -> E { match e { None => E.Some(1, 2.0), Some(at, by) => if at > 5 { E.None } else { E.Some(at + 1, by) } } }', [['f', { $s: 'E', $v: 'None' }], ['f', { $s: 'E', $v: 'Some', at: 6, by: 1 }], ['f', { $s: 'E', $v: 'Some', at: 2, by: 1.5 }]]],
  lists: ['fn f(xs: [float]) -> [float] { let r: [float] = []; for x in xs { push(r, x * 2.0) }; r } fn g(xs: [bool]) -> int { len(xs) }', [['f', [1, 2.5]], ['f', []], ['g', [true, false]], ['f', [1, 'x']], ['g', 3]]],
  sorted: ['fn f(xs: [float]) -> [float] { sort(xs); xs }', [['f', [3, 1, 2]], ['f', Array.from({ length: 4000 }, (_, i) => (i * 7919) % 4001 - 2000)]]],
  mixed: ['struct S { xs: [int], e: [E] } enum E { A, B(ys: [float]) } fn f(s: S, n: int) -> S { push(s.xs, n); push(s.e, E.B([float(n)])); s }', [['f', { $s: 'S', xs: [1], e: [{ $s: 'E', $v: 'A' }] }, 5]]],
};
(async () => {
  if (part === 0) {
    for (const [js, want] of tricky) { let got; try { got = plain(new Function(S.shrink(js))()); } catch (e) { got = `${e.message} in ${S.shrink(js)}`; } same(js, got, want); }
    done++; try { S.shrink('const a = 1\nconst b = 2; return b'); bad++; console.log('WRONG a missing semicolon was let through'); } catch (e) { }
    for (const [name, [src, calls]] of Object.entries(kinds)) {
      const p = await S.open(src), js = await S.load(src, { wasm: false });
      if (p.errors.length) { bad++; console.log(name, p.errors.map((e) => e.message)); continue; }
      for (const [f, ...args] of calls) {
        const A = structuredClone(args), B = structuredClone(args), run = (g, a) => { try { const v = g(...a); return plain(v && v.read ? v.read() : v); } catch (e) { return e && e.sprout === 'fail' ? 'fail' : 'stopped'; } };
        const got = run(p.fns[f], B); let want = run(js.fns[f], A);
        // JavaScript doesn't check what it's given, and goes on past 2^53
        if (args.length !== js.fns[f].length || (name === 'numbers' && f === 'f' && !(Number.isInteger(args[0]) && typeof args[1] === 'number' && typeof args[2] === 'boolean')) || (name === 'text' && typeof args[0] !== 'string') || (name === 'bigInts' && args[0] > 2 ** 27) || (f === 'n' && !(args[0] instanceof Map)) || plain(args) === '[[1,"x"]]' || args[0] === 3 && f === 'g' && name === 'lists') want = 'stopped';
        same(`${name}: ${f}(${plain(args).slice(1, 60)}`, got, want); if (args[0] instanceof Map) same(`${name}: the map after ${f}`, plain(B), plain(want === 'fail' ? args : A));   // (a call that fails is undone)
      }
    }
    // Without lists going in or out nothing outlives a call, so memory stays as it was.
    { const p = await S.open(kinds.scratch[0]), size = () => p.memory.size; p.fns.f(5000); const was = size(); for (let i = 0; i < 3000; i++) p.fns.f(5000); same('memory after 3000 calls', [size() - was, p.memory.used, p.collect()].join(), '0,0,0'); }
    const zipped = (src) => zlib.gzipSync(S.webModule(src).text, { level: 9 }).length, small = zipped('fn twice(n: int) -> int { n * 2 }'), fib = zipped('fn fib(n: int) -> int { if n < 2 { n } else { fib(n - 1) + fib(n - 2) } }');
    done += 2; if (small > 1750) { bad++; console.log(`WRONG the smallest module is ${small} bytes zipped: something is kept that isn't used`); }
    if (fib > small + 800) { bad++; console.log(`WRONG the copies of a function in itself take ${fib - small} bytes zipped`); }
  }
  // Every example, whole and shrunk, on JavaScript alone and with WebAssembly.
  const toJS = S.toJS; let on = false, before = 0, after = 0;
  S.toJS = (p, steps) => { const js = toJS(p, steps); if (!on || steps) return js; const s = S.shrink(js, (p.wasm && p.wasm.imports) || []); before += js.length; after += s.length; return s; };
  const disk = (p) => { for (const d of ['examples', '.']) try { return new Uint8Array(fs.readFileSync(path.join(root, d, p))); } catch (e) { } return null; };
  const run = async (src, wasm, short) => {
    const lines = [], mem = S.memoryFS(); on = short;
    try {
      const r = await S.run(src, { official: true, wasm, readFile: disk, out: (s) => lines.push(s), fs: { ...mem, read: (p) => mem.read(p) || disk(p), exists: (p) => mem.exists(p) || !!disk(p) } });
      for (const e of r.errors) lines.push('ERROR ' + e.message);
    } catch (e) { lines.push('STOPPED ' + (e.message || e)); }
    return lines.join('\n').replace(/[\d.]+ ms/g, '… ms').replace(/ms +/g, 'ms ');
  };
  const files = fs.readdirSync(path.join(root, 'examples')).filter((f) => f.endsWith('.spr')).filter((_, i) => i % parts === part);
  for (const f of files) for (const wasm of [false, 'always']) { const src = fs.readFileSync(path.join(root, 'examples', f), 'utf8'); same(`${f}, ${wasm ? 'WebAssembly' : 'JavaScript'}`, await run(src, wasm, true), await run(src, wasm, false)); }
  console.log(`shrink: ${done} checks, ${bad} wrong; the examples' JavaScript went from ${Math.round(before / 1000)} to ${Math.round(after / 1000)} KB`);
  process.exit(bad ? 1 : 0);
})();
