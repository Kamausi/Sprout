// Loops that look for a place in a list, and loops that do something only where a list of bools says so
// (planScan and planSkip in lanes.js): native and WebAssembly, with and without
// vectors, against JavaScript. Native needs clang; NATIVE=0 leaves it out.
//   node tests/scan_fuzz.js [programs] [seed]        (each program holds 30 searches, each run from many places)
const S = require('../src/load.js'), { buildNative } = require('../src/native.js');
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const N = +(process.argv[2] || 40); let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
const pick = (a) => a[rnd(a.length)];
function visit(k) {
  const not = rnd(2) ? '!' : '', most = rnd(4) > 0, len = pick([0, 1, 7, 8, 9, 15, 16, 17, 40, 90]), hit = pick([3, 10, 30, 1000]), w = rnd(3) > 0;
  const items = Array.from({ length: len }, () => String((rnd(hit) === 0) === !not));
  const change = () => pick(['', '', 'xs[i] = !xs[i]', `if i + ${1 + rnd(9)} < len(xs) { xs[i + ${1 + rnd(3)}] = ${rnd(2) ? 'true' : 'false'} }`, 'for j in i..len(xs) { if j % 5 == 0 { xs[j] = !xs[j] } }', w ? 'i += 2' : 'h += n', w ? 'if i % 7 == 3 { i += 9 }' : 'xs[0] = !xs[0]', w ? 'n -= 1' : 'h += 5', `if h % ${2 + rnd(5)} == 0 { break }`, `if h % ${2 + rnd(5)} == 0 { return h }`, 'if len(xs) < 95 { push(xs, h % 2 == 0) }']);
  const body = `for z in 0..2 { h = (h * 31 + i + z + 9) % 1000003 }; ${change()}`, test = `if ${not}xs[i] { ${body} }`;
  const loop = w ? `var i = a\n  while i ${pick(['<', '<='])} ${pick(['n', 'n', '20'])} { ${test}\n    i += 1 }\n  h = h * 3 + i` : `for i in a..n { ${test} }`;
  const end = pick([len, len, len - 1, len - 3, len + 1, len + 9, 0]);
  return `fn f${k}(xs: [bool], a: int, n0: int) -> int <fails> {\n  var h = 7\n  var n = n0\n  ${loop}\n  h\n}
fn go${k}() { for a in ${pick(['-2', '0', '0', '0'])}..${pick([3, 12])} { var xs${len ? '' : ': [bool]'} = [${items.join(', ')}]; print(f${k}(xs, a, ${end}) or -5, xs) } }
go${k}()`;
}
function search(k) {
  if (!rnd(4)) return visit(k);
  const type = pick(['int', 'int', 'float', 'bool']), up = rnd(2), c = pick([0, 0, 0, 1, 2, 5]), minus = rnd(2), at = c ? (minus ? `i - ${c}` : rnd(2) ? `i + ${c}` : `${c} + i`) : 'i';
  const long = !rnd(3), few = long ? 60 : rnd(3) ? 12 : 3, item = { int: () => (rnd(few) ? pick(['3', '3', '4']) : pick(['9', '-2', '9007199254740991'])), float: () => (rnd(few) ? pick(['3.0', '3.0', '-0.0']) : pick(['nan', '9.5', '-2.5', '0.0'])), bool: () => (rnd(few) ? 'true' : 'false') }[type];
  const by = { int: () => pick(['p', '4', '3', 'p']), float: () => pick(['p', '3.0', 'p', '-0.0']), bool: () => pick(['p', 'true']) }[type](), other = { int: () => pick(['0', '9', 'p']), float: () => pick(['0.0', '9.0', 'nan', 'p']), bool: () => pick(['true', 'false', 'p']) }[type]();
  const el = `(xs[${at}] or ${other})`, op = pick(type === 'bool' ? ['==', '!='] : ['<', '<=', '>', '>=', '==', '!=', '<', '>']);
  let test = type === 'bool' && rnd(2) ? el : rnd(4) ? `${el} ${op} ${by}` : `${by} ${op} ${el}`; if (!rnd(4)) test = `!(${test})`;
  // a limit always: what the element falls back to may hold for ever outside the list
  const hard = up ? pick(['i < n + 7', 'i <= n', 'n > i', 'i < len(xs)', 'len(xs) >= i', 'i < n - 3', 'i < 9', 'i < n', 'i < n']) : pick(['i > -7', 'i >= 0', '0 <= i', 'i > q', '-3 < i']);
  const conds = [`${hard}`, test]; if (!rnd(3)) conds.push(up ? pick(['i < q + 9', 'i <= n']) : pick(['i >= q', 'i > -2'])); if (!rnd(12)) conds.push(up ? pick(['i > q', 'i >= k0']) : pick(['i < n', 'q >= i']));      // a limit on the wrong side
  if (rnd(2)) conds.reverse();
  const len = long ? pick([40, 61, 90]) : pick([0, 1, 3, 4, 5, 8, 11, 12, 13, 24, 40]), p = item();
  const items = Array.from({ length: len }, item); if (long && rnd(2)) { const x = item(), y = item(), cut = rnd(len); items.forEach((_, j) => { items[j] = j < cut ? x : y; }); }   // all the same, then all the same
  const inner = `while ${conds.join(' && ')} { i ${up ? '+=' : '-='} 1 }`;
  // several from each place, so that the searches there come to be trusted; then from others
  return `fn f${k}(xs: [${type}], p: ${type}, n: int, q: int, k0: int, nan: float) -> int {
  var h = 7
  for s in 0..${rnd(3) ? 60 : 200} {
    var i = ${pick(['(s % (n + 9) or 0) - 4', '(s * 7 % (n + 3) or 0) - 1', '(if s % 40 < 30 { q } else { s % (n + 2) or 0 })', up ? '0' : 'n - 1', 's / 12', up ? 's % 3' : 'n - s % 4'])}
    ${rnd(4) ? inner : `for z in 0..2 { ${inner}; h = (h * 3 + i) % 1000003; i ${up ? '+=' : '-='} 1 }`}
    h = (h * 31 + i + 50) % 1000003
  }
  h
}
print(f${k}([${items.join(', ')}], ${p}, ${rnd(5) ? len : pick([0, 6, 30])}, ${pick([0, 1, 2, 5, 9])}, ${pick([-1, 0, 2])}, nan))`;
}
const program = () => `let nan = float("nan")\n${Array.from({ length: 30 }, (_, k) => search(k)).join('\n')}\n`;
// Every comparison, either way round, negated or not, up and down: a long run where it holds, then one where it doesn't.
function everyOne() {
  const out = ['let nan = float("nan")'], js = { '<': (a, b) => a < b, '<=': (a, b) => a <= b, '>': (a, b) => a > b, '>=': (a, b) => a >= b, '==': (a, b) => a === b, '!=': (a, b) => a !== b }; let k = 0;
  for (const type of ['int', 'float', 'bool']) for (const op of type === 'bool' ? ['==', '!='] : Object.keys(js)) for (const flip of [0, 1]) for (const not of [0, 1]) for (const up of [0, 1]) {
    const vals = type === 'bool' ? [true, false] : type === 'int' ? [3, 4, 9] : [3, 4, 9, NaN], by = type === 'bool' ? true : 4, holds = (v) => (flip ? js[op](by, v) : js[op](v, by)) !== !!not;
    const show = (v) => (type !== 'float' ? String(v) : v !== v ? 'nan' : v + '.0'), yes = vals.filter(holds), no = vals.filter((v) => !holds(v)); if (!yes.length || !no.length) continue;
    const el = `(xs[i] or ${show(no[0])})`, test = flip ? `p ${op} ${el}` : `${el} ${op} p`;
    for (const y of yes) for (const n of no) {
      const xs = Array.from({ length: 54 }, (_, j) => show((up ? j < 27 : j >= 27) ? y : n)); k++;
      out.push(`fn g${k}(xs: [${type}], p: ${type}) -> int {\n  var h = 0\n  for s in 0..12 { var i = ${up ? 's' : '53 - s'}; while ${not ? `!(${test})` : test} { i ${up ? '+=' : '-='} 1 }; h = h * 3 + i }\n  h\n}\nprint(g${k}([${xs.join(', ')}], ${show(by)}))`);
    }
  }
  return out.join('\n') + '\n';
}
// Every way to visit what's on, with every short list, every end near the list's own, and one place on (or none).
// What's left in memory past a list's end looks like more of the same, so reading too far shows.
function everyVisit() {
  const out = ['fn make(len: int, p: int, on: bool) -> [bool] { var xs: [bool] = []; for i in 0..len { push(xs, (i == p) == on) }; for i in 0..9 { push(xs, !on) }; for i in 0..9 { pop(xs) or !on }; xs }']; let k = 0;
  for (const not of ['', '!']) for (const other of ['', ' else { h += 1 }']) for (const how of ['for', '<', '<=']) {
    const test = `if ${not}xs[i] { for z in 0..2 { h = (h * 31 + i + z + 9) % 1000003 } }${other}`; k++;
    out.push(`fn v${k}(xs: [bool], a: int, n: int) -> int <fails> {
  var h = 7
  ${how === 'for' ? `for i in a..n { ${test} }` : `var i = a\n  while i ${how} n { ${test}\n    i += 1 }\n  h = h * 3 + i`}
  h
}
for len in 0..19 {
  var all = 0
  for p in 0..len + 1 { let xs = make(len, p, ${!not}); for n in len - 2..len + 3 { for a in -2..2 { all = (all * 7 + (v${k}(xs, a, n) or -5)) % 1000000007 } } }
  print(${k}, len, all)
}`);
  }
  return out.join('\n') + '\n';
}
const run = async (src, o) => { const out = []; try { await S.run(src, { out: (x) => out.push(x), ...o }); } catch (e) { out.push('! ' + e.message); } return out.join('\n'); };
(async () => {
  let bad = 0, planned = 0, stopped = 0; const real = S.planScan; S.planScan = (s) => { const r = real(s); if (r) planned++; return r; };
  let skips = 0; const real2 = S.planSkip; S.planSkip = (s) => { const r = real2(s); if (r) skips++; return r; };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scan-'));
  for (let i = -2; i < N; i++) {
    const at = seed, src = i === -2 ? everyVisit() : i < 0 ? everyOne() : program(), c = S.compile(src, {}), wrong = c.errors[0]; if (wrong) { stopped++; console.log('not a program: line ' + wrong.line + ': ' + wrong.message); continue; }
    const js = await run(src, { wasm: false }), got = {};
    if (js.includes('! ')) { stopped++; if (stopped === 1) console.log('stopped (seed ' + at + '): ' + js.slice(-300)); continue; }
    got.wasm = await run(src, {}); got['wasm, no vectors'] = await run(src, { simd: false });
    if (process.env.NATIVE !== '0') { const exe = path.join(dir, 'p'), r = S.nativeReport(c.ast); buildNative(S, r, exe); const x = cp.spawnSync(exe, { encoding: 'utf8', timeout: 20000 }); got.native = (x.stdout + x.stderr).trimEnd(); }
    for (const k in got) if (got[k].trimEnd() !== js.trimEnd()) { bad++; const a = js.split('\n'), b = got[k].split('\n'), l = a.findIndex((x, j) => x !== b[j]); console.log(`WRONG on ${k}, seed ${at}, line ${l + 1}: ${a[l]} but ${b[l]}\n${(src.split('\nfn ')[l + 1] || '').slice(0, 700)}`); if (bad > 3) process.exit(1); }
  }
  fs.rmSync(dir, { recursive: true });
  console.log(`${N} programs, ${planned} searches and ${skips} visits planned, ${stopped} programs that don't compile, ${bad} wrong`); process.exitCode = bad || stopped || planned < N * 20 || skips < N * 5 ? 1 : 0;
})();
