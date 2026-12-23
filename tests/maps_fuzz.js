// Random programs that read, write, count in and undo maps. The JavaScript must agree with native code,
// which shares none of its map handling, and with WebAssembly.
//   node tests/maps_fuzz.js [programs] [seed]        NATIVE=0 leaves native out; SPROUT=folder tests the compiler in another folder
//   HASH=1 node tests/stress.js maps_fuzz [programs] [seed]: other keys in the way of every look-up
const fs = require('fs'), os = require('os'), path = require('path'), { spawnSync } = require('child_process');
const from = process.env.SPROUT ? path.resolve(process.env.SPROUT) : path.join(__dirname, '..'), S = require(path.join(from, 'src/load.js')), { buildNative } = require(path.join(from, 'src/native.js'));
const N = +(process.argv[2] || 40); let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)];
const VAL = { int: ['t', 'i', '7', '0', 'len(s)', 'len(m)'], float: ['0.5', '0.0', 'float(t)'], bool: ['true', 'false', 't % 2 == 0'], str: ['"v"', '""', 's', 'str(t)'], P: ['P { a: t, b: 1.5 }', 'q'] };
const MAPS = { m: 'int', f: 'float', b: 'bool', w: 'str', p: 'P' };
const key = () => pick(['"a"', '"b"', '"c"', '"k" + str(i % 3)', 's', '""', 'w["b"]', 'w["a"]', 'note("a")', 'note("b")', 'str(t % 3)']);
const el = () => `xs[${pick(['i', 'i % (t % 3)', 't / i', 'xs[i]', 'xs[xs[t % 5]]', 'm["a"]', 'm[w["b"]]', 'len(s) - 1'])}]`;
const get = (n) => `${n}[${key()}]`;
const val = (n) => rnd(3) ? pick(VAL[MAPS[n]]) : `(${get(n)} or ${pick(VAL[MAPS[n]])})`;
const USE = { m: (v) => `t = (t + ${v}) % 1000`, f: (v) => `if ${v} > 0.2 { t += 1 }`, b: (v) => `if ${v} { t += 2 }`, w: (v) => `s = ${v}`, p: (v) => `q = ${v}; q.a = q.a + 1` };
let names = [], structs = false;   // maps of structs keep a function on JavaScript, so only some programs have one
const act = (d) => { const n = pick(names); return pick([
  () => `${n}[${key()}] = ${val(n)}`, () => `${n}[${key()}] = ${val(n)}`, () => `m[${key()}] += ${val('m')}`, () => `f[${key()}] *= 1.5`, () => { const k = key(); return `m[${k}] = (m[${k}] or 0) + 1`; },
  () => `t += 10`, () => `t += ${el()} or ${pick(['1', 't'])}`, () => `if let x = ${el()} { t += x + 1; ${act(0)} } else { t += 5 }`, () => USE[n](`(${get(n)} or ${pick(VAL[MAPS[n]])})`), () => `remove(${n}, ${key()})`, () => `for k in ${n} { t = (t * 3 + len(k)) % 997; try { ${rnd(2) ? `remove(${n}, k)` : act(0)}; remove(${n}, ${key()}); if t % 3 > 0 { fail } } else { t += 1 }; ${rnd(3) ? 't += 2' : act(0)}; if len(${n}) > 12 or t % 11 == 0 { break } }`, () => `if has(${n}, ${key()}) { t += 3 }`, () => `for k in m { s = k; t = (t + (m[k] or 0)) % 1000 }`, () => 'if len(s) > 6 { s = "a" }',
  ...(d ? [() => `if let x = ${get(n)} { ${USE[n]('x')}; ${act(d - 1)} } else { ${act(d - 1)} }`, () => `if ${get('b')} { ${act(d - 1)} } else { ${act(d - 1)} }`, () => `try { ${act(d - 1)}; ${act(d - 1)}${rnd(2) ? '; fail' : ''} } else { ${act(d - 1)} }`, () => `if t % 5 == 0 { fail }`] : []),
])(); };
const program = () => { names = Object.keys(MAPS).filter((n) => n !== 'p' || structs); return `struct P { a: int, b: float }
fn note(k: str) -> str { ${pick(['k', 'if k == "a" { "b" } else { k + "x" }'])} }
fn go(xs: [int], m: map[int], f: map[float], b: map[bool], w: map[str], ${structs ? 'p: map[P], ' : ''}n: int) -> int <fails> {
  var t = n
  var s = "a"
  var q = P { a: 1, b: 0.5 }
  for i in 0..${1 + rnd(6)} {
    ${Array.from({ length: 3 + rnd(5) }, () => act(2)).join('\n    ')}
  }
  t + q.a
}
${Object.entries(MAPS).map(([n, t]) => `let ${n}: map[${t}] = dict()`).join('\n')}
let xs = [2, 0, 1]
m["a"] = 0
b["a"] = false
w["b"] = ""
fn show() { print(m, f, b, w, len(p)); for k in p { if let x = p[k] { print(k, x.a, x.b) } } }
${Array.from({ length: 5 }, (_, i) => `print(go(xs, m, f, b, w, ${structs ? 'p, ' : ''}${i}) or -1)\nshow()`).join('\n')}`; };
(async () => {
  const run = async (src, o) => { const L = []; try { const r = await S.run(src, { out: (s) => L.push(s), ...o }); if (r.errors.length) return null; } catch (e) { L.push('STOP'); } return L.join('\n').trim(); };
  let ran = 0, bad = 0, invalid = 0, inWasm = 0, why = {}; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maps-'));
  while (ran < N) {
    structs = rnd(4) === 0;
    const src = program(), js = await run(src, { wasm: false });
    if (js === null) { const e = S.compile(src).errors[0].message; why[e] = (why[e] || 0) + 1; if (++invalid > 40 * N) { console.log(why); process.exit(1); } continue; }
    ran++; const got = { WebAssembly: await run(src, { wasm: 'always' }) };
    if (S.compile(src, { wasm: 'always' }).wasm.fns.includes('go')) inWasm++;
    if (process.env.NATIVE !== '0' && !js.includes('STOP')) {
      const exe = path.join(dir, 'p'), rep = S.nativeReport(S.compile(src, {}).ast);
      if (!rep.ok) got.native = 'NOT NATIVE ' + rep.reason; else { buildNative(S, rep, exe); got.native = spawnSync(exe, { encoding: 'utf8' }).stdout.trim(); }
    }
    for (const k in got) if (got[k] !== js) { if (bad++ < 2) { const x = js.split('\n'), y = got[k].split('\n'), i = x.findIndex((l, j) => l !== y[j]); console.log(`WRONG ${k}\n${src}\nline ${i + 1}: JavaScript ${x[i]}\n${k} ${y.slice(i, i + 6).join('\n')}`); } break; }
  }
  fs.rmSync(dir, { recursive: true });
  console.log(`maps: ${ran} programs, ${bad} wrong; ${inWasm} ran in WebAssembly (${invalid} generated programs weren't valid)`); if (process.env.SHOW) console.log(why);
  process.exit(bad ? 1 : 0);
})();
