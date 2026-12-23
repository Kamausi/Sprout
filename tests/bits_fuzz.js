// Flags kept as bits (planPacked, planFill and planOver in lanes.js): sieves of every shape, and functions that are
// nearly one, over lists whose lengths lie around whole words. Native and WebAssembly, with and without vectors, against
// JavaScript: every flag afterwards, how many rounds did something, and where a place outside the list stops it.
//   node tests/bits_fuzz.js [programs] [seed]        NATIVE=0 leaves native out; VALGRIND=1 checks its memory too
// Each program holds 12 functions, each called 60 times. tests/stress.js makes WebAssembly's loops change copies.
const S = require('../src/load.js'), { buildNative } = require('../src/native.js');
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const N = +(process.argv[2] || 40); let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
const pick = (a) => a[rnd(a.length)];
const HEAD = `fn mark(h0: int, a: [bool]) -> int { var h = h0; for x in a { h = (h * 2 + (if x { 1 } else { 0 })) % 1000003 }; h * 100000 + len(a) }
fn total(a: [bool]) -> int { var c = 0; for x in a { if x { c += 1 } }; c }
let sizes = [0, 1, 2, 3, 7, 8, 9, 31, 32, 33, 62, 63, 64, 65, 66, 71, 100, 126, 127, 128, 129, 130, 191, 192, 193, 200, 255, 256, 257, 300, 320, 511, 512, 513, 640, 700, 1000, 1023, 1024, 1025, 1500, 2047, 2048, 2049, 2500, 3000, 4000, 4095, 4096, 4097, 5000, 6000, 7000, 8191, 8192, 8193, 9000, 10000, 12345, 20000]
`;
const SLIPS = 16, slipped = new Set(); let near = 0;
function sieve(k, odd) {
  const which = odd ? rnd(SLIPS) : -1, slip = (n, yes, no) => { if (which !== n) return no; near++; slipped.add(n); return yes(); };
  const gives = rnd(4) === 0, two = rnd(5) === 0, again = !gives && rnd(5) === 0, lists = two ? ['on', 'off'] : ['on'];
  const flag = () => pick(['true', 'false']), some = () => pick(['true', 'false', 'false', 'n % 2 == 0', 's % 3 == 0', 'c % 2 == 1']);
  const at = () => pick(['0', 'n / 2', 'n / 3', '(s % n or 0)', '(s / 5 % n or 0)', '(s / 7 % len(on) or 0)', '(s / 9 % len(on) or 0)', 'len(on) - 1', pick(['n - 1', 'a', '64', '63'])]), hash = (e) => `h = (h * 31 + ${e}) % 1000003`;
  const read = (l) => pick([`${l}[${at()}] or ${flag()}`, `${l}[${at()}]`]);
  const act = (l) => pick([() => `${l}[${at()}] = ${some()}`, () => `${l}[${at()}] = ${some()}`, () => hash(`(if ${read(l)} { 1 } else { 2 })`), () => hash(`len(${l})`), () => `if ${read(l)} { c += 1 }`,
    () => `${l}[${at()}] = if ${pick(['s % 2 == 0', 'c > 3'])} { ${l}[${at()}] = true; ${l}[n / 2] = ${flag()}; false } else { ${l}[${at()}] = false; ${l}[n / 3 + 1] = ${flag()}; true }`])();
  // one loop that switches every so-manieth flag
  let js = 0;
  const fill = (l) => {
    const j = 'j' + js++, lit = pick(['false', 'false', 'false', 'true']);
    const start = slip(15, () => 'i * i + 1', pick(['i * i', 'i * i', 'i * i', 'i + i', 'i', '0', 's % 100', 'n / 2', 'i * i - 3', '-2 + i', 'b']));
    const step = slip(4, () => `${j} + 1`, slip(5, () => `${j} - i / 2 + 40`, pick(['i', 'i', 'i', 'i', 'i + i', '2 * i', 'i + 1', 'i * i', 'st', 'st', 'i - 1', 'a', '64', '3', 'i + 30', 'huge', '7 - i'])));
    const limit = slip(3, () => `n - ${j} % 2`, pick(['n', 'n', 'n', 'n - 5', `len(${l})`, `len(${l})`, `len(${l})`, `len(${l}) - 1`, 'n - 1', 'n - 1', 'm', 'm', 'n / 2', 'n / 2', rnd(2) ? 'n / 3' : pick(['n + 3', 'b * b', '700', 'n + n', 'far'])]));
    const value = slip(2, () => `${j} % 3 == 0`, lit), place = slip(1, () => `${j} + 1`, j), body = [`${l}[${place}] = ${value}`, slip(15, () => `${j} *= i + 3`, `${j} += ${step}`)];
    slip(0, () => { if (rnd(2)) body.reverse(); else body.push('st += 1'); }, 0); slip(12, () => { body.splice(1, 0, 'c += 1'); }, 0);
    return `var ${j} = ${start}\nif ${step} == 0 { return 5 }\nwhile ${j} ${pick(['<', '<', '<='])} ${limit} { ${body.join('; ')} }`;
  };
  const inner = () => { const out = []; if (rnd(3) === 0) out.push('c += 1'); do out.push(fill(pick(lists))); while (rnd(4) === 0); if (rnd(3) === 0) out.push(act(pick(lists))); return out.join('\n'); };
  const cond = (l) => pick([`if ${l}[i]`, `if ${l}[i]`, `if ${l}[i]`, `if !${l}[i]`, `if ${l}[i] && i % 5 != 2`, `if ${l}[i] && ${l}[i + 1]`, `if ${l}[i] or false`, 'if i % 3 != 1', 'if (i < 40 || i % 16 == 5)']);
  const nest = () => {
    const what = `${cond(pick(lists))} {\n${inner()}\n}`;
    return rnd(2) ? `for i in ${pick(['a', '2', '1'])}..b {\n${what}\n}` : `{ var i = ${pick(['a', '2'])}\nwhile i ${pick(['<', '<='])} ${pick(['b', 'b', 'mid'])} {\n${what}\ni += 1\n} }`.replace(/^\{ /, 'if n > -9 { ');
  };
  // going over all the flags, in every way that has a plan of its own
  const over = (l) => pick([
    () => `for q in ${pick(['0', 'a', '-3'])}..${pick(['len(' + l + ')', 'n', 'b'])} { if ${pick(['', '', '!'])}${l}[q]${pick(['', '', ' && q % 7 < 5', ` && ${l}[q + 2]`])} { ${hash('q')} } }`,
    () => `var q = ${pick(['0', 'a', 's % 90'])}\nlet w = ${pick(['len(' + l + ')', 'n'])}\nwhile q ${pick(['<', '<='])} w { if ${pick(['', '!'])}${l}[q] { ${hash('q')} }\nq += 1 }`,
    () => `for x in ${l} { if ${pick(['x', '!x', 'x && c % 5 != 3'])} { c += 1; ${hash('c')} } }`,
    () => `for x in ${l} { ${hash('mark(c, [x])')} }`,
    () => `for x in ${l} { ${pick([`if x { c += 1 }; ${hash('mark(c, [x])')}`, `if x { c += 1 } else { ${hash('mark(c, [])')} }`, `if x || c % 7 == 3 { c += 1; ${hash('mark(c, [x])')} } else { c += 2 }`, `if x || c % 7 == 3 { c += 1; ${hash('mark(c, [x])')} }`])} }`,
    () => `for q in ${pick(['0', 'a'])}..len(${l}) { ${pick([`if ${l}[q] || q % 7 == 3 { ${hash('mark(c, [])')} }`, `if ${l}[q] { c += 1 } else { ${hash('mark(c, [])')} }`])} }`,
    () => { const [p, r] = pick([['', '!'], ['!', '']]); return `var q = ${pick(['0', 's % 90'])}\nlet w = len(${l})${pick(['', '', ' + 70', ' - 1'])}\nwhile q < w {\nwhile q < w && ${p}(${l}[q] or ${flag()}) { q += 1 }\n${hash('q')}\nwhile ${pick(['q < w', 'q <= w - 1'])} && ${r}(${l}[q] or ${flag()}) { q += 1 }\n${hash('q')}\nif q >= len(${l}) { q += 1 }\n}`; },
  ])();
  const near1 = [() => slip(6, () => hash('total(on)'), ''), () => slip(7, () => 'let al = on\nal[n / 2] = true', ''), () => slip(8, () => `try { on[n / 2] = ${flag()}; if s % 2 == 0 { fail } } else { c += 1 }`, ''), () => slip(9, () => pick(['push(on, true)', 'let gone = pop(on)']), ''),
    () => slip(10, () => 'on = array(n / 2, true)', ''), () => slip(11, () => 'for q in 0..len(on) { c += (if on[q] { 1 } else { 0 }) }', ''), () => slip(13, () => 'for q in 1..len(on) { on[q - 1] = on[q] or true }', ''), () => slip(14, () => 'let kept = [on]\nh += len(kept)', '')].map((f) => f()).filter(Boolean);
  const size = () => pick(['n', 'n', 'n + 1', 'n + 1', 'n - 5', 'n * 2', '130', 'n / 3']), makes = lists.map((l) => `var ${l} = array(${size()}, ${pick(['true', 'true', 'true', 'false', 'n % 2 == 0'])})`);
  const acts = (n) => Array.from({ length: rnd(n) }, () => act(pick(lists))), ends = gives ? [] : Array.from({ length: 1 + rnd(2) }, (_, z) => over(pick(lists)).replace(/\bq\b/g, 'q' + z).replace(/\bw\b/g, 'w' + z)), body = [...makes, ...acts(4), ...(gives && rnd(2) ? [`if s % 5 == 0 { return ${pick(lists)} }`] : []), nest(), ...near1, ...acts(3), ...(rnd(4) === 0 ? [nest()] : []), ...ends];
  const type = gives ? '[bool]' : 'int'; let text = body.join('\n'); if (gives) text = text.replace(/return 5/g, `return ${pick(['on', '[]', '[true]'])}`);
  return `fn f${k}(n: int, a: int, b: int, s: int, st0: int, huge: int, far: int) -> ${type} <fails> {
var h = 7
var c = 0
var st = st0
let m = n - s % 9
let mid = (a + b) / 2
${again ? `for z in 0..2 {\n${text}\n}` : text}
${gives ? pick(lists) : `(h * 31 + c) % 1000003`}
}
fn go${k}(s0: int, sizes: [int]) -> [int] {
  var out: [int] = []
  var s = s0
  for k in 0..60 {
    s = (s * 16807) % 2147483647
    let n = sizes[k] or 9
    let a = [0, 1, 2, 2, 2, 3, 5, -1][s / 512 % 8] or 0
    let b = [60, 8, n, 33, 100, 20, 40, 70][s / 4096 % 8] or 0
    let st = [1, 2, 3, 7, 31, 32, 33, 40, 63, 64, 65, 100, -4, 500, 1025, 17][s / 65536 % 16] or 0
    let huge = [1099511627776, 1099511627775, 1099511627777, 4503599627370495, 77, 5][s / 128 % 6] or 0
    var other = array(9, 0)
    let r = ${pick([gives ? `mark(5, f${k}(CALL) or [])` : `f${k}(CALL) or -7`, gives ? `mark(5, f${k}(CALL) or [])` : `f${k}(CALL) or -7`, `try { other[s % 9] = 3; let v = ${gives ? `mark(5, f${k}(CALL))` : `f${k}(CALL)`}; other[2] = 4; if s % 4 == 0 { fail }; v } else { -9 }`]).replace(/CALL/, 'n, a, min(b, n + 70), s, st, huge, n + s % 40')}
    push(out, r)
    for x in other { push(out, x) }
  }
  out
}
print(${k}, go${k}(${1 + rnd(1e6)}, sizes))`;
}
// a sieve that isn't in a function: its list is global, and a function reads it
const outside = () => { const n = pick([64, 130, 500, 777]); return `var all = array(${n}, true)\ntry { for i in 2..${n} { if all[i] { var j = i * i\nwhile j < ${n} { all[j] = false; j += i } } } } else { print("no") }
fn counted() -> int { var c = 0; for i in 0..len(all) { if all[i] or false { c += i } }; for x in all { if x { c += 1 } }; c }\nprint(12, [counted()])\n`; };
const program = () => HEAD + Array.from({ length: 12 }, (_, k) => sieve(k, k % 3 === 2)).join('\n') + '\n' + outside();
const run = async (src, o) => { const out = []; try { await S.run(src, { out: (x) => out.push(x), ...o }); } catch (e) { out.push('! ' + e.message); } return out.join('\n'); };
const count = (f) => { const real = S[f], seen = new Set(); S[f] = (...a) => { const r = real(...a); if (r) seen.add(a[0]); return r; }; return seen; };
(async () => {
  let bad = 0, stopped = 0, packed = 0, opened = 0, failed = 0, calls = 0; const fills = count('planFill'), overs = count('planOver');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bits-'));
  const native = (c, got, name, stops) => {
    const exe = path.join(dir, 'p'), r = S.nativeReport(c.ast); if (!r.ok) { stopped++; console.log(`not native, ${name}: ${r.reason}`); return; }
    buildNative(S, r, exe); const x = cp.spawnSync(exe, { encoding: 'utf8', timeout: 20000 }); got.native = (x.stdout + x.stderr).trimEnd();
    if (process.env.VALGRIND && !stops) {      // built for any processor: valgrind can't run the newest instructions
      buildNative(S, r, exe, { portable: true, check: true }); const v = cp.spawnSync('valgrind', ['-q', '--error-exitcode=9', '--leak-check=full', '--errors-for-leak-kinds=definite', exe], { encoding: 'utf8' });
      got['native for any processor'] = v.stdout.trimEnd(); if (v.status !== 0) { bad++; console.log(`valgrind, ${name}: ${v.stderr.slice(0, 1500)}`); }
    }
  };
  for (let i = 0; i < N; i++) {
    const at = seed, src = program(), c = S.compile(src, {}), wrong = c.errors[0]; if (process.env.SHOW) { console.log(src); fs.writeSync(2, `seed ${at}\n`); }
    if (wrong) { stopped++; console.log(`not a program (seed ${at}): line ${wrong.line}: ${wrong.message}\n${src.split('\n')[wrong.line - 1]}`); continue; }
    const js = await run(src, { wasm: false }), got = {};
    if (js.includes('! ')) { stopped++; if (stopped === 1) console.log(`stopped (seed ${at}): ${js.slice(-300)}`); continue; }
    got.wasm = await run(src, {}); got['wasm, no vectors'] = await run(src, { wasm: { simd: false } });
    const left = (c.ast.wasm.skipped || []).filter((x) => /^(f|go)\d+$/.test(x.name)); if (left.length || !c.ast.wasm.bytes) { bad++; console.log(`not in WebAssembly, seed ${at}: ${c.ast.wasm.error || left[0].name + ': ' + left[0].reason}`); }
    S.laneWalk(c.ast, (n) => { if (n.kind === 'Let' && n.rec && n.rec.packed) packed++; if (n.opened) opened++; });
    if (process.env.NATIVE !== '0') native(c, got, `seed ${at}`);
    for (const l of js.split('\n')) { const v = l.split(/[ ,[\]]+/).filter(Boolean).slice(1); for (let z = 0; z < v.length; z += 10) { calls++; if (v[z] === '-7' || v[z] === '-9' || v[z] === '500000') failed++; } }
    for (const k in got) if (got[k].trimEnd() !== js.trimEnd()) {
      bad++; const a = js.split('\n'), b = got[k].split('\n'), l = Math.max(0, a.findIndex((x, j) => x !== b[j])), n = a[l].split(' ')[0], u = a[l].split(/[ ,[\]]+/), w = (b[l] || '').split(/[ ,[\]]+/), z = u.findIndex((x, j) => x !== w[j]);
      console.log(`WRONG on ${k}, seed ${at}, function ${n}, call ${Math.floor((z - 1) / 10)}: ${u[z]} but ${w[z]}\n${bad < 3 ? src.slice(src.indexOf(`fn f${n}(`), src.indexOf(`fn go${n}(`)) : ''}`);
    }
  }
  // What stops a program: a step of 0, an int that gets too big (in the step, the limit or the counter), a contract that doesn't hold.
  let broke = 0;
  for (let i = 0; i < 24; i++) {
    const at = seed, big = pick(['4611686018427387904', '9007199254740991', '3037000500']), src = `fn f(n: int, big: int, z: int) -> int <fails> {
  var on = array(n, true)
  var c = 0
  for i in 1..${pick(['9', '40'])} { if on[i] { c += 1
    var j = ${pick(['i * i', 'i', '0', 'n - 2', 'n'])}
    while j ${pick(['<', '<='])} ${pick(['n - 1', 'n - 1', 'n - 1', 'big * big', 'big + big'])} ${pick(['', '', '', `invariant j % ${pick([7, 30, 65])} != ${rnd(9)} `, `decreases (n - j) % ${pick([50, 97, 9001])} `])}{ on[j] = false; j += ${pick(['z * i', 'big * i', 'big + big * i', 'i * big * big', 'i', 'i'])} } } }
  for x in on { if x { c += 1 } }
  for q in ${i % 6 ? '0' : '-30000000'}..n { if on[q] { c += 1 } }
  c
}
print(f(${pick([100, 1000, 5000])}, ${big}, 0) or -1)\n`;
    const c = S.compile(src, {}); if (c.errors[0]) { stopped++; console.log(`not a program (seed ${at}): ${c.errors[0].message}`); continue; }
    const js = await run(src, { wasm: false }), got = { wasm: await run(src, {}) }; if (js.includes('! ')) broke++;
    if (process.env.NATIVE !== '0' && i % 3 === 0) native(c, got, `seed ${at}, a stop`, true);
    const why = (x) => x.replace(/^! /m, '').trimEnd();
    for (const k in got) if (why(got[k]) !== (k === 'wasm' ? why(js) : why(js).replace(/ with .*/, ''))) { bad++; console.log(`WRONG on ${k}, a stop, seed ${at}: ${js.slice(-200)}\nbut ${got[k].slice(-200)}\n${src}`); }
  }
  fs.rmSync(dir, { recursive: true });
  console.log(`${N} programs: ${packed} packed lists, ${fills.size} loops that switch flags, ${overs.size} that go over them, ${opened} given back; ${failed} of ${calls} calls fail; ${near} slips of ${slipped.size} kinds, ${broke} stops, ${stopped} that don't compile or stop early, ${bad} wrong`);
  process.exitCode = bad || stopped || packed < N * 5 || failed > calls * 0.65 || broke < 6 ? 1 : 0;
})();
