// Random float loops over lists that WebAssembly runs two rounds at a time (planPairs in src/lanes.js), against
// JavaScript, to the last digit: places that move with the counter or stay where they are, the same list under two
// names, a place that stays inside the ones that move, sums whose order shows, NaN and infinity, short loops.
//   node tests/pairs_fuzz.js [programs] [seed]        (each program holds 25 functions)
const S = require('../src/load.js'), fs = require('fs'), path = require('path');
const N = +(process.argv[2] || 60); let seed = +(process.argv[3] || 1), id = 0;
const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (a) => a[rnd(a.length)];
const num = () => pick(['0.5', '1.0', '1.5', '2.0', '-0.75', '3.25', '0.1', '0.001', '7', '1e200']), LISTS = ['a', 'b', 'c', 'd'];
const still = (v) => pick([...v.o, ...v.calm, ...v.calm, 'k', 'k', '0', '1', 'k + 1', `${v.o[0] || 'k'} * w`]);                              // an index that stays
const move = (v) => (v.go.length && rnd(2) ? pick([pick(v.go), pick(v.go), `${pick(v.go)} + 1`, `${pick(v.go)} - k`]) : pick([v.j, v.j, v.j, v.j, `${v.j} + 1`, `${v.j} - 1`, `k + ${v.j}`, `${v.j} + k`, `${v.o[0] || 'k'} * w + ${v.j}`, `${v.j} - k + 2`]));
const at = (v) => { const l = pick(v.lists); v.used[l] = v.used[l] || (rnd(3) ? v.j : move(v)); const p = rnd(4) ? `${l}[${rnd(5) ? v.used[l] : move(v)}]` : `${l}[${still(v)}]`; return rnd(5) ? p : `(${p} or ${pick(['0.5', '-3.5', 'x'])})`; };
function F(v, d) {
  if (d <= 0) return pick([() => at(v), () => at(v), () => (v.f.length ? pick(v.f) : at(v)), () => pick(['x', 'y']), num, () => `float(${pick([v.j, v.j, 'k', 'n'])})`])();
  return pick([() => `(${F(v, d - 1)} ${pick(['+', '-', '*', '*', '/'])} ${F(v, d - 1)})`, () => `(${F(v, d - 1)} ${pick(['+', '-', '*'])} ${F(v, d - 1)})`, () => `sqrt(${F(v, d - 1)})`, () => `abs(${F(v, d - 1)})`, () => `-(${F(v, d - 1)})`, () => F(v, 0)])();
}
function round(v) {
  const o = [], sums = ['s', 't'];
  for (let n = pick([0, 0, 1, 2]); n--;) { const calm = !rnd(3), x = 'w' + id++, e = calm ? pick([still(v), `${still(v)} + 1`, 'k * 2']) : move(v); (calm ? v.calm : v.go).push(x); o.push(`${rnd(12) ? 'let' : 'var'} ${x} = ${e}`); if (!rnd(15)) o.push(`if k == 99 { s = float(${x}) }`); }
  for (let n = 1 + rnd(5); n--;) {
    const r = rnd(9), l = pick(v.lists), x = 'v' + id++;
    if (r < 2) { o.push(`${rnd(3) ? 'let' : 'var'} ${x}: float = ${F(v, 2)}`); if (o[o.length - 1].startsWith('var')) v.m.push(x); v.f.push(x); }
    else if (r === 2 && v.m.length) o.push(`${pick(v.m)} ${pick(['=', '+=', '-=', '*=', '/='])} ${F(v, 1)}`);
    else if (r < 6) { v.used[l] = v.used[l] || move(v); const p = `${l}[${rnd(12) ? v.used[l] : move(v)}]`; o.push(rnd(2) ? `${p} ${pick(['=', '=', '+=', '-=', '*='])} ${F(v, 2)}` : `${p} = ${p} ${pick(['+', '-', '*'])} ${F(v, 1)}`); }
    else if (r === 6) { const p = `${l}[${still(v)}]`; o.push(rnd(2) ? `${p} ${pick(['+=', '-='])} ${F(v, 1)}` : `${p} = ${p} ${pick(['+', '-'])} ${F(v, 1)}${rnd(2) ? ` ${pick(['+', '-'])} ${F(v, 0)}` : ''}`); }
    else if (r === 7 && sums.length) { const q = sums.splice(rnd(sums.length), 1)[0]; o.push(rnd(2) ? `${q} ${pick(['+=', '-='])} ${F(v, 1)}` : `${q} = ${q} ${pick(['+', '-'])} ${F(v, 1)} ${pick(['+', '-'])} ${F(v, 0)}`); }
    else if (r === 8 && !rnd(4)) o.push(pick([`if ${v.j} == 3 { s += 1.0 }`, `s = s * 0.5 + ${F(v, 0)}`, `if ${F(v, 0)} > 2.0 { break }`]));    // keeps the loop as it is
  }
  return o.join('; ');
}
function loop(o, d) {
  const j = 'i' + id++;
  if (d > 0) return `for ${j} in 0..${pick(['w', '3', '4'])} { ${loop([j, ...o], d - 1)}${rnd(3) ? '' : `; a[${j}] = a[${j}] * 0.5 + s`} }`;
  const lo = pick(['0', '0', '1', 'k', 'k + 1', ...(o.length ? [`${o[0]} + 1`, `${o[0]} + 1`, o[0]] : [])]), hi = pick(['n', 'n', 'n', 'n - 1', 'n - k', String(rnd(8))]);
  return `for ${j} in ${lo}..${hi} { ${round({ j, o, f: [], m: [], calm: [], go: [], lists: rnd(3) ? LISTS : LISTS.slice(rnd(3)), used: {} })} }`;
}
const show = LISTS.map((l) => `print(${l})`).join('; ');
function fn(k) {
  const list = () => `[${Array.from({ length: 40 }, () => pick(['1.5', '0.25', '3.1', '-2.7', '0.1', '9.0', '1e-3', '100.3'])).join(', ')}]`;
  const names = rnd(3) ? LISTS : LISTS.map(() => pick(LISTS)), body = Array.from({ length: 1 + rnd(2) }, () => loop([], rnd(3))).join('\n  ');
  return `fn f${k}(a: [float], b: [float], c: [float], d: [float], n: int, w: int, k: int, x: float, y: float) -> float <fails> {\n  var s = 0.1\n  var t = 1.7\n  ${body}\n  s + t * 3.0\n}\n`
    + `fn g${k}(n: int, k: int) -> float <fails> {\n  ${LISTS.map((l) => `var ${l} = ${list()}`).join('\n  ')}\n  let r = f${k}(${names.join(', ')}, n, ${1 + rnd(5)}, k, ${num()} * 1.0, 0.3)\n  ${show}\n  r\n}\n`
    + `for q in 0..12 { print(${k}, q, g${k}(q, q % ${1 + rnd(4)}) or -77.0) }`;
}
// One loop for each thing that has to hold
const F4 = (body, call, w = '') => `fn f(a: [float], b: [float], n: int, k: int) -> float <fails> {\n  var s = 0.1\n  ${body}\n  s\n}\nfn go() -> float <fails> { var p = [1.5, 2.5, 3.1, 4.7, 5.3, 6.1, 7.9]; var q = [0.3, 0.7, 0.1, 0.9, 0.2, 0.6, 0.4]; let r = ${call}; print(p); print(q); r }\nprint(go() or -77.0)`;
const CASES = {
  'one list under two names': F4('for j in 0..n { a[j + 1] = b[j] * 1.5 + 0.1 }', 'f(p, p, 6, 0)'),
  'one list under two names, a sum': F4('for j in 0..n { a[k] = a[k] + b[j] * 1.5 }', 'f(p, p, 7, 3)'),
  'reads the place before': F4('for j in 1..n { a[j] = a[j - 1] * 1.5 + b[j] }', 'f(p, q, 7, 0)'),
  'a place that stays, in the way': F4('for j in 0..n { a[j] = a[j] * 1.1 + a[k] }', 'f(p, q, 7, 2)'),
  'a sum in the way': F4('for j in 0..n { a[k] = a[k] + b[j] * 1.1; a[j] = a[j] + b[j] * 3.0 }', 'f(p, q, 7, 3)'),
  'a sum at the end of the way': F4('for j in 0..n { a[k] = a[k] + b[j] * 1.1; a[j] = a[j] + b[j] * 3.0 }', 'f(p, q, 7, 6)'),
  'a sum past an offset': F4('for j in 0..n { a[k] = a[k] + b[j] * 1.1; a[j + 2] = a[j + 2] + b[j] * 3.0 }', 'f(p, q, 5, 2)'),
  'two sums in one place': F4('for j in 0..n { a[k] = a[k] + b[j] * 1.1; a[0] = a[0] - b[j] * 0.3 }', 'f(p, q, 7, 0)'),
  'a sum read halfway': F4('for j in 0..n { a[k] = a[k] + b[j] * 1.1; b[j] = a[k] * 0.3 }', 'f(p, q, 7, 0)'),
  'a sum that is read halfway, a variable': F4('for j in 0..n { s = s + a[j] * 1.1; b[j] = s * 0.3 }', 'f(p, q, 7, 0)'),
  'the order of a sum': F4('for j in 0..n { s = s + a[j] / 3.0 - b[j] / 7.0 }', 'f(p, [1e17, 0.1, 1e-3, 1e17, 3.3, 1e16, 0.7], 7, 0)'),
  'read again after it was written': F4('for j in 0..n { a[j] = a[j] / 3.0; b[j] = a[j] + 1.0; a[j] = b[j] * b[j] }', 'f(p, q, 7, 0)'),
  'from the round after the place that stays': F4('for i in 0..n { for j in i + 1..n { a[i] = a[i] - b[j] / 3.0; a[j] = a[j] + b[i] / 3.0 } }', 'f(p, q, 7, 0)'),
  'from the round after, but one place back': F4('for i in 0..n { for j in i + 1..n { a[i] = a[i] - b[j] / 3.0; a[j - 1] = a[j - 1] * 1.1 + b[i] / 3.0 } }', 'f(p, q, 7, 0)'),
  'from the place that stays': F4('for i in 0..n { for j in i..n { a[i] = a[i] - b[j] / 3.0; a[j] = a[j] + b[i] / 3.0 } }', 'f(p, q, 7, 0)'),
  'an index nobody can vouch for': F4('var q = k; for i in 0..n { for j in 0..6 { a[q + j] = a[q + j] * 1.1 + b[j] }; q += 2 }', 'f(p, q, 7, 0)'),
  'an index nobody can vouch for, a sum': F4('var q = k; for i in 0..n { for j in 0..6 { a[q] = a[q] + b[j] / 3.0 }; q += 2 }', 'f(p, q, 7, 0)'),
  'two places in the way, one of them really': F4('for j in 0..n { a[k] = a[k] + b[j] / 3.0; a[j] = a[j] * 1.1; b[0] = b[0] + a[j] / 7.0; b[j] = b[j] * 1.2 }', 'f(p, q, 6, 6)'),
  'the other one of them really': F4('for j in 0..n { a[k] = a[k] + b[j] / 3.0; a[j] = a[j] * 1.1; b[6] = b[6] + a[j] / 7.0; b[j] = b[j] * 1.2 }', 'f(p, q, 6, 0)'),
  'before and after': F4('for j in 1..n { a[j + k] = a[j - k] / 3.0 + b[j] }', 'f(p, q, 6, 1)'),
  'a remainder': F4('for j in 0..n { a[j] = a[j] % 1.3 + b[j] / 3.0 }', 'f(p, q, 7, 0)'),
  'the counter as a number': F4('for j in 0..n { a[j] = float(j) * 0.3 + b[j] / float(k) }', 'f(p, q, 7, 3)'),
  'or something else, never needed': F4('for j in 0..n { a[j] = (b[j] or 9.5) * 1.5 + (a[j] or 3.5) / 7.0; s += (b[j] or 9.5) / 3.0 }', 'f(p, q, 7, 0)'),
  'or something else, beyond the end': F4('for j in 0..n { s = s + (b[j] or 9.5) / 3.0 - (a[j + k] or 0.7) / 7.0 }', 'f(p, q, 12, 2)'),
  'or something else, below the start': F4('for j in 0..n { s = s + (b[j - k] or 9.5) / 3.0 }', 'f(p, q, 7, 2)'),
  'or something else, for the place that stays': F4('for j in 0..n { a[k] = (a[k] or 3.0) + b[j] / 3.0; s += (a[k + 20] or 0.3) }', 'f(p, q, 7, 2)'),
  'or something else, where the list is short': F4('for j in 0..n { a[j] = (b[j] or 9.5) / 3.0 }', 'f(p, [0.5, 0.7, 1.1], 7, 0)'),
  'or something else, one list': F4('for j in 0..n { a[j + 1] = (b[j] or 9.5) * 1.5 + 0.1 }', 'f(p, p, 6, 0)'),
  'or something that adds': F4('for j in 0..n { a[k] = (a[k] or 3.0) - (b[j] or 0.1) / 3.0 + (b[k] or 0.2) / 7.0 }', 'f(p, q, 7, 2)'),
  'a place with a name': F4('for j in 0..n { let at = j + k; let up = at + 1; a[at] = b[up] / 3.0 + a[at] }', 'f(p, q, 5, 1)'),
  'a place with a name, one list': F4('for j in 0..n { let at = j + k; let up = at + 1; a[up] = b[at] / 3.0 + a[up] }', 'f(p, p, 5, 1)'),
  'a place with a name, some of them missing': F4('try { for j in 0..n { let at = j + k; a[at] = b[at] / 3.0 } } else { s = 5.0 }', 'f(p, q, 7, 3)'),
  'a place with a name that stays': F4('for j in 0..n { let at = k + 1; let far = at * 2; a[at] = a[at] + b[j] / 3.0; s += b[far] / 7.0 }', 'f(p, q, 7, 1)'),
  'a place with a name that stays, read halfway': F4('for j in 0..n { let at = k + 1; a[at] = a[at] + b[j] / 3.0; b[j] = a[k + 1] * 0.7 }', 'f(p, q, 7, 1)'),
  'a place with a name that stays, in the way': F4('for j in 0..n { let at = k + 1; let go = j + 1; a[at] = a[at] + b[j] / 3.0; a[go] = a[go] * 1.1 }', 'f(p, q, 6, 3)'),
  'a whole number as a number': F4('for j in 0..n { let z = k * 3 - 1; let y = j + k; a[j] = b[j] / float(z) + float(y) }', 'f(p, q, 7, 2)'),
  'a whole number that changes': F4('for j in 0..n { var at = j; if k == 1 { at += 1 }; a[at] = b[at] / 3.0 }', 'f(p, q, 6, 1)'),
  'a whole number that changes further down': F4('for j in 0..n { var at = j; a[at] = b[at] / 3.0; at = at + 1; s += b[at] }', 'f(p, q, 6, 1)'),
  'a whole number that is another one halfway': F4('for j in 0..n { var at = 1; a[j] = b[j + at] / 3.0; at = 2; a[j] = a[j] + b[j + at] / 7.0 }', 'f(p, q, 5, 1)'),
  'a sum that is too large, for a place that is there': F4('for j in 0..n { let at = j + k * k; a[at - k * k] = b[j] / 3.0 }', 'f(p, q, 6, 4000000000) or -5.0'),
  'a sum that is nearly too large, for a place that is there': F4('for j in 0..n { let at = j + k; a[at - k] = b[j] / 3.0 }', 'f(p, q, 6, 9007199254740989)'),
  'a sum that is too large, for nothing': F4('for j in 0..n { let at = j + k * k; a[j] = b[j] / 3.0 }', 'f(p, q, 6, 4000000000) or -5.0'),
  'a place with a name, and its number too': F4('for j in 0..n { let at = j + k; a[at] = b[j] / 3.0 + float(at) }', 'f(p, q, 5, 2)'),
  'as many rounds as a list says': `fn f(a: [float], b: [float], c: [float], q: [int], m: int, w: int) -> float <fails> {\n  for k in 0..m { let x = a[k]; for j in 0..q[0] { c[j] += x * b[k * w + j] } }\n  c[0]\n}\nfn go(n: int, m: int, w: int) -> float <fails> {\n  let a = array(40, 0.7); let b = array(40, 1.3); let c = array(6, 0.1); let q = [n]; let r = f(a, b, c, q, m, w)\n  var s = r; for x in c { s = s * 1.5 + x }; for x in b { s = s * 1.1 + x }; s\n}\nfor n in [6, 5, 7, 60] { print(go(n, 4, 6) or -7.0, go(n, 2, 0) or -7.0, go(n, 9, 6) or -7.0) }`,
  'a whole number from the round before': F4('var was = 0; for j in 0..n { let at = was + 1; a[at] = b[j] / 3.0; was = j }', 'f(p, q, 6, 1)'),
  'twice the counter': F4('for j in 0..n { let at = j * 2; a[at] = b[j] / 3.0 }', 'f(p, q, 4, 1)'),
  'the counter less than nothing': F4('for j in 0..n { let at = n - j; a[at] = b[j] / 3.0 }', 'f(p, q, 6, 1)'),
  'no rounds, and a sum that would be too large': F4('let big = k * 1000000007 * 1000000007; for j in 0..n { let at = big * 9; a[j] = b[j] * float(at) }', 'f(p, q, 0, 1) or -5.0'),
  'a sum that is too large': F4('let big = k * 1000000007 * 1000000007; for j in 0..n { let at = big * 9; a[j] = b[j] * float(at) }', 'f(p, q, 7, 1) or -5.0'),
  'a sum that is too large, if it comes to that': F4('let big = k * 1000000007 * 1000000007 * 9; for j in 0..n { a[j] = b[j] / 3.0; let at = big + j * 1000000007 * 100000000; a[j] = a[j] * float(at) }', 'f(p, q, 7, 1) or -5.0'),
  'long enough to go on in another copy': `fn f(a: [float], b: [float], n: int) -> float <fails> {\n  var s = 0.1\n  for j in 0..n { a[0] = a[0] + b[j] / 3.0; s -= sqrt(b[j]); b[j] = b[j] * 1.5 }\n  s\n}\nfn go() -> float <fails> { var p = [1.0]; var q = array(300001, 0.7); q[17] = 3.0; let r = f(p, q, 300001); print(p, q[0], q[17], q[300000]); r }\nprint(go() or -77.0)`,
};
(async () => {
  let bad = 0, two = 0, ran = 0, dropped = 0;
  const check = async (name, src) => {
    const go = async (o) => { const L = []; let end = ''; try { const r = await S.run(src, { official: true, out: (x) => L.push(x), ...o }); if (r.wasm && o.wasm === 'always') two += r.wasm.pairs || 0; } catch (e) { end = e.message; } return L.join('\n') + '|' + end; };
    const made = S.compile(src, { official: true }).wasm; if (made.error) { if (bad++ < 3) console.log(`${name}: ${made.error}`); return; }
    const want = await go({ wasm: false }); ran++;
    for (const [how, o] of [['WebAssembly', { wasm: 'always' }], ['mixed', {}]]) {
      const got = await go(o); if (got === want) continue;
      if (bad++ < 3) { const a = want.split('\n'), b = got.split('\n'), i = a.findIndex((l, j) => l !== b[j]); console.log(`${name}: ${how} differs at line ${i + 1}\n  js   ${String(a[i]).slice(0, 300)}\n  ${how} ${String(b[i]).slice(0, 300)}`); if (process.env.SAVE) fs.writeFileSync(path.join(process.env.SAVE, `pairs${bad}.spr`), src); }
    }
  };
  for (const name in CASES) { const e = S.compile(CASES[name], { official: true }).errors; if (e.length) { console.log(name, e[0].message); bad++; } else await check(name, CASES[name]); }
  for (let i = 0; i < N; i++) {
    const ok = Array.from({ length: 25 }, (_, k) => fn(k)).filter((u) => { const e = S.compile(u, { official: true }).errors; if (e.length && process.env.WHY) console.log(e[0].message); dropped += e.length > 0; return !e.length; });
    await check(`program ${i}`, ok.join('\n'));
  }
  console.log(`pairs: ${Object.keys(CASES).length} cases and ${N} programs, ${two} loops run two rounds at a time (${dropped} functions didn't compile), ${bad} wrong`);
  process.exit(bad ? 1 : 0);
})();
