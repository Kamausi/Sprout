// Random programs that mix ints and floats: ints where floats are wanted, floats turned into ints, odd
// values (NaN, infinities, -0.0, ints beyond 2^53). Every backend must give the same answers.
//   node tests/numbers_fuzz.js [programs] [seed]        NATIVE=0 leaves native out
const fs = require('fs'), os = require('os'), path = require('path'), { spawnSync } = require('child_process');
const S = require('../src/load.js');
const N = +(process.argv[2] || 40); let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)];
const INTS = ['0', '1', '-3', '7', '100', '9007199254740993', '-9007199254740993', '9223372036854775807'];
const FLOATS = ['0.0', '-0.0', '0.5', '-0.5', '1.0', '2.5', '-2.5', '0.49999999999999994', '3e9', '4503599627370497.5', '9007199254740992.0', '-7.25', '1e-320', 'inf', '-inf', 'nan'];
// an int expression that can't overflow, and a float one; d is how deep
const I = (d) => !d ? pick(['a', 'b', '3', '-2', 'len(ys)']) : pick([() => I(0), () => `min(${I(d - 1)}, ${I(d - 1)})`, () => `max(${I(d - 1)}, ${I(d - 1)})`, () => `(if ${B(d - 1)} { ${I(d - 1)} } else { ${I(d - 1)} })`,
  () => `${pick(['small', 'near'])}(${F(d - 1)})`, () => `(${I(d - 1)} / ${pick(['3', '-7'])})`, () => `(${I(d - 1)} % 10)`, () => `${pick(['floor', 'round', 'int'])}(${I(d - 1)})`])();
const M = (d) => rnd(3) ? F(d) : I(d);      // an int or a float: a float is wanted here
const F = (d) => !d ? pick(['x', 'y', '1.5', '-0.25', '0.0']) : pick([() => F(0), () => `(${F(d - 1)} ${pick(['+', '-', '*', '/'])} ${M(d - 1)})`, () => `(${M(d - 1)} ${pick(['+', '-', '*', '/'])} ${F(d - 1)})`,
  () => `${pick(['min', 'max'])}(${F(d - 1)}, ${M(d - 1)})`, () => `${pick(['min', 'max'])}(${M(d - 1)}, ${F(d - 1)})`, () => `float(${I(d - 1)})`, () => `${pick(['sqrt', 'abs', 'same'])}(${M(d - 1)})`, () => `(-${F(d - 1)})`,
  () => `(if ${B(d - 1)} { ${F(d - 1)} } else { ${M(d - 1)} })`, () => `(ys[${I(d - 1)}] or ${M(d - 1)})`, () => `(P { v: ${M(d - 1)} }).v`, () => `total([${M(d - 1)}, ${M(d - 1)}])`])();
const B = (d) => `${F(d)} ${pick(['<', '<=', '>', '>=', '==', '!='])} ${F(d)}`, cmp = () => `(${M(1)} ${pick(['<', '<=', '>', '>=', '==', '!='])} ${F(1)})`;
// (mostly nobody can see which numbers they are before the program runs, or clang would work out the answers itself)
const HIDDEN = { toString: () => `let zero = if now() < -1.0 { 1 } else { 0 }\nlet ints = [${INTS}]\nlet floats = [${FLOATS}]\n${Array.from({ length: 12 }, () => `run(${[INTS, INTS, FLOATS, FLOATS].map((l, i) => `${i < 2 ? 'ints' : 'floats'}[zero + ${rnd(l.length)}] or ${i < 2 ? '0' : '0.0'}`).join(', ')})`).join('\n')}` };
const program = () => `struct P { v: float }
fn same(x: float) -> float { x }
fn total(xs: [float]) -> float { var s = 0.0; for x in xs { s += x }; s }
fn small(x: float) -> int { if abs(x) < 9e18 { ${pick(['int', 'floor', 'round'])}(x) } else { 5 } }
fn near(x: float) -> int { if x > -1e6 && x < 1e6 { ${pick(['int', 'floor', 'round'])}(x) } else { -1 } }
fn go(a: int, b: int, x: float, y: float) -> float {
  let ys: [float] = [${pick(['a', 'b', '3'])}, ${F(0)}, ${pick(['a', '-2'])}]
  var z: float = ${M(2)}
  z ${pick(['+=', '-=', '*='])} ${M(2)}
  if ${cmp()} { z = ${M(2)} }
  for i in 0..3 { z ${pick(['+=', '*='])} i ${pick(['+', '*'])} ${pick(['0.5', 'x'])}; try { ys[i] = ${M(1)} } else { } }
  let k = ${I(2)}
  print(k, 1.0 / float(k), ${cmp()}, ${cmp()}, ys)
  ${M(3)} ${pick(['+', '-', '*'])} z
}
let inf = 1e308 * 10.0
let nan = inf - inf
fn run(a: int, b: int, x: float, y: float) { let r = go(a, b, x, y); print(r, 1.0 / r) }
${rnd(3) ? HIDDEN : Array.from({ length: 12 }, () => `run(${pick(INTS)}, ${pick(INTS)}, ${pick(FLOATS)}, ${pick(FLOATS)})`).join('\n')}`;
(async () => {
  const run = async (src, o) => { const L = []; try { const r = await S.run(src, { out: (s) => L.push(s), ...o }); if (r.errors.length) return null; } catch (e) { L.push('STOP ' + e.message); } return L.join('\n').trim(); };
  let ran = 0, bad = 0, invalid = 0, inWasm = 0, stops = 0; const why = {}, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'numbers-'));
  while (ran < N) {
    const src = program(), js = await run(src, { wasm: false });
    if (js === null) { const e = S.compile(src).errors[0].message; why[e] = (why[e] || 0) + 1; if (++invalid > 40 * N) { console.log(why); process.exit(1); } continue; }
    ran++; if (js.includes('STOP')) stops++;
    const got = { WebAssembly: await run(src, { wasm: 'always' }) };
    if (S.compile(src, { wasm: 'always' }).wasm.fns.includes('small')) inWasm++;
    if (process.env.NATIVE !== '0') {
      const f = path.join(dir, 'p.spr'); fs.writeFileSync(f, src);
      const c = spawnSync('node', [path.join(__dirname, '../bin/sprout'), 'build', f, '-o', path.join(dir, 'p')], { encoding: 'utf8' });
      const r = c.status ? null : spawnSync(path.join(dir, 'p'), { encoding: 'utf8' });
      got.native = r ? (r.stdout + (r.status ? 'STOP ' + r.stderr : '')).trim() : 'NO BUILD ' + c.stdout + c.stderr;
    }
    for (const k in got) if (got[k] !== js) { if (bad++ < 2) { const x = js.split('\n'), y = got[k].split('\n'), i = x.findIndex((l, j) => l !== y[j]); console.log(`WRONG ${k}\n${src}\nline ${i + 1}: JavaScript ${x[i]}\n${k} ${y.slice(i, i + 3).join('\n')}`); } break; }
  }
  fs.rmSync(dir, { recursive: true });
  console.log(`numbers: ${ran} programs, ${bad} wrong; ${inWasm} used WebAssembly, ${stops} stopped by a number that doesn't fit (${invalid} generated programs weren't valid)`); if (process.env.SHOW) console.log(why);
  process.exit(bad ? 1 : 0);
})();
