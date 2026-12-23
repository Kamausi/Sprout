// Loops that share a list out around a value, as quicksort's inner loop does (planSplit in lanes.js): every way to
// write one, and ways that are nearly one, over lists of many lengths and orders. Native and WebAssembly, with and
// without vectors, against JavaScript: where both counters end, the list, and what a failure undoes.
//   node tests/split_fuzz.js [programs] [seed]        NATIVE=0 leaves native out; VALGRIND=1 checks its memory too
// Each program holds 12 loops, each run on 64 lists. tests/stress.js makes WebAssembly come back after every few blocks.
const S = require('../src/load.js'), { buildNative } = require('../src/native.js');
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const N = +(process.argv[2] || 40); let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
const pick = (a) => a[rnd(a.length)];
const TURN = { '<': '>', '>': '<', '<=': '>=', '>=': '<=' };
// What every program starts with: lists of n numbers, in one of nine orders.
const HEAD = `let nan = float("nan")
let sizes = [1, 2, 6, 7, 8, 9, 10, 12, 15, 16, 17, 20, 24, 25, 31, 33, 40, 55, 56, 57, 62, 63, 64, 65, 66, 71, 72, 73, 80, 90, 100, 119, 120, 121, 126, 127, 128, 129, 130, 136, 150, 180, 190, 191, 192, 193, 194, 200, 230, 255, 256, 257, 300, 321, 400, 511, 640, 700, 1000, 1500, 2100, 3000, 128, 127]
fn make(n: int, kind: int, s0: int) -> [int] {
  var a: [int] = []
  var s = s0
  for k in 0..n {
    s = (s * 16807) % 2147483647
    let r = s / 65536
    let x = if kind == 0 { r } else if kind == 1 { r % 3 } else if kind == 2 { k * 5 } else if kind == 3 { (n - k) * 5 } else if kind == 4 { 7 } else if kind == 5 { r % 40 } else if kind == 6 { if k < n / 2 { k } else { n - k } } else if kind == 7 { k + r % 9 } else { if k % 2 == 0 { 4503599627370497 - r % 2 } else { -4503599627370497 + r % 3 } }
    push(a, x)
  }
  a
}
fn makef(n: int, kind: int, s0: int, nan: float) -> [float] {
  var a: [float] = []
  var s = s0
  for x in make(n, kind, s0) { s = (s * 16807) % 2147483647; push(a, if kind == 1 && s % 4 == 0 { nan } else if kind == 5 && x == 0 { -0.0 } else { float(x) / 2.0 }) }
  a
}
fn mark(h0: int, a: [int]) -> int { var h = h0; for x in a { h = (h * 31 + x % 1000003) % 1000003 }; h }
fn markf(h0: int, a: [float]) -> int { var h = h0; for x in a { h = (h * 31 + (if x != x { 77 } else if x == 0.0 { if 1.0 / x < 0.0 { 5 } else { 6 } } else { floor(x * 2.0) % 1000003 })) % 1000003 }; h }
`;
const SLIPS = 26; let near = 0; const slipped = new Set();
// One loop. `odd`: one thing about it isn't quite right, so that it mustn't be planned, or not the same way.
function loop(k, odd, clause = '') {
  const which = odd ? rnd(SLIPS) : -1, slip = (n, yes, no) => { if (which !== n) return no; near++; slipped.add(n); return yes(); };
  const type = pick(['int', 'int', 'float']), num = (n) => (type === 'float' ? n + '.0' : String(n));
  const early = which === 15 || (![14, 16, 17, 21, 22].includes(which) && rnd(4) === 0), always = early || (![16, 17].includes(which) && rnd(3) > 0), eq = pick(['', '', 'l', 'r']), down = rnd(7) === 0;      // down: the big ones go first
  let L = (down ? '>' : '<') + (eq === 'l' ? '=' : ''), R = (down ? '<' : '>') + (eq === 'r' ? '=' : ''); L = slip(0, () => (L.length > 1 ? L[0] : L + '='), L); [L, R] = slip(1, () => [L[0] + '=', R[0] + '='], [L, R]);
  // what an element falls back to, outside the list: something that stops the search
  const far = num('9007199254740991'), stop = { l: down ? '-' + far : far, r: down ? far : '-' + far };
  const by = pick(['p', 'p', 'p', 'p', num(7)]), by2 = slip(2, () => 'q', by), list2 = slip(3, () => 'b', 'a');
  const cmp = (e, o, b) => (rnd(4) ? `${e} ${o} ${b}` : `${b} ${TURN[o]} ${e}`);
  const lims = (up) => { const out = []; while (rnd(3) === 0 && out.length < 2) out.push(up ? pick(['i < n', 'i <= n', 'n > i', 'i < len(a)', 'i <= j', 'j >= i', 'i <= hi', 'i < hi', 'i <= mid', 'mid > i', 'i < hi1', 'i <= hi1', 'hi2 > i', 'i <= hi2']) : pick(['j >= 0', 'j > -1', '0 <= j', 'j >= i', 'i <= j', 'j >= lo', 'j > lo', 'j > mid', 'mid <= j', 'j > lo1', 'j >= lo1', 'lo2 < j', 'j >= lo2'])); if (rnd(2)) slip(18, () => out.push(pick(['i < j', 'j > i'])), 0); return out; };
  const scan = (up) => {
    const o = up ? L : R, v = up ? by : by2, el = `(${up ? 'a' : list2}[${slip(4, () => (up ? 'i + 1' : 'j - 1'), up ? 'i' : 'j')}] or ${rnd(3) && o.length === 1 ? v : stop[up ? 'l' : 'r']})`;
    const conds = [...lims(up), slip(5, () => `${up ? 'i <= hi' : 'j >= lo'} && !(${el} ${{ '<': '>=', '>': '<=', '<=': '>', '>=': '<' }[o]} ${v})`, cmp(el, o, v))]; if (rnd(3) === 0) conds.reverse();
    return `while ${conds.join(' && ')} { ${up ? 'i += 1' : slip(19, () => 'j += 1', 'j -= 1')} }`;
  };
  const up1 = slip(6, () => 'i += 2', 'i += 1'), down1 = 'j -= 1', steps = () => slip(20, () => [pick([up1, down1])], rnd(2) ? [up1, down1] : [down1, up1]);
  // the swap, done here or by a function of its own
  const [x, y] = rnd(2) ? ['i', 'j'] : ['j', 'i'], fb = rnd(3) ? '' : ` or ${num(1)}`, own = rnd(5) === 0; let helper = '';
  const swap = (() => {
    const [X, Y] = own ? ['x', 'y'] : [x, y], l = `let t = a[${X}]${fb}`, u = `a[${X}] = a[${Y}]${fb}`, v = `a[${Y}] = t`, u2 = `a[${Y}] = a[${X}]${fb}`, v2 = `a[${X}] = t`;
    const xs = slip(7, () => [l, u, `a[${Y}] = t + ${num(1)}`], slip(8, () => [u, `a[${Y}] = ${num(3)}`], slip(9, () => [l, u], slip(10, () => [l, u2, v2], slip(11, () => [l, u, v2], slip(12, () => [l, u2, v], [l, u, v]))))));
    if (!own) return slip(13, () => ['c += 1', ...xs], xs);
    const order = pick([['a', 'x', 'y'], ['x', 'y', 'a'], ['x', 'a', 'y']]), says = { a: `a: [${type}]`, x: 'x: int', y: 'y: int' };
    helper = `fn swap${k}(${order.map((o) => says[o]).join(', ')}) <fails> { ${xs.join('; ')} }\n`; return [`swap${k}(${order.map((o) => ({ a: slip(23, () => 'b', 'a'), x, y })[o]).join(', ')})`];
  })();
  const meet = (o) => (rnd(3) ? `i ${o} j` : `j ${TURN[o]} i`), out = pick(['break', 'break', 'break', `return i * 5 + j`]), head = always ? 'true' : meet(slip(17, () => '<', '<='));
  const scans = rnd(3) ? [scan(true), scan(false)] : [scan(false), scan(true)], all = early ? [...swap] : [...swap, ...steps()], body = [];
  slip(14, () => all.unshift(all.pop()), 0); slip(24, () => all.push(pick(['c += 1', 'c = c * 3 % 1009 + i'])), 0);
  if (early) {
    const [s, t] = steps(), first = scans[0].includes('i += 1') ? [up1, down1] : [down1, up1];
    body.push(...slip(15, () => (rnd(2) ? [...scans, s, t || ''] : [scans[0], ...first, scans[1]]), rnd(2) || which === 20 ? [s, t || '', ...scans] : [first[0], scans[0], first[1], scans[1]]));
  } else body.push(...scans);
  const o = always ? pick(['<=', '<']) : '<=';
  if (always && (rnd(2) || early)) { const o2 = o === '<=' ? '>' : '>='; if (rnd(2)) body.push(`if ${meet(o2)} { ${out} }`, ...all); else body.push(`if ${meet(o)} { ${all.join('; ')} } else { ${out} }`); }
  else body.push(`if ${meet(o)} { ${all.join('; ')} }${always ? ` else { ${out} }` : slip(16, () => ' else { c += 7 }', '')}`);
  slip(22, () => body.push('c += 1'), 0); slip(21, () => body.unshift('c += 1'), 0);
  const twice = rnd(6) === 0 || which === 25;      // inside another loop, which may itself have a copy without checks
  const f = `${helper}fn f${k}(a: [${type}], b: [${type}], p: ${type}, q: ${type}, lo: int, hi: int, n: int) -> int <fails> {
  var i = lo${early ? ' - 1' : ''}
  var j = hi${early ? ' + 1' : ''}
  let mid = (lo + hi) / 2
  let hi1 = hi - 1
  let hi2 = hi - 2
  let lo1 = lo + 1
  let lo2 = lo + 2
  var c = 0
  ${twice ? `for z in 0..${which === 25 ? 3 : 2} { if z == 1 { i = lo${early ? ' - 1' : ''}; j = hi${early ? ' + 1' : ''} }\n  ` : ''}while ${head}${clause} {
    ${body.filter(Boolean).join('\n    ')}
  }${twice ? (which === 25 ? '\n  for w in 0..n { a[w] = a[w] + b[w] % 3 } }'.replace(' % 3', type === 'float' ? '' : ' % 3') : ' }') : ''}
  (i * 4001 + j) * 11 + c
}`;
  const T = type === 'float' ? 'f' : '', call = `f${k}(a, b, p, q, lo, hi, n)`;
  // a list made in the same context, one from before it, one changed before and after, contexts in contexts that fail
  const uses = [`let r = ${call} or -77`, `let r = new${k}(a, b, p, q, lo, hi, n) or -78`, ...Array(3).fill(`let r = und${k}(a, b, p, q, lo, hi, n, s) or -79`)]; let w = 0;
  const at = () => pick(['0', 'n - 1', 'n / 2', '(s % n or 0)', 'hi']), write = () => `a[${at()}] = ${num(rnd(9))}`;
  const act = (d) => pick([write, write, () => `push(a, ${num(4)})`, () => `let w${w++} = pop(a)`, () => 'sort(a)', () => `r = r * 7 % 1000003 + (${call} or -6)`, () => `r = r * 7 % 1000003 + ${call}`,
    ...(d ? Array(4).fill(() => `try { ${acts(d - 1)}; if s % ${1 + rnd(3)} == 0 { fail }; ${write()} } else { r += 3 }`) : [])])(), acts = (d) => Array.from({ length: 1 + rnd(3) }, () => act(d)).join('; ');
  return `${f}
fn new${k}(a0: [${type}], b: [${type}], p: ${type}, q: ${type}, lo: int, hi: int, n: int) -> int <fails> {
  var a: [${type}] = []
  for x in a0 { push(a, x) }
  let r = ${call}
  (mark${T}(r, a) * 3 + r) % 1000003
}
fn und${k}(a: [${type}], b: [${type}], p: ${type}, q: ${type}, lo: int, hi: int, n: int, s: int) -> int <fails> {
  var r = 1
  ${acts(2)}
  ${acts(2)}
  if s % ${2 + rnd(3)} < 2 { fail }
  r
}
fn go${k}(s0: int, sizes: [int], nan: float) -> [int] {
  var out: [int] = []
  var s = s0
  for k in 0..64 {
    s = (s * 16807) % 2147483647
    let n = sizes[k] or 9
    var a = make${T}(n, s / 1024 % 9, s${T && ', nan'})
    let b = make${T}(n, s / 512 % 9, s / 3 + 1${T && ', nan'})
    let p = if s % 9 == 0 { ${type === 'float' ? 'nan' : '-3'} } else if s % 9 == 1 { ${num(9999)} } else { a[s / 64 % n or 0] or ${num(5)} }
    let q = a[s / 128 % n or 0] or ${num(5)}
    var lo = if s / 32 % 3 > 0 { 0 } else { s / 256 % n or 0 }
    var hi = if s / 16 % 3 > 0 { n - 1 } else { lo + (s / 2048 % (n - lo) or 0) }
    if s / 4096 % 40 == 0 { hi = n + 3 }
    if s / 4096 % 40 == 1 { lo = -2 }
    ${pick(uses)}
    push(out, r)
    push(out, mark${T}(7, a))
  }
  out
}
print(${k}, go${k}(${1 + rnd(1e6)}, sizes, nan))`;
}
const program = () => HEAD + Array.from({ length: 12 }, (_, k) => loop(k, k % 2 === 1)).join('\n') + '\n';
const run = async (src, o) => { const out = []; try { await S.run(src, { out: (x) => out.push(x), ...o }); } catch (e) { out.push('! ' + e.message); } return out.join('\n'); };
const why = (js) => js.replace(/^! /m, '');
(async () => {
  let bad = 0, planned = 0, early = 0, stopped = 0, limited = 0; const kinds = new Set(), real = S.planSplit; S.planSplit = (s) => { const r = real(s); if (r) { planned++; if (r.early) early++; if (r.limits.length) limited++; kinds.add(r.ty.k + r.left + r.right); } return r; };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'split-'));
  for (let i = 0; i < N; i++) {
    const at = seed, src = program(), c = S.compile(src, {}), wrong = c.errors[0]; if (process.env.SHOW) { console.log(src); fs.writeSync(2, `seed ${at}\n`); }
    if (wrong) { stopped++; console.log('not a program (seed ' + at + '): line ' + wrong.line + ': ' + wrong.message + '\n' + src.split('\n')[wrong.line - 1]); continue; }
    const js = await run(src, { wasm: false }), got = {};
    if (js.includes('! ')) { stopped++; if (stopped === 1) console.log('stopped (seed ' + at + '): ' + js.slice(-300)); continue; }
    got.wasm = await run(src, {}); const left = (c.ast.wasm.skipped || []).filter((x) => /^(f|new|und|go|swap)\d+$/.test(x.name)); if (left.length || !c.ast.wasm.bytes) { bad++; console.log(`not in WebAssembly, seed ${at}: ${c.ast.wasm.error || left[0].name + ': ' + left[0].reason}`); } got['wasm, no vectors'] = await run(src, { simd: false });
    if (process.env.NATIVE !== '0') {
      const exe = path.join(dir, 'p'), r = S.nativeReport(c.ast); if (!r.ok) { stopped++; console.log('not native (seed ' + at + '): ' + r.reason); continue; }
      buildNative(S, r, exe); const x = cp.spawnSync(exe, { encoding: 'utf8', timeout: 20000 }); got.native = (x.stdout + x.stderr).trimEnd();
      if (process.env.VALGRIND) {      // built for any processor: valgrind can't run the newest instructions
        buildNative(S, r, exe, { portable: true, check: true }); const v = cp.spawnSync('valgrind', ['-q', '--error-exitcode=9', '--leak-check=full', '--errors-for-leak-kinds=definite', exe], { encoding: 'utf8' });
        got['native for any processor'] = v.stdout.trimEnd(); if (v.status !== 0) { bad++; console.log(`valgrind, seed ${at}: ${v.stderr.slice(0, 1500)}`); }
      }
    }
    for (const k in got) if (got[k].trimEnd() !== js.trimEnd()) {
      bad++; const a = js.split('\n'), b = got[k].split('\n'), l = a.findIndex((x, j) => x !== b[j]), n = a[l].split(' ')[0], u = a[l].split(/[ ,[\]]+/), w = (b[l] || '').split(/[ ,[\]]+/), z = u.findIndex((x, j) => x !== w[j]);
      console.log(`WRONG on ${k}, seed ${at}, loop ${n}, list ${(z - 1) >> 1}: ${u.slice(z, z + 2)} but ${w.slice(z, z + 2)}\n${bad < 3 ? src.slice(src.indexOf(`fn f${n}(`), src.indexOf(`fn new${n}(`)) : ''}`);
    }
  }
  // A contract that breaks for one round only: every backend must stop there, so such loops go round by round. (Native's
  // message leaves out the values.)
  let broke = 0;
  for (let i = 0; i < 16; i++) {
    const at = seed, src = HEAD + loop(0, false, pick([` invariant (i * ${1 + rnd(9)} + j) % ${pick([7, 11, 40])} != ${rnd(7)}`, ` invariant (i + j) % 3 == i % 3 || i * j % 5 != 2`, ` decreases (j - i + 9000) % ${pick([50, 97, 9001])}`])) + '\n', js = await run(src, { wasm: false }), got = { wasm: await run(src, {}) }, c = S.compile(src, {}); if (c.errors.length) { stopped++; console.log(c.errors[0].message); continue; }
    if (js.includes('! ')) broke++;
    if (process.env.NATIVE !== '0' && i < 5) { const exe = path.join(dir, 'p'); buildNative(S, S.nativeReport(c.ast), exe); const x = cp.spawnSync(exe, { encoding: 'utf8', timeout: 20000 }); got.native = x.stdout + x.stderr; }
    for (const k in got) if (why(got[k]).trimEnd() !== (k === 'native' ? why(js).replace(/ with .*/, '') : why(js)).trimEnd()) { bad++; console.log(`WRONG on ${k}, a contract, seed ${at}: ${js.slice(-200)}\nbut ${got[k].slice(-200)}`); }
  }
  fs.rmSync(dir, { recursive: true });
  console.log(`${N} programs, ${planned} loops planned (${early} with the steps first, ${limited} with limits, ${kinds.size} kinds), ${near} slips of ${slipped.size} kinds, ${broke} broken contracts, ${stopped} that don't compile or stop, ${bad} wrong`); process.exitCode = bad || stopped || planned < N * 8 || broke < 3 ? 1 : 0;
})();
