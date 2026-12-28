// Random functions with contracts that are checked as they run (requires, ensures, assert, invariant,
// decreases, old, forall, exists). WebAssembly must agree with JavaScript on every result and on
// which contract broke, with which values. Then CASES: one small program for each thing that can break.
//   node tests/contracts_fuzz.js [programs] [seed]        NATIVE=60: that many of the programs natively too, and all the cases (0: none; 20 if not given)
// Native code leaves contracts that read lists to JavaScript until they're proven, stops where a contract's own sums don't fit in 64 bits
// (JavaScript works them out exactly), and doesn't say with which values a contract broke.
const path = require('path'), fs = require('fs'), os = require('os'), { spawnSync } = require('child_process');
const dir = process.env.SPROUT || path.join(__dirname, '..'), S = require(path.join(dir, 'src/load.js')), { buildNative } = require(path.join(dir, 'src/native.js'));
const toJS = S.toJS; S.toJS = (...a) => { const t = toJS(...a), end = '.then(() => Promise.all($tasks))'; if (t.split(end).length !== 2) throw new Error('where does a program end?'); return t.replace(end, () => `${end}.then(() => { if ($D) $out('a context for undoing stays open'); })`); };
const N = +(process.argv[2] || 1500); let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)];
const LOOP = 'for i in 0..n { t += i }';   // a loop, so that JavaScript enters WebAssembly on its own
const CASES = {   // name: [program, what it must end with (part of the message, or the last line)]
  requires: [`fn f(n: int) -> int requires n > 3 { var t = 0; ${LOOP}; t }\nprint(f(4))\nprint(f(3))`, 'requires n > 3'],
  'requires, called from inside': [`fn f(n: int) -> int requires n < 90 { n + 1 }\nfn g(n: int) -> int { var t = 0; for i in 0..n { t += f(i) }; t }\nprint(g(90))\nprint(g(91))`, "requires n < 90 of 'f'"],
  'ensures at the end': [`fn f(n: int) -> int ensures result < 7 { var t = 0; ${LOOP}; t }\nprint(f(4))\nprint(f(5))`, 'ensures result < 7'],
  'ensures at a return': [`fn f(n: int) -> int ensures result < 7 { var t = 0; ${LOOP}; if t > 5 { return t }; 0 }\nprint(f(4))\nprint(f(5))`, 'ensures result < 7'],
  'ensures at a return from a long loop': [`fn f(n: int, m: int) -> int ensures result != 60000 { for i in 0..n { if i == m { return i } }; 0 }\nprint(f(90000, 59999))\nprint(f(90000, 60000))`, 'ensures result != 60000'],
  'ensures at a return inside try': [`fn f(xs: [int], n: int) -> int ensures xs[0] == result { var t = 0; ${LOOP}; try { xs[0] = t; if n > 4 { return 1 }; xs[9] = 1 } else { }; 0 }\nlet xs = [0]\nprint(f(xs, 3), xs)\nprint(f(xs, 5))`, 'ensures xs[0] == result'],
  'ensures of nothing returned': [`fn f(xs: [int], n: int) ensures len(xs) < 5 { for i in 0..n { push(xs, i) } }\nlet xs: [int] = []\nf(xs, 4)\nprint(xs)\nf(xs, 1)`, 'ensures len(xs) < 5'],
  'ensures an inout struct': [`struct P { x: int }\nfn f(p: inout P, n: int) ensures p.x == old(p.x) + n { for i in 0..n { if p.x != 5 { p.x += 1 } } }\nvar p = P { x: 0 }\nf(&p, 5)\nprint(p.x)\nf(&p, 1)`, 'ensures p.x == old(p.x) + n'],
  'a failure skips ensures': [`fn f(n: int) -> int <fails> ensures n == 0 { var t = 0; ${LOOP}; if t > 0 { fail }; t }\nprint(f(0) or 1)\nprint(f(5) or 7)`, '7'],
  assert: [`fn f(n: int) -> int { var t = 0; ${LOOP}; assert t != 10; t }\nprint(f(4))\nprint(f(5))`, 'assert t != 10'],
  'while invariant': [`fn f(n: int) -> int { var t = 0; while t < n invariant t <= 9 { t += 2 }; t }\nprint(f(8))\nprint(f(9))`, 'invariant t <= 9'],
  'invariant after continue': [`fn f(n: int) -> int { var t = 0; while t < n invariant t != 4 { t += 1; if t == 4 { continue }; t += 0 }; t }\nprint(f(3))\nprint(f(5))`, 'invariant t != 4'],
  'invariant before the condition': [`fn f(n: int, xs: [int]) -> int { var t = 0; while t < n invariant t < 5 { t += 1 }; t }\nprint(f(4, [1]))\nprint(f(5, [1]))`, 'invariant t < 5'],
  'for invariant': [`fn f(n: int) -> int { var t = 0; for i in 0..n invariant t <= 3 { t += i }; t }\nprint(f(3))\nprint(f(5))`, 'invariant t <= 3'],
  'for each invariant': [`fn f(xs: [int]) -> int { var t = 0; for x in xs invariant t + x < 9 { t += x }; t }\nprint(f([1, 2, 3]))\nprint(f([4, 5]))`, 'invariant t + x < 9'],
  'invariant for each character': [`fn f(s: str) -> int { var n = 0; for c in s invariant n < 3 { if c == "x" { continue }; n += 1 }; n }\nprint(f("abx"))\nprint(f("abéd"))`, 'invariant n < 3'],
  'invariant for each key': [`fn f(n: int) -> int { var m: map[int] = dict(); for i in 0..n { m[str(i)] = i }; var t = 0; for k in m invariant t < 3 { t += m[k] or 9 }; t }\nprint(f(3))\nprint(f(4))`, 'invariant t < 3'],
  'invariant for each part': [`fn f(s: str) -> int { var n = 0; for w in split(s, ",") invariant n < 5 { n += len(w) }; n }\nprint(f("a,bc"))\nprint(f("a,bc,def,g"))`, 'invariant n < 5'],
  'invariant while changing each': [`struct Q { a: int }\nfn f(xs: [Q]) -> int { var t = 0; for &x in xs invariant t < 7 { x.a += 1; t += x.a }; t }\nprint(f([Q { a: 1 }, Q { a: 2 }]))\nprint(f([Q { a: 1 }, Q { a: 2 }, Q { a: 3 }, Q { a: 4 }]))`, 'invariant t < 7'],
  'invariant in a long loop': [`fn f(n: int) -> int { var t = 0; while t < n invariant t != 100000 { t += 1 }; t }\nprint(f(99999))\nprint(f(100000))`, 'invariant t != 100000'],
  'decreases below zero': [`fn f(n: int) -> int { var t = n; while t > 0 - 3 decreases t { t -= 1 }; t }\nprint(f(0 - 5))\nprint(f(2))`, 'measure = -1, before = 0'],
  'decreases standing still': [`fn f(n: int) -> int { var t = n; var c = 0; while t > 0 decreases t { c += 1; if t != 3 || c > 50 { t -= 1 } }; c }\nprint(f(2))\nprint(f(5))`, 'measure = 3, before = 3'],
  'decreases in a long loop': [`fn f(n: int) -> int { var t = n; while t > 0 decreases t { if t == 9 && n > 100 { t += 5 }; t -= 1 }; t }\nprint(f(50))\nprint(f(90000))`, 'measure = 13, before = 9'],
  'decreases starts again': [`fn f(n: int) -> int { var c = 0; for i in 0..n { var t = i; while t > 0 decreases t { t -= 1; c += 1 } }; c }\nprint(f(50))`, '1225'],
  'an int too big for the check': [`fn f(n: int) -> int requires n * n > 0 { var t = 0; for i in 0..9 { t += n % 10 }; t }\nprint(f(4000000000))\nprint(f(9007199254740991))`, '9'],
  'a check that would wrap': [`fn f(n: int) -> int requires n * n * n * n < 0 { var t = 0; ${LOOP}; t }\nprint(f(60000))`, 'requires n * n * n * n < 0'],
  'reading outside an array': [`fn f(xs: [int], n: int) -> int requires xs[n] >= 0 { var t = 0; for x in xs { t += x }; t }\nprint(f([1, 2], 1))\nprint(f([1, 2], 2))`, 'requires xs[n] >= 0'],
  'reading outside an array, not': [`fn f(xs: [int], n: int) -> int requires !(xs[n] < 0) { var t = 0; for x in xs { t += x }; t }\nprint(f([1, 2], 1))\nprint(f([1, 2], 2))`, 'requires !(xs[n] < 0)'],
  'a fallback inside a contract': [`fn f(xs: [int], n: int) -> int requires (xs[n] or 5) == 5 { var t = 0; for x in xs { t += x }; t }\nprint(f([1, 2], 7))\nprint(f([1, 2], 0))`, 'requires (xs[n] or 5) == 5'],
  forall: [`fn f(xs: [int]) -> int requires forall i in 1..len(xs): xs[i - 1] <= xs[i] { var t = 0; for x in xs { t += x }; t }\nprint(f([]), f([3]), f([1, 2, 2]))\nprint(f([1, 2, 1]))`, 'requires forall'],
  exists: [`fn f(xs: [int], k: int) -> int requires exists i in 0..len(xs): xs[i] == k { var t = 0; for x in xs { t += x }; t }\nprint(f([1, 2], 2), f([1, 2], 1), f([2], 2))\nprint(f([3], 2))`, 'requires exists'],
  'a forall inside a forall': [`fn f(xs: [int]) -> int requires forall i in 0..len(xs): forall j in 0..i: xs[i] != xs[j] { len(xs) }\nfn g(n: int) -> int { let xs: [int] = []; for i in 0..n { push(xs, i % 6) }; f(xs) }\nprint(g(6))\nprint(g(7))`, 'requires forall'],
  'old number': [`fn f(xs: [int], n: int) ensures xs[0] == old(xs[0]) + n { for i in 0..n { try { xs[0] += 1 } else { } }; if n == 4 { push(xs, pop(xs) or 0); try { xs[0] += 1 } else { } } }\nlet xs = [5]\nf(xs, 3)\nprint(xs)\nf(xs, 4)`, 'ensures xs[0] == old(xs[0]) + n'],
  'old length': [`fn f(xs: [int], n: int) ensures len(xs) == len(old(xs)) + n { for i in 0..n { if i != 5 { push(xs, i) } } }\nlet xs = [5]\nf(xs, 3)\nprint(xs)\nf(xs, 6)`, 'ensures len(xs) == len(old(xs)) + n'],
  'old struct in an array': [`struct P { x: int }\nfn f(ps: [P], n: int) ensures ps[0].x == old(ps[0].x) + n { for i in 0..n { try { ps[0].x += 1 } else { } } }\nlet ps = [P { x: 2 }]\nf(ps, 3)\nprint(ps)\nf([], 1)`, 'ensures ps[0].x'],
  'old global': [`var g = 1\nfn f(n: int) ensures g == old(g) + n { for i in 0..n { if g < 9 { g += 1 } } }\nf(3)\nprint(g)\nf(8)`, 'ensures g == old(g) + n'],
  'decreases that reads outside an array': [`fn f(xs: [int], n: int) -> int { var t = n; while t > 0 decreases xs[t] { t -= 1 }; t }\nprint(f([0, 1, 2], 2))\nprint(f([0, 1, 2], 3))`, 'decreases xs[t]'],
  'old that reads outside an array': [`fn f(xs: [int], n: int) -> int <fails> ensures result > old(xs[n]) { var t = 0; for x in xs { t += x }; t }\nprint(f([1, 2], 1) or 5)\nprint(f([1, 2], 2) or 5)`, 'ensures result > old(xs[n])'],
  'old of every element': [`fn f(xs: [int]) ensures forall i in 0..len(xs): xs[i] == old(xs[i]) + 1 { for i in 0..len(xs) { try { xs[i] += 1 } else { } }; if len(xs) > 2 { try { xs[1] = 0 } else { } } }\nlet xs = [1, 2]\nf(xs)\nprint(xs)\nf([1, 2, 3])`, 'ensures forall'],
  'a contract that calls a function': [`fn small(xs: [int]) -> bool <pure> { for x in xs { if x > 9 { return false } }; true }\nfn f(xs: [int], n: int) -> int { for i in 0..n invariant small(xs) { push(xs, i) }; len(xs) }\nprint(f([], 10))\nprint(f([], 12))`, 'invariant small(xs)'],
  'maps are put back': [`fn f(m: map[int], n: int) -> int ensures result != 6 { var t = 0; for i in 0..n { m["a"] = (m["a"] or 0) + 1; t += i }; t }\nlet m: map[int] = dict()\nprint(f(m, 3), m)\nprint(f(m, 4))`, 'm = {"a": 7}'],
  'arrays are put back': [`fn f(xs: [int], n: int) -> int ensures result != 6 { var t = 0; for i in 0..n { push(xs, i); t += i }; t }\nlet xs: [int] = []\nprint(f(xs, 3), xs)\nprint(f(xs, 4))`, 'xs = [0, 1, 2, 0, 1, 2, 3]'],
  'indexes checked once': [`fn f(xs: [int], n: int) -> int { var t = 0; for i in 0..n invariant xs[i + 1] > 0 { try { xs[i] += 1 } else { }; t += xs[i] or 0 }; t }\nprint(f([1, 1, 1], 2))\nprint(f([1, 1, 1], 3))`, 'invariant xs[i + 1] > 0'],
  'pop then push, undone': [`fn f(xs: [int], n: int) -> int { var t = 0; for i in 0..n { try { t += pop(xs); push(xs, 90 + i); fail } else { t += 1 } }; t }\nlet xs = [1, 2, 3]\nprint(f(xs, 2))\nprint(xs)`, '[1, 2, 3]'],
  'leaving a try early, often': [`fn f(xs: [int], k: int) -> int { try { xs[0] = xs[0] + 1; if k % 2 == 0 { return 1 }; xs[1] = xs[1] + 1 } else { }; 0 }\nfn g(n: int) -> int { let xs = [0, 0]; var t = 0; for i in 0..n { t += f(xs, i); try { xs[0] = xs[0] + 1; if i % 3 == 0 { continue }; xs[1] = xs[1] + 1; if i > 99990 { break }; xs[1] = xs[1] + 1 } else { } }; t }\nprint(g(99999))`, '49996'],
  'an endless loop with an invariant': [`fn f(n: int) -> int { var t = 0; while t < n invariant t >= 0 { if t < 5 { t += 1 } }; t }\nprint(f(5))\nprint(f(6))`, 'never ends'],
};
// ---- random programs ----
let vars = [], fresh = 0, result = false, atEnd = false;
const big = () => pick(['2', '3', '7', '50', '1000', '100000', '4503599627370496', '9007199254740991']);
function int(d) {
  const k = rnd(d > 0 ? 12 : 4);
  if (k < 3) return pick(vars); if (k === 3) return rnd(4) ? String(rnd(9)) : big();
  if (k === 4) return 'len(xs)'; if (k === 5) return `(xs[${int(d - 1)}] or ${rnd(5)})`; if (k === 6) return 'p.a';
  if (k === 7) return `(${int(d - 1)} % ${2 + rnd(9)})`; if (k === 8) return `(${int(d - 1)} / ${2 + rnd(5)})`;
  return `(${int(d - 1)} ${pick(['+', '-', '*'])} ${int(d - 1)})`;
}
const cmp = (d) => `${int(d)} ${pick(['<', '<=', '>', '>=', '!=', '=='])} ${int(d)}`;
function clause(d) {   // most hold most of the time: programs should get past a few
  const k = rnd(20), e = int(d);
  if (k < 7) return `${e} ${pick(['<', '!=', '<='])} ${pick(['1000000', '4503599627370496', '9007199254740991'])}`;
  if (k === 7) return `(${cmp(d)} || ${clause(d)})`; if (k === 8) return `(${clause(d)} && ${clause(d)})`;
  if (k === 9) return `!(${e} > ${pick(['90000', '9007199254740991'])})`;
  if (k === 10) return `xs[${rnd(3)}] != ${40 + rnd(60)}`;
  if (k < 14) { const v = 'q' + fresh++; vars.push(v); const c = rnd(3) ? `xs[${v}] ${pick(['<', '!='])} ${big()}` : clause(0); vars.pop(); return k < 13 ? `(forall ${v} in ${pick(['0', '0', '1', '-1'].slice(0, rnd(6) ? 3 : 4))}..${pick(['len(xs)', '3', 'n % 5'])}: ${c})` : `(len(xs) < 2 || exists ${v} in 0..len(xs): ${c})`; }
  if (k === 14) return `fine(xs, ${int(0)})`; if (k === 15) return `p.b >= ${pick(['0.0', '-1.5'])}`;
  if (k === 16) return cmp(d);
  if (atEnd && k > 16) { atEnd = false; const o = pick([`p.a >= old(p.a) - ${rnd(90)}`, `len(xs) >= len(old(xs))`, `len(xs) != old(len(xs)) + ${rnd(5)}`, `xs[0] != old(xs[0]) + ${rnd(4)}`, `old(${int(1).replace(/result/g, 'n')}) < 1000000`]); atEnd = true; return o; }
  return `${pick(vars)} * 2 >= ${pick(vars)} - 1000`;
}
const inv = () => (rnd(3) ? '' : ` invariant ${clause(1)}`);
function stmt(d, loop) {
  const k = rnd(d > 0 ? 17 : 8), V = pick(['t', 'u']);
  if (k < 3) return `${V} ${pick(['=', '+=', '-='])} ${int(1)}`; if (k === 3) return `assert ${clause(1)}`;
  if (k === 4) return `try { xs[${int(0)}] ${pick(['=', '+='])} ${int(1)} } else { }`; if (k === 5) return pick([`push(xs, ${int(0)})`, `${V} = pop(xs) or 1`, `p.a += ${rnd(5)}`]);
  if (k === 6) return `p.b = float(${int(0)} % 7)`; if (k === 7) return loop ? `if ${cmp(1)} { ${pick(['break', 'continue', `return ${int(1)}`])} }` : `if ${cmp(1)} { return ${int(1)} }`;
  if (k < 10) return `if ${cmp(1)} { ${body(d - 1, loop)} } else { ${body(d - 1, loop)} }`;
  if (k < 12) return `try { ${body(d - 1, loop)}; if ${cmp(1)} { ${pick(['fail', `return ${int(0)}`])} }; xs[${int(0)}] = 1 } else { ${V} += 1 }`;
  if (k < 14) { const v = 'i' + fresh++, h = pick(['n', '4', 'len(xs) % 9', '3']), c = inv(); vars.push(v); const s = `for ${v} in 0..${h}${rnd(2) ? c : inv()} { ${body(d - 1, true)} }`; vars.pop(); return s; }
  const v = 'w' + fresh++; vars.push(v);
  const dec = rnd(3) ? ` decreases ${rnd(6) ? v : `${v} + ${int(0)} % 3`}` : '', step = !dec || rnd(12) ? `${v} -= 1` : `${v} -= u % 2`;   // only a decreases clause stops the second one
  const s = `var ${v} = ${pick(['n', '5', 't % 9'])}; while ${v} > ${rnd(9) ? 0 : -2}${inv()}${dec} { ${step}; ${body(d - 1, true)} }`;
  vars.pop(); return `if true { ${s} }`;
}
const body = (d, l) => Array.from({ length: 1 + rnd(3) }, () => stmt(d, l)).join('; ');
function program() {
  const one = (name, call) => {
    vars = ['n', 'k']; const req = Array.from({ length: rnd(3) }, () => ` requires ${clause(1)}`).join('');
    vars = ['n', 'k', 'result']; atEnd = true; const ens = Array.from({ length: rnd(3) }, () => ` ensures ${clause(1)}`).join(''); atEnd = false;
    vars = ['n', 'k', 't', 'u'];
    return `fn ${name}(xs: [int], p: inout P, n: int, k: int) -> int${req}${ens} {\n  var t = 0\n  var u = 1\n  ${body(2, false)}\n${call}  ${body(1, false)}\n  t + u\n}`;
  };
  const calls = Array.from({ length: 4 }, () => `print(f(xs, &p, ${pick([0, 1, 3, 6, 12])}, ${pick([0, 2, 5, 77, 90000, 3037000500])}), xs, p.a, p.b)`);
  return `struct P { a: int, b: float }\nfn fine(xs: [int], k: int) -> bool <pure> { for x in xs { if x > 5000000 + k * k { return false } }; true }\n${one('g', '')}\n${one('f', rnd(2) ? `  for z in 0..3 { t += g(xs, &p, z, k) % 100 }\n` : '')}\nlet xs = [1, 2, 3]\nvar p = P { a: 1, b: 0.5 }\n${calls.join('\n')}`;
}
(async () => {
  let ran = 0, bad = 0, invalid = 0, broke = 0, stats = { calls: 0, bails: 0 }, onJs = 0;
  const run = async (src, o) => { const L = []; let n = 0; try { const r = await S.run(src, { out: (s) => { L.push(s); }, host: { wasmStats: o.wasm === false ? {} : stats }, ...o }); if (r.errors.length) return null; } catch (e) { L.push('STOP ' + e.message); } return L.join('\n'); };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'contracts-')); let native = +(process.env.NATIVE || 20), built = 0, stricter = 0;
  const values = (l) => (/^STOP contract broken/.test(l) ? l.replace(/(\(line \d+\)) with .*$/, '$1') : l), same = (a, b) => a.split('\n').map(values).join('\n').trim() === b.split('\n').map(values).join('\n').trim();
  function natively(what, src, js) {      // whether this program can be native at all
    const rep = S.nativeReport(S.compile(src, { wasm: false }).ast), exe = path.join(tmp, 'p'); if (!rep.ok) return false;
    buildNative(S, rep, exe, {}); built++;
    const r = spawnSync(exe, { encoding: 'utf8', timeout: 20000 }), got = r.stdout + (r.status || r.signal ? 'STOP ' + (r.stderr.trim() || r.signal) : '');
    if (/STOP integer overflow/.test(got) && !/STOP integer overflow/.test(js) && js.startsWith(r.stdout)) stricter++; else if (!same(js, got)) wrong(what + ' natively', src, js, got);
    return true;
  }
  const modes = [{ wasm: 'always' }, {}, { wasm: 'always', wasmNoChunk: true }];
  const wrong = (what, src, want, got) => { if (bad++ < 3) console.log(`WRONG ${what}\n${src}\nwant ${String(want).slice(-600)}\ngot  ${String(got).slice(-600)}`); };
  for (const name in CASES) {
    const [src, want] = CASES[name], c = S.compile(src, { wasm: 'always' }), js = await run(src, { wasm: false });
    if (js === null || !js.split('\n').pop().includes(want)) { wrong('case: ' + name, src, want, js === null ? c.errors.map((e) => e.message).join('; ') : js); continue; }
    const onlyJs = name === 'old global' || name === 'old of every element';
    if (!!c.wasm.skipped.length !== onlyJs) wrong(`case: ${name}: ${onlyJs ? "it doesn't stay" : 'it stays'} on JavaScript`, src, '', c.wasm.skipped.map((s) => s.reason).join('; '));
    for (const o of modes) { const got = await run(src, o); if (got !== js) wrong(`case: ${name} ${JSON.stringify(o)}`, src, js, got); }
    if (native) natively('case: ' + name, src, js);
    // everything before the call that breaks must be fine, and finish in WebAssembly
    const upTo = js.includes('STOP') ? src.slice(0, src.lastIndexOf('\n')) : src, all = stats; stats = { calls: 0, bails: 0 };
    const start = await run(upTo, modes[0]), st = stats, first = await run(upTo, { wasm: false }); stats = { calls: all.calls + st.calls, bails: all.bails + st.bails };
    if (first.includes('STOP')) wrong(`case: ${name}: it stops too soon`, upTo, '', first);
    if (start !== first) wrong(`case: ${name}, up to the end`, upTo, first, start);
    if (!onlyJs && name !== 'an int too big for the check' && (st.bails || (first && !st.calls))) wrong(`case: ${name}: WebAssembly finished ${st.calls} calls and handed ${st.bails} back`, upTo, '', '');
  }
  while (ran < N) {
    const src = program(), c = S.compile(src, { wasm: 'always' });
    if (c.errors.length) { if (process.env.SHOW) console.log(c.errors[0].message, src); if (++invalid > 20 * N + 100) { console.log('the generator makes too few valid programs'); process.exit(1); } continue; }
    if (c.wasm.skipped.length) { onJs++; if (process.env.SHOW) console.log(c.wasm.skipped); }
    ran++; const js = await run(src, { wasm: false }); if (js.includes('contract broken')) broke++;
    for (const o of modes) { const got = await run(src, o); if (got !== js) { wrong(JSON.stringify(o), src, js, got); break; } }
    if (native && natively('a program', src, js)) native--;
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`contracts: ${Object.keys(CASES).length} cases and ${ran} programs, ${bad} wrong; ${broke} programs broke a contract, ${onJs} stayed on JavaScript; WebAssembly finished ${stats.calls} calls and handed ${stats.bails} back; ${built} native, ${stricter} stopped by a contract's own sum there (${invalid} generated programs didn't compile)`);
  process.exit(bad ? 1 : 0);
})();
