// Bit operations look at the low 32 bits of a whole number and at nothing else, so what only goes into them is worked out in 32 bits (`low` in
// wasm.js and llvm.js), 32 bits turned round are one instruction (`turned`), and a shift whose copies of the sign are masked away needs none.
// Every backend must give the same answers as JavaScript, which works with whole numbers of any size, and stop where it does.
//   node tests/low_fuzz.js [programs] [seed]        (each program holds 8 functions, each called 14 times; count 0: only the cases)
// NATIVE=0 leaves native out; SPROUT=folder tests the compiler in another folder; ONLY=text picks cases by name.
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process'), home = path.resolve(process.env.SPROUT || path.join(__dirname, '..'));
const S = require(path.join(home, 'src/load.js')), { buildNative } = require(path.join(home, 'src/native.js'));
const N = +(process.argv[2] || 40); let seed = +(process.argv[3] || 1);
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)];
// One function for each thing that has to hold: [what it gives for a, b, c and k, in how many places of its own WebAssembly sees that 32 bits are turned round (default: none)].
const HEAD = `struct P { x: int, y: int }
struct Q { p: P, n: int }
fn turn(x: int, k: int) -> int { ((x >> k) & ((1 << (32 - k)) - 1)) | (x << (32 - k)) }
fn left(x: int, k: int) -> int { (x << k) | ((x >> (32 - k)) & ((1 << k) - 1)) }
`;
const CASES = {
  'to the right, by a variable': ['((a >> k) & ((1 << (32 - k)) - 1)) | (a << (32 - k))', 1],
  'to the left, by a variable': ['(a << k) | ((a >> (32 - k)) & ((1 << k) - 1))', 1],
  'by a number': ['((a >> 7) & 33554431) | (a << 25)', 1],
  'by a number, the other way round': ['(a << 9) | (511 & (a >> 23))', 1],
  'by a number, with the mask worked out': ['(a << 9) | ((a >> 23) & ((1 << 9) - 1))', 1],
  'by 1, and by 31': ['((a << 1) | ((a >> 31) & 1)) ^ ((b << 31) | ((b >> 1) & 2147483647))', 2],
  'with ^ in place of |': ['(a << k) ^ (((1 << k) - 1) & (a >> (32 - k)))', 1],
  'with + in place of |, where only bits are looked at': ['((a << k) + ((a >> (32 - k)) & ((1 << k) - 1))) & c', 1],
  'with + in place of |, all of it': ['(a << k) + ((a >> (32 - k)) & ((1 << k) - 1))'],
  'in a function': ['turn(a, k) + left(b, k)'],
  'in a function, by numbers': ['turn(a, 7) ^ turn(a, 18) ^ left(b, 3) ^ turn(c, 0)'],
  'a field': ['let p = P { x: a, y: b }; ((p.x >> k) & ((1 << (32 - k)) - 1)) | (p.x << (32 - k))', 1],
  'a field in a field': ['let q = Q { p: P { x: a, y: b }, n: k }; (q.p.y << q.n) | ((q.p.y >> (32 - q.n)) & ((1 << q.n) - 1))', 1],
  'two different fields': ['let p = P { x: a, y: b }; ((p.x >> k) & ((1 << (32 - k)) - 1)) | (p.y << (32 - k))'],
  'a mask with a one too few': ['((a >> 7) & 16777215) | (a << 25)'],
  'a mask with a one too many': ['((a >> 7) & 67108863) | (a << 25)'],
  'a mask that is one more': ['((a >> 7) & 33554432) | (a << 25)'],
  'two different numbers': ['((a >> 7) & 33554431) | (b << 25)'],
  '31 in all': ['((a >> 7) & 16777215) | (a << 24)'],
  '33 in all': ['((a >> 8) & 33554431) | (a << 25)'],
  'by 0, and by 32': ['((a >> 0) & 4294967295) | (a << 32)'],
  'by 40, and by -8': ['((a >> 40) & 16777215) | (a << -8)'],
  'by two variables': ['((a >> k) & ((1 << (32 - k)) - 1)) | (a << (32 - c))'],
  'a mask of another variable': ['((a >> k) & ((1 << (32 - c)) - 1)) | (a << (32 - k))'],
  'a mask of the wrong side': ['((a >> k) & ((1 << k) - 1)) | (a << (32 - k))'],
  'a mask of twos': ['((a >> k) & ((2 << (32 - k)) - 1)) | (a << (32 - k))'],
  'a mask with 2 off': ['((a >> k) & ((1 << (32 - k)) - 2)) | (a << (32 - k))'],
  '33 less a variable': ['((a >> k) & ((1 << (33 - k)) - 1)) | (a << (33 - k))'],
  'without a mask': ['(a >> k) | (a << (32 - k))'],
  '31 less a variable': ['(a << k) | ((a >> (31 - k)) & ((1 << k) - 1))'],
  '32 less another variable': ['(a << k) | ((a >> (32 - c)) & ((1 << k) - 1))'],
  'the same field of two things': ['let p = P { x: a, y: b }; let q = P { x: b, y: a }; ((p.x >> k) & ((1 << (32 - k)) - 1)) | (q.x << (32 - k))'],
  'times, in place of a shift': ['(a << 3) | (7 & (a * 29))'],
  'added to, in place of a shift': ['(a << 3) | (7 & (a + 29))'],
  'divided, in place of a shift': ['(a << 3) | (7 & (a / 29))'],
  'the other shift the same way': ['(a << 3) | (7 & (a << 29))'],
  'both to the left': ['((a << k) & ((1 << (32 - k)) - 1)) | (a << (32 - k))'],
  '& in place of |': ['((a >> k) & ((1 << (32 - k)) - 1)) & (a << (32 - k))'],
  '| in place of &': ['((a >> k) | ((1 << (32 - k)) - 1)) | (a << (32 - k))'],
  '- in place of |': ['(a << k) - ((a >> (32 - k)) & ((1 << k) - 1))'],
  'a shift without its sign': ['((a >> 5) & 134217727) * 3 + ((a >> 1) & 2147483647) + ((a >> 31) & 1)'],
  'a shift with a little of its sign': ['((a >> 5) & 268435455) * 3 + ((a >> 1) & 4294967295) + ((a >> 31) & 3)'],
  'a shift by 0, or by 32': ['((a >> 0) & 4294967295) + ((b >> 32) & 0) + ((a >> 33) & 2147483647)'],
  'sums that only bits look at': ['(a + b + c) & 65535'],
  'sums that are looked at in full': ['(a % 1000003 + b % 1000003 * 4097) + ((a % 1000003 + b % 1000003 * 4097) & 255)'],
  'products': ['((a & 1048575) * (b & 1048575) + (c & 65535) * -3) ^ k'],
  'products that may be too large': ['(a * b) & 255'],
  'sums that may be too large': ['(a + b - c * 3) | 1'],
  'the other sign': ['(-a & 255) ^ (-(a + b) >> 3) ^ -(a % 77)'],
  'shifts by anything': ['(a << b) ^ (c >> (a + k)) ^ (1 << (k - 40))'],
  'numbers beyond 32 bits': ['(a & 4294967295) ^ (b | 1099511627776) ^ (c & 9007199254740991) ^ (a & -4294967296)'],
  'which of two': ['(if a < b { a + 1 } else { b * 2 + k }) & c'],
  'what is left, and how often': ['((a % 4096) ^ (b / 16)) + ((a / 3) & 1023) - ((a & 31) % 7)'],
  'compared': ['(if (a & 1) == 1 { 1 } else { 0 }) + (if (a ^ b) < 0 { 2 } else { 0 }) + (if (a & 255) == (b & 255) { 4 } else { 0 }) + (if (a | b) >= (c << 3) { 8 } else { 0 }) + (if (a & c) != b { 16 } else { 0 })'],
  'out of a list': ['let xs = [a, b, c, -1, 4294967295, k]; ((xs[k & 3] or 7) + (xs[4] or 0)) & (xs[(a >> 2) & 1] or 9)'],
  'where in a list': ['let xs = [a, b, c, -1, 5, k, 8, 9]; (xs[a & 7] or 1) % 1000 + (xs[(b >> 3) & 7] or 2) % 1000 * 1000'],
  'as a float, and as text': ['let u = float(a & c) * 0.5 + float((a ^ b) >> 1); len(str(a | b)) * 100 + (if u < 0.0 { 1 } else { 0 })'],
  'as many rounds': ['var h = c; for i in (a & 3)..(b & 63) { h = (turn(h + i, i) ^ (h * 5)) % 1000003 }; h'],
  'a hash': ['var h = 2166136261; for i in 0..(k & 15) { h = ((h ^ ((a >> i) & 255)) * 16777619) & -1 }; h'],
  'a hash of 64 bits, wrapped': ['var h = a; for i in 0..(k & 15) { h = wrap_add(wrap_mul(h, 1099511628211), b >> i) & 281474976710655 }; h & c'],
  'wrapped, and all of it handed back': ['wrap_add(wrap_mul(a, 1000003), b)'],
  'wrapped, less something': ['wrap_sub(wrap_mul(a, c), b)'],
  'wrapped, and compared': ['(if wrap_mul(a, b) > c { 1 } else { 0 }) + (if wrap_sub(a, b) < k { 2 } else { 0 }) + (if wrap_add(a, b) == wrap_add(b, a) { 4 } else { 0 })'],
  'wrapped, and divided': ['wrap_mul(a, b | 1) / 1000 % 1000 + wrap_mul(b, 99991) % 77'],
  'wrapped, and then as a float, and as text': ['int(float(wrap_mul(a, 4097)) * 0.001 % 1000.0) + len(str(wrap_mul(b, 65537)))'],
  'wrapped, and kept': ['var h = a; for i in 0..(k & 7) { h = wrap_mul(h, 31); h = wrap_add(h, b & 255) }; h'],
  'wrapped, and small': ['wrap_mul(a & 65535, b & 65535) + wrap_add(a % 1000, 7) - wrap_sub(b % 1000, c % 1000)'],
  'one round of a hash': ['var x = a & -1; var y = b & -1; var z = c & -1; for i in 0..(k & 31) { let s = turn(x, 6) ^ turn(x, 11) ^ turn(x, 25); let t = z + s + ((x & y) ^ ((x ^ -1) & z)) + i * 1116352408; z = y; y = x; x = (t + a) & -1 }; x ^ y ^ z'],
  'a random number, step by step': ['var s = (a & 2147483647) + 1; for i in 0..(k & 15) { s = s ^ (s << 13); s = s ^ ((s >> 17) & 32767); s = s ^ (s << 5) }; s'],
  'in a condition that goes on': ['var n = a & 1048575; var r = 0; while n != 0 { n = n & (n - 1); r += 1 }; r'],
  'after something was undone': ['var x = a & 255; let r = try { x = (x + b) ^ c; if (x & 1) == 1 { fail }; x } else { x * 1000 }; r + x'],
  'set by a function': ['var p = P { x: a & -1, y: 3 }; p.x = turn(p.x, k) + 1; p.y = (p.x + p.y) & 1023; p.x ^ p.y'],
};
// ---- random ones
const NUM = () => pick(['0', '1', '2', '3', '7', '13', '31', '32', '255', '65535', '1048576', '16777619', '2147483647', '2147483648', '4294967295', '4294967296', '1099511627775', '-1', '-2', '-255', '-65536', '-2147483648']);
const COUNT = () => pick(['1', '3', '7', '13', '17', '25', '31', '0', '32', '33', '-3', 'k', 'k', '(32 - k)', '(k + 1)']);
const ONES = [1, 2, 4, 7, 8, 9, 15, 16, 17, 24, 25, 30, 31];
function round(v, d) {       // 32 bits turned round, or nearly
  const x = pick(v.i), y = rnd(6) ? x : pick(v.i), n = pick(ONES), m = rnd(6) ? n : pick(ONES), f = rnd(6) ? 32 : pick([31, 33]), o = pick(['|', '|', '|', '^', '+']);
  return pick([() => `${pick(['turn', 'left'])}(${E(v, d - 1)}, ${COUNT()})`, () => `(((${x} >> ${n}) & ${2 ** (32 - m) - 1}) ${o} (${y} << ${f - n}))`, () => `((${x} << ${n}) ${o} (${2 ** m - 1} & (${y} >> ${f - n})))`,
    () => `(((${x} >> k) & ((1 << (${f} - k)) - 1)) ${o} (${y} << (32 - k)))`, () => `((${x} << k) ${o} ((${y} >> (32 - k)) & ((1 << k) - ${rnd(6) ? 1 : 2})))`, () => `((${x} >> ${n}) & ${2 ** (32 - m) - 1})`])();
}
function E(v, d) {
  if (d <= 0) return rnd(4) ? pick(v.i) : NUM(); const e = () => E(v, d - 1), small = () => `(${e()} ${pick(['& 1023', '% 1000', '& 65535', '% 4096', '& 1048575'])})`;
  return pick([() => `(${e()} ${pick(['&', '|', '^'])} ${e()})`, () => `(${e()} ${pick(['&', '|', '^'])} ${e()})`, () => `(${e()} ${pick(['<<', '>>'])} ${COUNT()})`, () => `(${e()} ${pick(['<<', '>>'])} ${rnd(32)})`, () => round(v, d), () => round(v, d),
    () => `((${e()} ${pick(['+', '-'])} ${e()}) & ${pick([-1, 255, 65535, 4294967295, 2147483647])})`, () => `(${small()} ${pick(['+', '-', '*'])} ${small()})`, () => `(${small()} * ${pick(['31', '16807', '-3', '1000003'])} + ${small()})`, () => `((${e()} & -1) * ${pick([3, 5, 31, 33, 16777619])} ${pick(['&', '^', '|'])} ${e()})`,
    () => `((${e()} >> ${rnd(32)}) & ${pick([1, 3, 7, 255])})`, () => `(-${small()})`, () => `(if ${B(v, d - 1)} { ${e()} } else { ${e()} })`, () => `(${e()} ${pick(['/', '%'])} ${pick([2, 3, 16, 1000, 65536, 4294967296])})`, () => `(xs[${e()} & 7] or ${pick(v.i)})`, () => `${pick(['min', 'max'])}(${e()}, ${e()})`,
    () => `(${pick(['wrap_add', 'wrap_sub', 'wrap_mul'])}(${e()}, ${e()})${pick([' & -1', ' & 65535', ' & 281474976710655', ' % 1000003', ''])})`, () => E(v, 0)])();
}
function B(v, d) { return pick([() => `(${E(v, d)} & ${pick([1, 2, 255, 2147483648])}) ${pick(['==', '!='])} 0`, () => `${E(v, d)} ${pick(['<', '<=', '>', '>=', '==', '!='])} ${E(v, d)}`, () => `(${E(v, 0)} ^ ${E(v, 0)}) ${pick(['<', '>='])} ${pick(['0', '1', pick(v.i)])}`])(); }
let id = 0;
function stmts(v, deep) {
  const w = { i: [...v.i], s: [...v.s] }, o = [], fit = (t) => pick([`(${t}) & -1`, `(${t}) & -1`, `(${t}) % 1000003`, `(${t}) ^ ${pick(v.i)}`]);
  for (let n = 1 + rnd(3); n; n--) pick([
    () => o.push(`${pick(w.s)} = ${fit(E(w, 2))}`), () => o.push(`${pick(w.s)} = ${fit(E(w, 2))}`), () => { const x = 'l' + id++; o.push(`let ${x} = ${E(w, 2)}`); w.i.push(x); }, () => { const x = 'l' + id++; o.push(`let ${x} = ${pick(w.s)} % 1000003 + (${E(w, 1)} & 65535) + (${E(w, 1)} & 4095) * 7`); w.i.push(x, x); },
    () => o.push(`if ${B(w, 1)} { ${stmts(w, deep - 1)} }${rnd(2) ? ` else { ${stmts(w, deep - 1)} }` : ''}`), () => o.push(`${pick(w.s)} = ${fit(round(w, 1))}`),
    () => { if (deep < 1) return; const i = 'i' + id++; o.push(`for ${i} in ${rnd(3)}..${pick([3, 5, 9, 17, '(k & 7)'])} { ${stmts({ i: [...w.i, i], s: w.s }, deep - 1)} }`); },
    () => { if (deep < 1) return; const x = pick(w.s); o.push(`try { ${x} = ${fit(E(w, 1))}; if ${B(w, 0)} { fail }; ${stmts(w, 0)} } else { ${x} = ${fit(E(w, 1))} }`); },
    () => o.push(`xs[${pick(w.i)} & 7] = ${E(w, 1)} or { }`.replace(/^(.*?) = (.*) or \{ \}$/, 'try { $1 = $2 } else { }')),
  ])();
  return o.join('; ') || `${pick(w.s)} = ${fit(E(w, 1))}`;
}
const body = () => { const v = { i: ['a', 'b', 'c', 'x', 'y', 'z'], s: ['x', 'y', 'z'] }; return `let xs = [a, b, c, -1, 4294967295, k, 77, -2147483648]; var x = ${pick(['a & -1', 'a', 'c ^ a'])}; var y = ${pick(['b & 65535', 'b', 'b << 3'])}; var z = ${pick(['c', '0', 'c >> 1'])}; ${stmts(v, 2)}; ${stmts(v, 2)}; ${pick(['x ^ y ^ z', 'x % 1000003 + y % 1000003 * 7 + z % 1000003 * 13', '(x + y + z) & -1', 'if x < y { z } else { y }', E(v, 1)])}`; };
const LARGE = () => pick([0, 1, -1, rnd(100), rnd(2147483647), -rnd(2147483647), 2147483647, 2147483648, -2147483648, -2147483649, 4294967295, 4294967296, 305419896, -559038737, 2 ** 40 + rnd(1000), 2 ** 53 - 1, -(2 ** 53 - 1), rnd(2147483647) * 4194301]), HUGE = () => pick([2n ** 53n, -(2n ** 53n) - 1n, 2n ** 62n + 5n, 2n ** 63n - 1n, -(2n ** 63n), 6148914691236517205n]);
const ARGS = (j) => [j === 13 ? HUGE() : LARGE(), j === 12 ? HUGE() : LARGE(), j === 11 ? HUGE() : LARGE(), j < 8 ? [0, 1, 7, 16, 31, 32, 33, -1][j] : pick([rnd(32), rnd(32), rnd(70), -rnd(40)])];
const why = (m) => String(m).replace(/^! /, '').replace(/\n[^]*/, '').trim();
(async () => {
  let bad = 0, calls = 0, stops = 0, dropped = 0, turns = 0, bails = 0, programs = 0; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'low-')), exe = path.join(dir, 'p');
  const wrong = (what, src) => { if (bad++ < 5) { fs.writeFileSync(`/tmp/low_bad${bad}.sp`, src); console.log(`WRONG: ${what}   (/tmp/low_bad${bad}.sp)`); } };
  async function check(list, what) {       // [[name, body, how many turns], ...]
    const good = list.filter(([n, b]) => { const e = S.compile(`${HEAD}fn f(a: int, b: int, c: int, k: int) -> int { ${b} }`, { wasm: false }).errors; if (e.length) { dropped++; if (n || process.env.WHY) console.log(`not a program (${n}): ${e[0].message}\n${b}`); } return !e.length; }); programs++;
    const src = HEAD + good.map(([n, b], i) => `fn f${i}(a: int, b: int, c: int, k: int) -> int { ${b} }\n`).join(''), c = S.compile(src, { wasm: 'always' });
    if (c.wasm.error || !c.wasm.bytes) return wrong(`${what}: WebAssembly: ${c.wasm.error || JSON.stringify(c.wasm.skipped)}`, src);
    good.forEach(([n], i) => { if (!c.wasm.fns.includes(`f${i}`)) wrong(`${n || what}: f${i} isn't in WebAssembly: ${JSON.stringify(c.wasm.skipped.find((x) => x.name === `f${i}`) || '')}`, src); });
    for (const [n, b, t = 0] of good) if (n) { const w = S.compile(`${HEAD}fn f(a: int, b: int, c: int, k: int) -> int { ${b} }`, { wasm: 'always' }).wasm, own = w.turns - 2; if (own !== t) wrong(`${n}: 32 bits are turned round in ${own} places, not in ${t}`, b); turns += own; }      // (two are in HEAD)
    const js = await S.load(src, { wasm: false }), wa = await S.load(src, { wasm: 'always' }), fine = [], stopped = [];
    for (const [i, [n]] of good.entries()) for (let j = 0; j < 14; j++) {
      const args = ARGS(j), run = (m) => { try { return String(m.fns[`f${i}`](...args)); } catch (e) { return '! ' + e.message; } }, a = run(js), b = run(wa); calls++; if (a[0] === '!') stops++; (a[0] === '!' ? stopped : fine).push([i, args, a]);
      if (a !== b) wrong(`${n || what}: f${i}(${args}) is ${why(a)} on JavaScript, ${why(b)} on WebAssembly`, src);
    }
    if (process.env.NATIVE === '0') return;
    const test = `${src}\nfn go(which: int, a: int, b: int, c: int, k: int) -> int {\n${good.map((_, i) => `if which == ${i} { return f${i}(a, b, c, k) }`).join('\n')}\n0\n}\nlet calls = split(text(read_file("calls") or new_bytes(0)), " ")\nfor i in 0..len(calls) / 5 { try { print(go(to_int(calls[5 * i]), to_int(calls[5 * i + 1]), to_int(calls[5 * i + 2]), to_int(calls[5 * i + 3]), to_int(calls[5 * i + 4]))) } else { print("no number") } }\n`;
    const n = S.compile(test, {}), r = n.errors.length ? { reason: n.errors[0].message } : S.nativeReport(n.ast); if (!r.ok) return wrong(`${what}: not native: ${r.reason}`, test);
    buildNative(S, r, exe, { portable: programs % 2 === 0 }); const run = (l) => { fs.writeFileSync(path.join(dir, 'calls'), l.map(([i, a]) => [i, ...a].join(' ')).join(' ')); const x = cp.spawnSync(exe, { encoding: 'utf8', timeout: 20000, cwd: dir }); return (x.stdout + x.stderr).trim(); };
    const got = run(fine).split('\n'); fine.forEach(([i, args, w], z) => { if (got[z] !== w) wrong(`${good[i][0] || what}: f${i}(${args}) is ${w} on JavaScript, ${got[z]} natively`, test); });
    for (const q of stopped) { const x = run([q]); if (why(x) !== why(q[2])) wrong(`${good[q[0]][0] || what}: f${q[0]}(${q[1]}) is ${why(q[2])} on JavaScript, ${x} natively`, test); }
  }
  const all = Object.entries(CASES).filter(([n]) => !process.env.ONLY || n.includes(process.env.ONLY)).map(([n, [b, t]]) => [n, b, t]);
  for (let i = 0; i < all.length; i += 16) await check(all.slice(i, i + 16), 'cases');
  for (let p = 0; p < N; p++) await check(Array.from({ length: 8 }, () => ['', body()]), `program ${p}, seed ${process.argv[3] || 1}`);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`low: ${all.length} cases and ${N} programs, ${calls} calls (${stops} stop), ${turns} turns in the cases, ${dropped} not programs, ${bad} wrong`); process.exit(bad || (all.length && dropped > N * 4) ? 1 : 0);
})();
